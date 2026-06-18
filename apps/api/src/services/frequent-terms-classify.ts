import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { frequentTermClassifications } from "../db/schema.js";
import { nowIso } from "../utils/time.js";
import { buildLlmCredentialsForProfile, type ResolvedLlmCredentials } from "./llm-profiles.js";
import { recoverJsonFromLlmResponse } from "./llm-json-recovery.js";
import { resolveLlmProvider } from "./llm-providers/registry.js";

export type FrequentTermCategory = "proper_noun" | "domain_term" | "common_word" | "uncertain";
export type FrequentTermsClassifiedBy = "ai" | "fallback";

export type FrequentTermCandidate = {
  term: string;
  count: number;
  firstSegmentId: string;
  firstSegmentIdx: number;
  occurrences: Array<{
    segmentId: string;
    segmentIdx: number;
    startMs: number;
    termStart: number;
    termEnd: number;
    context: string;
  }>;
};

export type ClassifiedFrequentTerm = FrequentTermCandidate & {
  category?: FrequentTermCategory;
  reason?: string;
};

export type FrequentTermsAiFilterResult = {
  items: ClassifiedFrequentTerm[];
  classifiedBy: FrequentTermsClassifiedBy;
  model: string | null;
  candidateCount: number;
  filteredCount: number;
};

type CacheRecord = {
  term: string;
  category: FrequentTermCategory;
  reason?: string | null;
};

export type FrequentTermClassificationCache = {
  read(jobId: string, sourceHash: string, model: string): CacheRecord[];
  write(input: {
    jobId: string;
    sourceHash: string;
    model: string;
    classifiedAt: string;
    items: CacheRecord[];
  }): void;
};

type GenerateFn = (options: {
  systemPrompt: string;
  userMessage: string;
  jsonMode: boolean;
  temperature: number;
  maxTokens: number;
  jsonSchema: {
    name: string;
    schema: Record<string, unknown>;
  };
}) => Promise<{ content: string }>;

export type FrequentTermsClassifierDeps = {
  activeLlm?: ResolvedLlmCredentials;
  cache?: FrequentTermClassificationCache;
  generate?: GenerateFn;
  now?: () => string;
};

const maxClassificationItems = 200;

export async function filterFrequentTermsWithAi(
  input: {
    jobId: string;
    candidates: FrequentTermCandidate[];
    sourceText: string;
    profileId?: string | null;
  },
  deps: FrequentTermsClassifierDeps = {}
): Promise<FrequentTermsAiFilterResult> {
  const candidateCount = input.candidates.length;
  const activeLlm = deps.activeLlm ?? buildLlmCredentialsForProfile(input.profileId);
  const model = getLlmModel(activeLlm);

  try {
    const classified = await classifyFrequentTermCandidates(input, { ...deps, activeLlm });
    const items = applyFrequentTermClassifications(input.candidates, classified).filter(
      (item) => item.category === "proper_noun" || item.category === "uncertain"
    );
    return {
      items,
      classifiedBy: "ai",
      model,
      candidateCount,
      filteredCount: Math.max(0, candidateCount - items.length),
    };
  } catch {
    return {
      items: input.candidates,
      classifiedBy: "fallback",
      model,
      candidateCount,
      filteredCount: 0,
    };
  }
}

export async function classifyFrequentTermCandidates(
  input: {
    jobId: string;
    candidates: FrequentTermCandidate[];
    sourceText: string;
    profileId?: string | null;
  },
  deps: FrequentTermsClassifierDeps = {}
): Promise<CacheRecord[]> {
  const candidates = input.candidates.slice(0, maxClassificationItems);
  if (candidates.length === 0) {
    return [];
  }

  const activeLlm = deps.activeLlm ?? buildLlmCredentialsForProfile(input.profileId);
  const model = getLlmModel(activeLlm);
  const sourceHash = hashSourceText(input.sourceText);
  const cache = deps.cache ?? drizzleClassificationCache;
  const cachedByTerm = new Map(cache.read(input.jobId, sourceHash, model).map((row) => [row.term, row]));
  const missingCandidates = candidates.filter((candidate) => !cachedByTerm.has(candidate.term));

  if (missingCandidates.length > 0) {
    const generatedItems = await requestTermClassifications(missingCandidates, activeLlm, deps.generate);
    const classifiedAt = (deps.now ?? nowIso)();
    cache.write({
      jobId: input.jobId,
      sourceHash,
      model,
      classifiedAt,
      items: generatedItems,
    });
    for (const item of generatedItems) {
      cachedByTerm.set(item.term, item);
    }
  }

  return candidates.map((candidate) => cachedByTerm.get(candidate.term) ?? {
    term: candidate.term,
    category: "uncertain" as const,
    reason: "LLM did not return this term.",
  });
}

function applyFrequentTermClassifications(candidates: FrequentTermCandidate[], classifications: CacheRecord[]) {
  const byTerm = new Map(classifications.map((item) => [item.term, item]));
  return candidates.map((candidate) => {
    const classification = byTerm.get(candidate.term);
    return {
      ...candidate,
      category: classification?.category ?? "uncertain",
      reason: classification?.reason ?? undefined,
    };
  });
}

