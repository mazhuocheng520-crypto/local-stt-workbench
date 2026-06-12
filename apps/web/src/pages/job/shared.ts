import type {
  RevisionErrorCategory,
  TranscriptRevision,
  TranscriptRevisionMode,
  TranscriptRevisionArticle,
  TranscriptRevisionDiffItem,
  TranscriptSegment,
  TranscriptSummaryResult,
} from "@local-stt/shared";
import { cleanChapterTitle } from "../job-helpers";

export type JumpToSegmentHandler = (
  segmentId: string,
  startMs?: number,
  source?: "frequent_term" | "doubt",
  term?: string
) => void;

export type DoubtRevisionDiffItem = TranscriptRevisionDiffItem & {
  term?: string | null;
  suggestedTerm?: string | null;
};

const doubtTermMinLength = 2;
const doubtTermMaxLength = 10;
const doubtTermPunctuationPattern = /[\p{P}\p{S}]/u;
const legacyDoubtPhrasePattern = /(的|了|着|过|就|我|你|他|她|它|咱|第一年|第二年|第三年|里面|情况下|说的|讲|给你|我们|你们|他们|这个|那个|就是|不是|然后|所以|因为|如果|可以|一下|一旦|时候|多少|怎么|什么|为什么|进行|出来|起来|下去|上面|下面|^不|^没|^用|^给|^把|^在|^从|^到|^是|^有|^做|^搞|^看|^说|^让|^要|^会|^能|^应该|^需要)/u;
const commonDoubtTermSet = new Set(["场次", "下面", "上面", "利润", "时间", "情况", "问题", "东西", "事情", "这个事", "那个事"]);

