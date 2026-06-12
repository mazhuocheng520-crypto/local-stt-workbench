import { randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { extname } from "node:path";
import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import mammoth from "mammoth";
import PizZip from "pizzip";
import { parseStringPromise } from "xml2js";
import { db } from "../db/client.js";
import { dictEntries, dictionaries, projectAssets, projectTerms, projects } from "../db/schema.js";
import { badRequest, notFound, unsupportedMediaType } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import {
  buildHotwordCandidates,
  extractNgramTermStats,
  type HotwordCandidate,
  type HotwordReviewStatus,
} from "./term-extraction.js";
import { resolveLlmProvider } from "./llm-providers/registry.js";
import { buildLlmCredentialsForActive, readEffectiveSettings, validateLlmCredentialsForActive } from "./settings.js";
import { normalizeLlmError } from "./llm-provider.js";

export const projectAssetMaxBytes = 50 * 1024 * 1024;
const maxParseBytes = 20 * 1024 * 1024;
const maxPptxEntries = 500;
const maxPptxSlides = 300;
const maxPptxXmlBytes = 5 * 1024 * 1024;
export const imageOcrPendingSummary = "图片 OCR 识字暂未接入；已保存图片，暂不提取关键词。";

const supportedAssetMimeTypes = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/markdown",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/octet-stream",
]);

const supportedAssetExtensions = new Set([".pdf", ".docx", ".pptx", ".txt", ".md", ".markdown", ".png", ".jpg", ".jpeg", ".webp"]);
const termPunctuationPattern = /[\p{P}\p{S}]/u;
const maxProjectTerms = 200;

export function assertProjectExists(projectId: string) {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) {
    throw notFound("项目不存在");
  }
  return project;
}

export function assertSupportedProjectAsset(fileName: string, mimeType: string) {
  const extension = extname(fileName).toLowerCase();
  if (!supportedAssetExtensions.has(extension) || !supportedAssetMimeTypes.has(mimeType)) {
    throw unsupportedMediaType("暂不支持这个参考资料格式，请上传图片 / 文档 / TXT / MD");
  }
}