async function requestTermClassifications(
  candidates: FrequentTermCandidate[],
  activeLlm: ResolvedLlmCredentials,
  generateOverride?: GenerateFn
) {
  const payload = {
    items: candidates.map((candidate) => ({
      term: candidate.term,
      frequency: candidate.count,
      context: candidate.occurrences[0]?.context ?? "",
    })),
  };
  const generate =
    generateOverride ??
    ((options) => resolveLlmProvider(activeLlm.kind).generate(activeLlm.creds, options));
  const response = await generate({
    systemPrompt: buildFrequentTermsSystemPrompt(),
    userMessage: JSON.stringify(payload),
    jsonMode: true,
    temperature: 0,
    maxTokens: 6000,
    jsonSchema: {
      name: "frequent_terms_classification",
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                term: { type: "string" },
                category: {
                  type: "string",
                  enum: ["proper_noun", "domain_term", "common_word", "uncertain"],
                },
                reason: { type: "string" },
              },
              required: ["term", "category", "reason"],
            },
          },
        },
        required: ["items"],
      },
    },
  });

  return normalizeClassificationResponse(response.content, candidates.map((candidate) => candidate.term));
}

export function normalizeClassificationResponse(raw: string, expectedTerms: string[]) {
  const parsed = recoverJsonFromLlmResponse(raw);
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { items?: unknown }).items)) {
    throw new Error("Invalid frequent term classification JSON.");
  }

  const expected = new Set(expectedTerms);
  const items: CacheRecord[] = [];
  for (const item of (parsed as { items: unknown[] }).items) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    const term = typeof record.term === "string" ? record.term.trim() : "";
    const category = normalizeCategory(record.category);
    if (!term || !category || !expected.has(term)) {
      continue;
    }
    items.push({
      term,
      category,
      reason: typeof record.reason === "string" ? record.reason.trim().slice(0, 300) : "",
    });
  }

  if (items.length === 0) {
    throw new Error("Frequent term classification response has no usable items.");
  }

  return items;
}

function normalizeCategory(value: unknown): FrequentTermCategory | null {
  return value === "proper_noun" || value === "domain_term" || value === "common_word" || value === "uncertain"
    ? value
    : null;
}

function buildFrequentTermsSystemPrompt() {
  return [
    "你是中文听课转写里的高频术语/固定词组二筛助手。",
    "输入是本地 N-gram 频率算法找到的候选词组，每个词组会附带出现频次和一个上下文。",
    "你的任务是判断它是不是明确可入库的专名/术语/固定词组，还是需要用户在「待确认」里处理。",
    "",
    "分类只能使用：",
    "- proper_noun：明确可入库的人名、地名、品牌、公司、产品、型号、作物品种、缩写、具体业务专名或固定词组。系统会自动入库，不需要用户核对。",
    "- domain_term：常见行业通用词或普通业务词，例如运营、主播、客服、薪酬、绩效、奖励、目标、员工。丢弃。",
    "- common_word：副词、动词、形容词、虚词、称呼、语气词、数量词、泛泛时间词。丢弃。",
    "- uncertain：像术语/固定词组但上下文不足、可能听错或不能确定。保留到待确认。",
    "",
    "正例：状元 398、京科 271、BB 肥、杨彦涛、蔡老师、挽单奖、溢价奖、ROI 阶梯。",
    "负例：其实、可能、觉得、老师、学员、今天、已经、运营、主播、客服、奖励、目标、员工。",
    "不要因为词频高就保留普通词；不是术语/固定词组的口语片段不要保留；不要扩写、纠正或翻译 term。",
    "只返回严格 JSON：{\"items\":[{\"term\":\"...\",\"category\":\"proper_noun|domain_term|common_word|uncertain\",\"reason\":\"简短理由\"}]}。",
  ].join("\n");
}

export function hashSourceText(sourceText: string) {
  return createHash("sha256").update(sourceText).digest("hex");
}

function getLlmModel(activeLlm: ResolvedLlmCredentials) {
  const model = (activeLlm.creds as { model?: unknown }).model;
  return typeof model === "string" && model.trim() ? model.trim() : "unknown-model";
}

const drizzleClassificationCache: FrequentTermClassificationCache = {
  read(jobId, sourceHash, model) {
    return db
      .select({
        term: frequentTermClassifications.term,
        category: frequentTermClassifications.category,
        reason: frequentTermClassifications.reason,
      })
      .from(frequentTermClassifications)
      .where(
        and(
          eq(frequentTermClassifications.jobId, jobId),
          eq(frequentTermClassifications.sourceHash, sourceHash),
          eq(frequentTermClassifications.model, model)
        )
      )
      .all();
  },
  write(input) {
    if (input.items.length === 0) {
      return;
    }
    db.insert(frequentTermClassifications)
      .values(
        input.items.map((item) => ({
          jobId: input.jobId,
          term: item.term,
          sourceHash: input.sourceHash,
          category: item.category,
          reason: item.reason ?? null,
          model: input.model,
          classifiedAt: input.classifiedAt,
        }))
      )
      .onConflictDoUpdate({
        target: [
          frequentTermClassifications.jobId,
          frequentTermClassifications.term,
          frequentTermClassifications.model,
          frequentTermClassifications.sourceHash,
        ],
        set: {
          category: sql`excluded.category`,
          reason: sql`excluded.reason`,
          classifiedAt: sql`excluded.classified_at`,
        },
      })
      .run();
  },
};