function normalizeDoubtTermCandidate(value: unknown) {
  if (typeof value !== "string") {
    return "";
  }
  const term = value.replace(/^[\s"'“”‘’「」《》【】()（）]+|[\s"'“”‘’「」《》【】()（）]+$/g, "").trim();
  const length = Array.from(term).length;
  if (length < doubtTermMinLength || length > doubtTermMaxLength || doubtTermPunctuationPattern.test(term)) {
    return "";
  }
  if (legacyDoubtPhrasePattern.test(term)) {
    return "";
  }
  if (commonDoubtTermSet.has(term)) {
    return "";
  }
  return term;
}

function extractDoubtTermFromText(value: unknown) {
  if (typeof value !== "string") {
    return "";
  }
  const direct = normalizeDoubtTermCandidate(value);
  if (direct) {
    return direct;
  }

  const labeled = value.match(/(?:原词|疑似词|疑似名词|名词|术语|词)[：:]\s*([^\s，。；、,.!?！？]{1,10})/u);
  const labeledTerm = normalizeDoubtTermCandidate(labeled?.[1]);
  if (labeledTerm) {
    return labeledTerm;
  }

  const quoted = value.match(/[「“《『【"']([^「」“”《》『』【】"'\n\r，。；、,.!?！？]{1,10})[」”》』】"']/u);
  return normalizeDoubtTermCandidate(quoted?.[1]);
}

export function getDoubtTerm(item: DoubtRevisionDiffItem) {
  return extractDoubtTermFromText(item.term) || extractDoubtTermFromText(item.revisedText) || extractDoubtTermFromText(item.note);
}

export function getDoubtSuggestedTerm(item: DoubtRevisionDiffItem) {
  const originalTerm = getDoubtTerm(item);
  const suggestedTerm = extractDoubtTermFromText(item.suggestedTerm);
  return suggestedTerm && suggestedTerm !== originalTerm ? suggestedTerm : "";
}

export function getDoubtContext(item: DoubtRevisionDiffItem, term = getDoubtTerm(item)) {
  const revisedText = item.revisedText.trim();
  if (revisedText && revisedText !== term) {
    return revisedText;
  }
  return item.originalText.trim();
}

export function isRevisionArticleDiff(diff: TranscriptRevision["diff"]): diff is TranscriptRevisionArticle {
  return !Array.isArray(diff) && typeof diff.article === "string" && Array.isArray(diff.chapters);
}

export function getRevisionDiffItems(revision: TranscriptRevision): TranscriptRevisionDiffItem[] {
  return Array.isArray(revision.diff) ? revision.diff : [];
}

export function segmentText(segment: TranscriptSegment) {
  return segment.editedText ?? segment.originalText;
}

export function findClosestSegmentByMs(segments: TranscriptSegment[], targetMs: number) {
  if (segments.length === 0) {
    return null;
  }
  return segments.reduce((closest, segment) =>
    Math.abs(segment.startMs - targetMs) < Math.abs(closest.startMs - targetMs) ? segment : closest
  );
}

export function formatProviderName(provider: string) {
  if (provider === "volcengine") {
    return "豆包语音";
  }
  if (provider === "xunfei") {
    return "讯飞语音";
  }
  if (provider === "whisper") {
    return "本地 Whisper";
  }
  return provider;
}

export function formatRevisionModeName(mode: string) {
  if (mode === "verbatim" || mode === "sentence") {
    return "逐句整理";
  }
  if (mode === "polished" || mode === "fluent" || mode === "smooth") {
    return "通顺流畅整理";
  }
  if (mode === "summary") {
    return "总结归纳";
  }
  if (mode === "doubts" || mode === "suspicious") {
    return "疑点标注";
  }
  return "AI 整理";
}

export function revisionToPlainText(revision: TranscriptRevision) {
  if (revision.mode === "summary") {
    return revisionToMarkdown(revision).replace(/^# .+\n\n/, "");
  }
  if (isRevisionArticleDiff(revision.diff)) {
    return revision.diff.article;
  }
  return getRevisionDiffItems(revision)
    .filter((item) => item.kind !== "question")
    .map((item) => item.revisedText)
    .join("\n\n");
}

export function revisionToMarkdown(revision: TranscriptRevision) {
  const title = `# ${formatRevisionModeName(revision.mode)}`;
  if (revision.mode === "summary") {
    const result = revision.contentJson as TranscriptSummaryResult | null;
    if (!result) {
      return `${title}\n\n暂无总结内容。\n`;
    }
    const chapters = result.chapters
      .map(
        (chapter) =>
          `## ${cleanChapterTitle(chapter.title)}\n\n时间：${formatTimestamp(chapter.startMs)} - ${formatTimestamp(chapter.endMs)}\n\n${chapter.points
            .map((point) => `- ${point}`)
            .join("\n")}`
      )
      .join("\n\n");
    const keyPoints = result.keyPoints.length ? result.keyPoints.map((point) => `- ${point}`).join("\n") : "暂无";
    const actionItems = result.actionItems.length ? result.actionItems.map((item) => `- [ ] ${item}`).join("\n") : "暂无";
    const terms = result.terms.length
      ? result.terms.map((term) => `- **${term.term}**：${term.explanation}`).join("\n")
      : "暂无";
    return `${title}\n\n## 全文概要\n\n${result.overview}\n\n${chapters}\n\n## 要点回顾\n\n${keyPoints}\n\n## 待办事项\n\n${actionItems}\n\n## 专业术语\n\n${terms}\n`;
  }
  if (isRevisionArticleDiff(revision.diff)) {
    const chapters = revision.diff.chapters.length
      ? `\n\n## 章节\n\n${revision.diff.chapters.map((chapter) => `- ${cleanChapterTitle(chapter.title)}`).join("\n")}`
      : "";
    return `${title}\n\n${revision.diff.article}${chapters}\n`;
  }
  const rows = getRevisionDiffItems(revision).map((item, index) => {
    if (revision.mode === "doubts") {
      const term = getDoubtTerm(item);
      const suggestedTerm = getDoubtSuggestedTerm(item);
      const context = getDoubtContext(item, term);
      return `## 疑点 ${index + 1}\n\n原文：${item.originalText}\n\n原词：${term || "未拆出"}\n\n建议改成：${suggestedTerm || "待确认"}\n\n上下文：${context || "无"}\n\n说明：${item.note ?? "无"}\n`;
    }
    return `## 第 ${index + 1} 段\n\n原文：${item.originalText}\n\n整理后：${item.revisedText}\n`;
  });
  return `${title}\n\n${rows.join("\n")}`;
}

export function formatTimestamp(valueMs: number, withMillis = false) {
  const safeMs = Math.max(0, Number.isFinite(valueMs) ? valueMs : 0);
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const base =
    hours > 0
      ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`
      : `${minutes}:${seconds.toString().padStart(2, "0")}`;
  if (!withMillis) {
    return base;
  }
  return `${base}.${Math.floor(safeMs % 1000)
    .toString()
    .padStart(3, "0")}`;
}

export type PendingTermInput = {
  term: string;
  dictionaryTerm?: string;
  replacement?: {
    from: string;
    to: string;
  };
  dictionaryId: string;
  segmentId: string;
  source: "frequent_term" | "doubt";
};

export type PendingIgnoreInput = {
  key: string;
  input: {
    term?: string;
    segmentId?: string;
    source: "frequent_term" | "doubt";
  };
};

export function doubtItemKey(item: DoubtRevisionDiffItem) {
  return `doubt:${getDoubtTerm(item) || item.revisedText}:${item.segmentId}`;
}

function legacyDoubtItemKey(item: DoubtRevisionDiffItem) {
  return `doubt:${item.revisedText}:${item.segmentId}`;
}

function hasProcessedDoubtItem(item: DoubtRevisionDiffItem, processedKeys: Set<string>) {
  return processedKeys.has(doubtItemKey(item)) || processedKeys.has(legacyDoubtItemKey(item));
}

function getProcessedDoubtTerms(processedKeys: Set<string>) {
  const terms = new Set<string>();
  for (const key of processedKeys) {
    const match = key.match(/^doubt:(.*):[0-9a-f-]{36}$/i);
    if (match?.[1]) {
      terms.add(match[1]);
    }
  }
  return terms;
}

export function getVisibleDoubtItems(items: TranscriptRevisionDiffItem[], processedKeys: Set<string>) {
  const seen = new Set<string>();
  const processedTerms = getProcessedDoubtTerms(processedKeys);
  const result: TranscriptRevisionDiffItem[] = [];
  for (const item of items) {
    const term = getDoubtTerm(item);
    if (!term || seen.has(term) || processedTerms.has(term) || hasProcessedDoubtItem(item, processedKeys)) {
      continue;
    }
    seen.add(term);
    result.push(item);
  }
  return result;
}

export const fullRevisionModes: Array<{ mode: TranscriptRevisionMode; label: string; description: string }> = [
  {
    mode: "verbatim",
    label: "逐句整理",
    description: "说什么打什么，只减略嗯啊、这个那个和重复词，不调换原话顺序。",
  },
  {
    mode: "polished",
    label: "通顺流畅",
    description: "去口语、删重复、顺语序，保留原意，不总结不概括。",
  },
  {
    mode: "summary",
    label: "总结归纳",
    description: "按讨论环节或大小标题整理成结构化笔记，保留关键观点、数据和名词。",
  },
];

export const revisionErrorCategoryLabels: Record<RevisionErrorCategory, string> = {
  rate_limit: "限流",
  timeout: "超时",
  json_parse: "JSON 格式",
  context_length: "上下文过长",
  network: "网络/服务",
  unknown: "未知",
  model_refusal: "模型拒绝",
};

export const revisionErrorCategoryClasses: Record<RevisionErrorCategory, string> = {
  rate_limit: "border-amber-300 bg-amber-100 text-amber-950",
  timeout: "border-sky-300 bg-sky-100 text-sky-950",
  json_parse: "border-fuchsia-300 bg-fuchsia-100 text-fuchsia-950",
  context_length: "border-orange-300 bg-orange-100 text-orange-950",
  network: "border-slate-300 bg-slate-100 text-slate-950",
  unknown: "border-zinc-300 bg-zinc-100 text-zinc-950",
  model_refusal: "border-rose-300 bg-rose-100 text-rose-950",
};

export function getFailedBatchCategoryStats(revision: TranscriptRevision) {
  const counts = new Map<RevisionErrorCategory, number>();
  for (const batch of revision.batches ?? []) {
    if (batch.status !== "failed") {
      continue;
    }
    const category = batch.errorCategory ?? "unknown";
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((left, right) => right.count - left.count || revisionErrorCategoryLabels[left.category].localeCompare(revisionErrorCategoryLabels[right.category]));
}

export function getRevisionFailureSummary(revision: TranscriptRevision, fallback: string) {
  const stats = getFailedBatchCategoryStats(revision);
  if (stats.length === 0) {
    return fallback;
  }
  const failedCount = stats.reduce((sum, item) => sum + item.count, 0);
  const reasons = stats.slice(0, 3).map((item) => `${revisionErrorCategoryLabels[item.category]} ${item.count} 批`).join("、");
  return `${failedCount} 批失败，主要原因：${reasons}。`;
}

export function buildInlineEditContext(text: string, start: number, end: number) {
  const safeStart = Math.max(0, Math.min(start, text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, text.length));
  const prefixStart = Math.max(0, safeStart - 36);
  const suffixEnd = Math.min(text.length, safeEnd + 36);
  const prefix = `${prefixStart > 0 ? "..." : ""}${text.slice(prefixStart, safeStart)}`;
  const target = text.slice(safeStart, safeEnd) || text;
  const suffix = `${text.slice(safeEnd, suffixEnd)}${suffixEnd < text.length ? "..." : ""}`;
  return `${prefix}[${target}]${suffix}`;
}