export function createProjectAsset(input: {
  projectId: string;
  originalName: string;
  originalPath: string;
  mimeType: string;
  sizeBytes: number;
}) {
  assertProjectExists(input.projectId);
  if (input.sizeBytes > projectAssetMaxBytes) {
    throw badRequest("参考资料不能超过 50MB");
  }

  const timestamp = nowIso();
  const asset = {
    id: randomUUID(),
    projectId: input.projectId,
    originalName: input.originalName,
    originalPath: input.originalPath,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    extractedText: null,
    aiSummary: null,
    recommendedKeywordsJson: null,
    status: "uploaded" as const,
    errorMessage: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  db.insert(projectAssets).values(asset).run();
  return asset;
}

export async function extractProjectAsset(assetId: string) {
  const asset = getAssetRow(assetId);
  const timestamp = nowIso();
  db.update(projectAssets)
    .set({ status: "parsing", errorMessage: null, updatedAt: timestamp })
    .where(eq(projectAssets.id, assetId))
    .run();

  try {
    if (isImageAsset(asset.mimeType, extname(asset.originalName).toLowerCase())) {
      db.update(projectAssets)
        .set({
          status: "parsed",
          extractedText: null,
          aiSummary: imageOcrPendingSummary,
          recommendedKeywordsJson: JSON.stringify([]),
          errorMessage: null,
          updatedAt: nowIso(),
        })
        .where(eq(projectAssets.id, assetId))
        .run();
      return getAssetDetail(assetId);
    }

    const extractedText = normalizeExtractedText(await extractTextFromFile(asset.originalPath, asset.mimeType));
    const aiResult = await summarizeAssetText(extractedText);
    const ngramTerms = extractNgramTermStats(extractedText, {
      sizes: [2, 3, 4, 5],
      minCount: 2,
      maxItems: maxProjectTerms,
      filterMostlyNonChinese: true,
    });
    const candidates = buildHotwordCandidates({
      llmKeywords: aiResult.keywordSource === "llm" ? aiResult.keywords : [],
      ngramTerms,
      maxItems: maxProjectTerms,
    }).filter((candidate) => isValidProjectTerm(candidate.term));

    db.transaction((tx) => {
      tx.update(projectAssets)
        .set({
          status: "parsed",
          extractedText,
          aiSummary: aiResult.summary,
          recommendedKeywordsJson: JSON.stringify(candidates.map((candidate) => candidate.term)),
          errorMessage: null,
          updatedAt: nowIso(),
        })
        .where(eq(projectAssets.id, assetId))
        .run();

      for (const candidate of candidates) {
        upsertExtractedTerm(tx, {
          projectId: asset.projectId,
          assetId,
          candidate,
        });
      }
    });

    return getAssetDetail(assetId);
  } catch (error) {
    const message = toFriendlyExtractionError(error);
    db.update(projectAssets)
      .set({ status: "failed", errorMessage: message, updatedAt: nowIso() })
      .where(eq(projectAssets.id, assetId))
      .run();
    return getAssetDetail(assetId);
  }
}

export async function reextractProjectAsset(assetId: string) {
  getAssetRow(assetId);
  db.delete(projectTerms).where(and(eq(projectTerms.assetId, assetId), eq(projectTerms.source, "extracted"))).run();
  return extractProjectAsset(assetId);
}

export function listProjectAssets(projectId: string) {
  assertProjectExists(projectId);
  return db
    .select()
    .from(projectAssets)
    .where(eq(projectAssets.projectId, projectId))
    .orderBy(desc(projectAssets.createdAt))
    .all()
    .map((asset) => withAssetTermCount(asset));
}

export function getAssetDetail(assetId: string) {
  const asset = getAssetRow(assetId);
  return {
    ...withAssetTermCount(asset),
    extractedTextPreview: asset.extractedText ? asset.extractedText.slice(0, 500) : null,
    recommendedKeywords: parseKeywords(asset.recommendedKeywordsJson),
  };
}

export async function deleteProjectAsset(assetId: string) {
  const asset = getAssetRow(assetId);
  db.delete(projectAssets).where(eq(projectAssets.id, assetId)).run();
  await rm(asset.originalPath, { force: true });
}

export function listProjectTerms(
  projectId: string,
  query: {
    enabled?: boolean;
    source?: "extracted" | "manual";
    q?: string;
    page?: number;
    size?: number;
  } = {}
) {
  assertProjectExists(projectId);
  const page = query.page ?? 1;
  const size = query.size ?? 200;
  const conditions = [eq(projectTerms.projectId, projectId)];
  if (typeof query.enabled === "boolean") {
    conditions.push(eq(projectTerms.enabled, query.enabled));
  }
  if (query.source) {
    conditions.push(eq(projectTerms.source, query.source));
  }
  if (query.q) {
    conditions.push(like(projectTerms.term, `%${query.q}%`));
  }

  const where = and(...conditions);
  const rows = db
    .select({
      id: projectTerms.id,
      projectId: projectTerms.projectId,
      assetId: projectTerms.assetId,
      assetName: projectAssets.originalName,
      term: projectTerms.term,
      frequency: projectTerms.frequency,
      source: projectTerms.source,
      enabled: projectTerms.enabled,
      confidence: projectTerms.confidence,
      reviewStatus: projectTerms.reviewStatus,
      evidenceJson: projectTerms.evidenceJson,
      createdAt: projectTerms.createdAt,
      updatedAt: projectTerms.updatedAt,
    })
    .from(projectTerms)
    .leftJoin(projectAssets, eq(projectTerms.assetId, projectAssets.id))
    .where(where)
    .orderBy(desc(projectTerms.frequency), desc(projectTerms.createdAt))
    .limit(size)
    .offset((page - 1) * size)
    .all();

  const total = db.select({ count: sql<number>`count(*)` }).from(projectTerms).where(where).get()?.count ?? 0;
  return { items: rows.map(serializeProjectTerm), total: Number(total), page, size };
}

export function createProjectTerms(projectId: string, input: { term?: string; terms?: string[] }) {
  assertProjectExists(projectId);
  const terms = (input.terms?.length ? input.terms : input.term ? [input.term] : [])
    .map(normalizeProjectTerm)
    .filter(Boolean);

  if (terms.length === 0) {
    throw badRequest("请填写项目术语");
  }

  const uniqueTerms = Array.from(new Set(terms));
  const timestamp = nowIso();
  for (const term of uniqueTerms) {
    ensureValidProjectTerm(term);
    const existing = db
      .select()
      .from(projectTerms)
      .where(and(eq(projectTerms.projectId, projectId), eq(projectTerms.term, term)))
      .get();
    if (existing) {
      db.update(projectTerms)
        .set({ enabled: true, source: existing.source, reviewStatus: "confirmed", confidence: 1, updatedAt: timestamp })
        .where(eq(projectTerms.id, existing.id))
        .run();
      continue;
    }
    db.insert(projectTerms)
      .values({
        id: randomUUID(),
        projectId,
        assetId: null,
        term,
        frequency: 1,
        source: "manual",
        enabled: true,
        confidence: 1,
        reviewStatus: "confirmed",
        evidenceJson: JSON.stringify({ methods: ["manual"] }),
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
  }

  return listProjectTerms(projectId);
}

export function updateProjectTerm(termId: string, input: { enabled?: boolean; term?: string; reviewStatus?: HotwordReviewStatus }) {
  const row = getProjectTermRow(termId);
  const update: Partial<typeof projectTerms.$inferInsert> = { updatedAt: nowIso() };
  if (typeof input.enabled === "boolean") {
    update.enabled = input.enabled;
  }
  if (input.reviewStatus) {
    update.reviewStatus = input.reviewStatus;
    if (input.reviewStatus === "confirmed") {
      update.confidence = Math.max(row.confidence ?? 0, 0.9);
    }
  }
  if (typeof input.term === "string") {
    const nextTerm = normalizeProjectTerm(input.term);
    ensureValidProjectTerm(nextTerm);
    update.term = nextTerm;
  }

  db.update(projectTerms).set(update).where(eq(projectTerms.id, row.id)).run();
  return getProjectTerm(row.id);
}

export function getProjectTerm(termId: string) {
  return serializeProjectTerm(getProjectTermRow(termId));
}

export function deleteProjectTerm(termId: string) {
  getProjectTermRow(termId);
  db.delete(projectTerms).where(eq(projectTerms.id, termId)).run();
}

export function bulkProjectTermsToDictionary(projectId: string, termIds: string[], targetDictId: string) {
  assertProjectExists(projectId);
  const dictionary = db.select().from(dictionaries).where(eq(dictionaries.id, targetDictId)).get();
  if (!dictionary) {
    throw notFound("目标词典不存在");
  }

  const rows = db
    .select()
    .from(projectTerms)
    .where(and(eq(projectTerms.projectId, projectId), inArray(projectTerms.id, Array.from(new Set(termIds)))))
    .all();
  const timestamp = nowIso();
  let created = 0;
  let skipped = 0;

  for (const row of rows) {
    const existing = db
      .select()
      .from(dictEntries)
      .where(and(eq(dictEntries.dictId, targetDictId), eq(dictEntries.pattern, row.term), eq(dictEntries.matchType, "exact")))
      .get();
    if (existing) {
      skipped += 1;
      continue;
    }
    db.insert(dictEntries)
      .values({
        id: randomUUID(),
        dictId: targetDictId,
        pattern: row.term,
        replacement: row.term,
        matchType: "exact",
        caseSensitive: true,
        priority: 100,
        enabled: true,
        note: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    created += 1;
  }

  return { created, skipped, total: rows.length };
}

export function collectProjectTermHotwords(projectId: string) {
  return db
    .select({ word: projectTerms.term, createdAt: projectTerms.createdAt })
    .from(projectTerms)
    .where(
      and(eq(projectTerms.projectId, projectId), eq(projectTerms.enabled, true), eq(projectTerms.reviewStatus, "confirmed"))
    )
    .orderBy(desc(projectTerms.createdAt))
    .all();
}

function getAssetRow(assetId: string) {
  const asset = db.select().from(projectAssets).where(eq(projectAssets.id, assetId)).get();
  if (!asset) {
    throw notFound("参考资料不存在");
  }
  return asset;
}

function getProjectTermRow(termId: string) {
  const row = db.select().from(projectTerms).where(eq(projectTerms.id, termId)).get();
  if (!row) {
    throw notFound("项目术语不存在");
  }
  return row;
}

function withAssetTermCount<T extends typeof projectAssets.$inferSelect>(asset: T) {
  const termCount =
    db.select({ count: sql<number>`count(*)` }).from(projectTerms).where(eq(projectTerms.assetId, asset.id)).get()?.count ?? 0;
  return {
    ...asset,
    termCount: Number(termCount),
    extractedTextPreview: asset.extractedText ? asset.extractedText.slice(0, 500) : null,
    recommendedKeywords: parseKeywords(asset.recommendedKeywordsJson),
  };
}

function upsertExtractedTerm(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: { projectId: string; assetId: string; candidate: HotwordCandidate }
) {
  const term = input.candidate.term;
  const existing = tx
    .select()
    .from(projectTerms)
    .where(and(eq(projectTerms.projectId, input.projectId), eq(projectTerms.term, term)))
    .get();
  if (existing) {
    tx.update(projectTerms)
      .set({
        frequency: existing.frequency + input.candidate.frequency,
        confidence: Math.max(existing.confidence ?? 0, input.candidate.confidence),
        reviewStatus: mergeReviewStatus(existing.source, existing.reviewStatus, input.candidate.reviewStatus),
        evidenceJson: mergeEvidenceJson(existing.evidenceJson, input.candidate.evidence),
        updatedAt: nowIso(),
      })
      .where(eq(projectTerms.id, existing.id))
      .run();
    return;
  }

  tx.insert(projectTerms)
    .values({
      id: randomUUID(),
      projectId: input.projectId,
      assetId: input.assetId,
      term,
      frequency: input.candidate.frequency,
      source: "extracted",
      enabled: true,
      confidence: input.candidate.confidence,
      reviewStatus: input.candidate.reviewStatus,
      evidenceJson: JSON.stringify(input.candidate.evidence),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    })
    .run();
}

export async function extractTextFromFile(path: string, mimeType: string) {
  const extension = extname(path).toLowerCase();
  if (isImageAsset(mimeType, extension)) {
    return "";
  }

  if (mimeType === "application/pdf" || extension === ".pdf") {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: await readFileForParsing(path) });
    const result = await parser.getText();
    await parser.destroy();
    return result.text;
  }

  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || extension === ".docx") {
    const result = await mammoth.extractRawText({ path });
    return result.value;
  }

  if (mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation" || extension === ".pptx") {
    return extractPptxText(await readFileForParsing(path));
  }

  if (mimeType.startsWith("text/") || extension === ".txt" || extension === ".md" || extension === ".markdown") {
    return readTextFileForParsing(path);
  }

  throw unsupportedMediaType("暂不支持这个参考资料格式，请上传图片 / 文档 / TXT / MD");
}

async function readFileForParsing(path: string) {
  const fileStat = await stat(path);
  if (fileStat.size > maxParseBytes) {
    throw badRequest("参考资料解析上限为 20MB，请拆分后上传");
  }
  return readFile(path);
}

async function readTextFileForParsing(path: string) {
  const buffer = await readFileForParsing(path);
  return buffer.toString("utf8");
}

async function summarizeAssetText(extractedText: string) {
  const fallback = buildAssetTextFallback(extractedText);
  if (!extractedText.trim()) {
    return fallback;
  }

  const activeLlm = buildLlmCredentialsForActive(readEffectiveSettings());
  if (validateLlmCredentialsForActive(activeLlm).length > 0) {
    return fallback;
  }

  try {
    const response = await resolveLlmProvider(activeLlm.kind).generate(activeLlm.creds, {
      systemPrompt: [
        "你是参考资料整理助手。",
        "请从资料中提取给转写纠错有帮助的信息。",
        "只输出 JSON：{\"summary\":\"100-200字总结\",\"keywords\":[\"术语1\",\"术语2\"]}。",
        "keywords 只保留 1-10 个字的专业词、人名、品牌、产品名、地名、型号。",
      ].join("\n"),
      userMessage: extractedText.slice(0, 12000),
      jsonMode: true,
      temperature: 0.1,
      maxTokens: 2000,
      thinkingEnabled: activeLlm.kind === "volcengine" ? activeLlm.creds.thinkingEnabled : false,
    });
    const parsed = parseAssetSummaryJson(response.content);
    return {
      summary: parsed.summary || fallback.summary,
      keywords: parsed.keywords.length > 0 ? parsed.keywords : fallback.keywords,
      keywordSource: "llm" as const,
    };
  } catch (error) {
    return {
      summary: `${fallback.summary}\n\nAI 总结失败：${normalizeLlmError(error)}`,
      keywords: fallback.keywords,
      keywordSource: "fallback" as const,
    };
  }
}

function parseAssetSummaryJson(content: string) {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    return normalizeAssetSummary(parsed);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      return { summary: "", keywords: [] };
    }
    return normalizeAssetSummary(JSON.parse(match[0]) as Record<string, unknown>);
  }
}

function normalizeAssetSummary(parsed: Record<string, unknown>) {
  const keywords = Array.isArray(parsed.keywords)
    ? parsed.keywords
        .filter((item): item is string => typeof item === "string")
        .map(normalizeProjectTerm)
        .filter((term) => isValidProjectTerm(term))
        .slice(0, maxProjectTerms)
    : [];
  return {
    summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
    keywords,
  };
}

function buildAssetTextFallback(extractedText: string) {
  const keywords = extractNgramTermStats(extractedText, {
    sizes: [2, 3, 4, 5],
    minCount: 2,
    maxItems: 50,
    filterMostlyNonChinese: true,
  })
    .map((item) => item.term)
    .filter((term) => isValidProjectTerm(term));
  return {
    summary: extractedText.slice(0, 300) || "暂无可总结文字",
    keywords,
    keywordSource: "fallback" as const,
  };
}

function parseKeywords(value: string | null) {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function serializeProjectTerm<T extends { evidenceJson?: string | null }>(term: T) {
  const { evidenceJson, ...rest } = term;
  return {
    ...rest,
    evidence: parseEvidence(evidenceJson ?? null),
  };
}

function parseEvidence(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function mergeEvidenceJson(existingJson: string | null, incoming: HotwordCandidate["evidence"]) {
  const existing = parseEvidence(existingJson);
  const existingMethods = Array.isArray(existing?.methods) ? existing.methods.filter((item): item is string => typeof item === "string") : [];
  const methods = Array.from(new Set([...existingMethods, ...incoming.methods]));
  return JSON.stringify({
    ...existing,
    ...incoming,
    methods,
    frequency: Math.max(Number(existing?.frequency ?? 0), incoming.frequency ?? 0),
  });
}

function mergeReviewStatus(
  existingSource: "extracted" | "manual",
  existingStatus: HotwordReviewStatus,
  incomingStatus: HotwordReviewStatus
) {
  if (existingSource === "manual" || existingStatus === "confirmed" || incomingStatus === "confirmed") {
    return "confirmed";
  }
  if (existingStatus === "rejected") {
    return "rejected";
  }
  return "suggested";
}

function isImageAsset(mimeType: string, extension: string) {
  return mimeType.startsWith("image/") || [".png", ".jpg", ".jpeg", ".webp"].includes(extension);
}

async function extractPptxText(buffer: Buffer) {
  const zip = new PizZip(buffer);
  const zipEntryNames = Object.keys(zip.files);
  if (zipEntryNames.length > maxPptxEntries) {
    throw badRequest("PPTX 文件结构过大，请拆分后上传");
  }
  const slideNames = zipEntryNames
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (slideNames.length > maxPptxSlides) {
    throw badRequest("PPTX 页数过多，请拆分后上传");
  }
  const parts: string[] = [];

  for (const name of slideNames) {
    const xml = zip.file(name)?.asText();
    if (!xml) {
      continue;
    }
    if (Buffer.byteLength(xml, "utf8") > maxPptxXmlBytes) {
      throw badRequest("PPTX 单页内容过大，请拆分后上传");
    }
    const parsed = (await parseStringPromise(xml)) as unknown;
    collectXmlTextNodes(parsed, parts);
  }

  return parts.join("\n");
}

function collectXmlTextNodes(value: unknown, output: string[]) {
  if (!value) {
    return;
  }
  if (typeof value === "string") {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectXmlTextNodes(item, output);
    }
    return;
  }
  if (typeof value !== "object") {
    return;
  }

  const record = value as Record<string, unknown>;
  for (const [key, child] of Object.entries(record)) {
    if (key === "a:t") {
      if (Array.isArray(child)) {
        output.push(...child.filter((item): item is string => typeof item === "string"));
      } else if (typeof child === "string") {
        output.push(child);
      }
      continue;
    }
    collectXmlTextNodes(child, output);
  }
}

export function normalizeExtractedText(text: string) {
  return text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function normalizeProjectTerm(term: string) {
  return term.replace(/\s+/g, " ").trim();
}

function ensureValidProjectTerm(term: string) {
  if (!isValidProjectTerm(term)) {
    throw badRequest("项目术语只能填写 1-10 个字，不能包含标点符号");
  }
}

export function isValidProjectTerm(term: string) {
  const length = Array.from(term).length;
  return length >= 1 && length <= 10 && !termPunctuationPattern.test(term);
}

export function toFriendlyExtractionError(error: unknown) {
  if (error instanceof Error && error.message) {
    if (/password|encrypted/i.test(error.message)) {
      return "文件可能已加密或受密码保护，暂时无法解析";
    }
    if (/unsupported/i.test(error.message)) {
      return "暂不支持这个参考资料格式，请上传图片 / 文档 / TXT / MD";
    }
  }
  return "参考资料解析失败，请检查文件是否损坏或换一个文件重试";
}
