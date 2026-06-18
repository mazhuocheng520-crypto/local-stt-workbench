import type {
  FrequentTerm,
  TranscriptChapter,
  TranscriptJobStatus,
  TranscriptRevisionArticle,
  TranscriptRevisionDiffItem,
  TranscriptRevisionMode,
  TranscriptRevisionStatus,
  TranscriptSegment,
  TranscriptSummaryResult,
} from "@local-stt/shared";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";
import { getVisibleDoubtItems, segmentText, type PendingTermInput } from "./job/shared";

export const OVERVIEW_VISIBLE_THRESHOLD = 4;
export const OVERVIEW_INITIAL_LIMIT = 2;
export const SUMMARY_CHAPTER_DEFAULT_OPEN_LIMIT = 20;
export const SUMMARY_CHAPTER_INITIAL_LIMIT = 8;
export const PENDING_TERM_CONFIRM_CHUNK_SIZE = 200;

export type WorkbenchProgressStepId = "transcription" | "precheck" | "revision" | "export";
export type WorkbenchProgressStepStatus = "done" | "current" | "pending";

export type WorkbenchProgressStep = {
  id: WorkbenchProgressStepId;
  label: string;
  status: WorkbenchProgressStepStatus;
  action: "none" | "run_precheck" | "open_pending" | "start_revision" | "export";
};

export type WorkbenchStageId = "proofread" | "precheck" | "revision" | "summary" | "export";
export type WorkbenchStageAction = "none" | "run_precheck" | "open_pending" | "start_revision" | "export";

export type WorkbenchStageProgressItem = {
  id: WorkbenchStageId;
  status: WorkbenchProgressStepStatus;
  count: number;
  action: WorkbenchStageAction;
  blockedReason: string | null;
};

export type WorkbenchPrecheckQueueInput = {
  frequentTerms: FrequentTerm[];
  doubtItems: TranscriptRevisionDiffItem[];
  persistedPendingKeys: string[];
  ignoredPendingKeys: string[];
};

export type ManualCorrectionPair = {
  from: string;
  to: string;
};

export type CorrectionLearningStat = {
  count: number;
  prompted: boolean;
};

export function buildWorkbenchPrecheckQueue(input: WorkbenchPrecheckQueueInput) {
  const processedPendingKeySet = new Set([...input.persistedPendingKeys, ...input.ignoredPendingKeys]);
  const processedPendingKeys = Array.from(processedPendingKeySet);
  const visiblePrecheckTerms = input.frequentTerms.filter(
    (term) => term.category !== "proper_noun" && !processedPendingKeySet.has(`frequent_term:${term.term}:${term.firstSegmentId}`)
  );
  const autoConfirmableFrequentTerms = input.frequentTerms.filter(
    (term) => term.category === "proper_noun" && !processedPendingKeySet.has(`frequent_term:${term.term}:${term.firstSegmentId}`)
  );
  const visiblePrecheckDoubts = getVisibleDoubtItems(
    input.doubtItems.filter((item) => item.kind === "question"),
    processedPendingKeySet
  );

  return {
    processedPendingKeySet,
    processedPendingKeys,
    visiblePrecheckTerms,
    autoConfirmableFrequentTerms,
    visiblePrecheckDoubts,
    pendingPrecheckCount: visiblePrecheckTerms.length + visiblePrecheckDoubts.length,
  };
}

export function inferManualCorrectionPair(beforeText: string, afterText: string): ManualCorrectionPair | null {
  if (beforeText === afterText) {
    return null;
  }

  const beforeChars = Array.from(beforeText);
  const afterChars = Array.from(afterText);
  let prefixLength = 0;
  while (
    prefixLength < beforeChars.length &&
    prefixLength < afterChars.length &&
    beforeChars[prefixLength] === afterChars[prefixLength]
  ) {
    prefixLength += 1;
  }

  let suffixLength = 0;
  while (
    suffixLength < beforeChars.length - prefixLength &&
    suffixLength < afterChars.length - prefixLength &&
    beforeChars[beforeChars.length - 1 - suffixLength] === afterChars[afterChars.length - 1 - suffixLength]
  ) {
    suffixLength += 1;
  }

  const from = beforeChars.slice(prefixLength, beforeChars.length - suffixLength).join("");
  const to = afterChars.slice(prefixLength, afterChars.length - suffixLength).join("");
  if (from.trim() !== from || to.trim() !== to || !isLearnableCorrectionTerm(from) || !isLearnableCorrectionTerm(to)) {
    return null;
  }

  return { from, to };
}

export function isLearnableCorrectionTerm(value: string) {
  const length = Array.from(value).length;
  return length >= 1 && length <= 10 && !/[\r\n]/.test(value) && !/^[\p{P}\p{S}\s]+$/u.test(value);
}

export function correctionPairKey(pair: ManualCorrectionPair) {
  return JSON.stringify([pair.from, pair.to]);
}

export function correctionStatsStorageKey(jobId: string) {
  return `workbench.correctionStats.${jobId}`;
}

export function readCorrectionStats(jobId: string) {
  const raw = safeReadStorage(correctionStatsStorageKey(jobId));
  if (!raw) {
    return new Map<string, CorrectionLearningStat>();
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return new Map<string, CorrectionLearningStat>();
    }

    const stats = new Map<string, CorrectionLearningStat>();
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        continue;
      }
      const stat = value as Partial<CorrectionLearningStat>;
      const count = Number(stat.count);
      if (!Number.isFinite(count) || count < 0) {
        continue;
      }
      stats.set(key, { count: Math.floor(count), prompted: stat.prompted === true });
    }
    return stats;
  } catch {
    return new Map<string, CorrectionLearningStat>();
  }
}

export function writeCorrectionStats(jobId: string, stats: Map<string, CorrectionLearningStat>) {
  const value: Record<string, CorrectionLearningStat> = {};
  for (const [key, stat] of stats) {
    value[key] = { count: stat.count, prompted: stat.prompted };
  }
  safeWriteStorage(correctionStatsStorageKey(jobId), JSON.stringify(value));
}

export function getRemainingCorrectionOccurrences(segments: TranscriptSegment[], from: string, excludeSegmentId: string) {
  let remainingCount = 0;
  let sampleSegmentId: string | null = null;

  for (const segment of segments) {
    if (segment.id === excludeSegmentId) {
      continue;
    }
    const count = countOccurrences(segmentText(segment), from);
    if (count === 0) {
      continue;
    }
    remainingCount += count;
    sampleSegmentId ??= segment.id;
  }

  return { remainingCount, sampleSegmentId };
}

export function sanitizeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "AI整理稿";
}

function countOccurrences(text: string, term: string) {
  if (!term) {
    return 0;
  }

  let count = 0;
  let index = text.indexOf(term);
  while (index >= 0) {
    count += 1;
    index = text.indexOf(term, index + term.length);
  }
  return count;
}

export type WorkbenchExportAvailabilityInput = {
  formatCount: number;
  segmentCount: number;
  markedCount: number;
  hasSummary: boolean;
  hasAiDraft: boolean;
  includeSummary: boolean;
  includeAiDraft: boolean;
  includeOriginalSegments: boolean;
  includeHighlights: boolean;
  highlightsOnly: boolean;
};

export function getWorkbenchExportAvailability(input: WorkbenchExportAvailabilityInput) {
  if (input.formatCount === 0) {
    return { canExport: false, reason: "请至少选择一种导出格式。" };
  }

  if (input.segmentCount === 0) {
    return { canExport: false, reason: "当前任务还没有可导出的转写分段。" };
  }

  if (input.highlightsOnly) {
    return input.markedCount > 0
      ? { canExport: true, reason: null }
      : { canExport: false, reason: "没有精华段落，不能只导出精华。" };
  }

  const hasSelectedContent =
    (input.includeOriginalSegments && input.segmentCount > 0) ||
    (input.includeSummary && input.hasSummary) ||
    (input.includeAiDraft && input.hasAiDraft) ||
    (input.includeHighlights && input.markedCount > 0);

  if (!hasSelectedContent) {
    return {
      canExport: false,
      reason: "当前导出偏好没有选中任何已有内容，请勾选原始分段、总结、AI 整理稿或精华。",
    };
  }

  return { canExport: true, reason: null };
}

export function deriveWorkbenchProgress(input: {
  jobStatus: TranscriptJobStatus;
  precheckStatus: TranscriptRevisionStatus | null;
  precheckBusy: boolean;
  pendingDoubtCount: number;
  pendingFrequentCount: number;
  hasSucceededRevision: boolean;
}) {
  const transcriptionDone = input.jobStatus === "succeeded";
  const pendingPrecheckCount = input.pendingDoubtCount + input.pendingFrequentCount;
  const precheckCompleted = input.precheckStatus === "succeeded" || input.precheckStatus === "partial_failure";
  const precheckDone = Boolean(precheckCompleted && pendingPrecheckCount === 0);
  const revisionDone = input.hasSucceededRevision;
  const transcriptionStatus: WorkbenchProgressStepStatus = transcriptionDone ? "done" : "current";
  const precheckStatus: WorkbenchProgressStepStatus = precheckDone ? "done" : transcriptionDone ? "current" : "pending";
  const revisionStatus: WorkbenchProgressStepStatus = revisionDone ? "done" : precheckDone ? "current" : "pending";
  const hasEarlierCurrentStep = transcriptionStatus === "current" || precheckStatus === "current" || revisionStatus === "current";
  const exportStatus: WorkbenchProgressStepStatus = revisionDone && !hasEarlierCurrentStep ? "current" : "pending";

  const precheckAction =
    input.precheckBusy || !precheckCompleted
      ? "run_precheck"
      : pendingPrecheckCount > 0
        ? "open_pending"
        : "none";

  return {
    visible: transcriptionDone,
    pendingPrecheckCount,
    steps: [
      {
        id: "transcription",
        label: "转写完成",
        status: transcriptionStatus,
        action: "none",
      },
      {
        id: "precheck",
        label: "词组核对",
        status: precheckStatus,
        action: precheckDone ? "none" : precheckAction,
      },
      {
        id: "revision",
        label: "整理改写",
        status: revisionStatus,
        action: revisionDone ? "none" : precheckDone ? "start_revision" : "none",
      },
      {
        id: "export",
        label: "导出笔记",
        status: exportStatus,
        action: revisionDone ? "export" : "none",
      },
    ] satisfies WorkbenchProgressStep[],
  };
}

export function deriveWorkbenchStageProgress(input: {
  jobStatus: TranscriptJobStatus;
  precheckStatus: TranscriptRevisionStatus | null;
  precheckBusy: boolean;
  pendingDoubtCount: number;
  pendingFrequentCount: number;
  hasSucceededRevision: boolean;
  hasSummary: boolean;
  segmentCount: number;
  revisionCount: number;
  markedCount: number;
  exportAvailable: boolean;
}) {
  const legacyProgress = deriveWorkbenchProgress(input);
  const legacyStepById = new Map(legacyProgress.steps.map((step) => [step.id, step]));
  const pendingPrecheckCount = input.pendingDoubtCount + input.pendingFrequentCount;
  const revisionDone = input.hasSucceededRevision;
  const summaryStatus: WorkbenchProgressStepStatus = input.hasSummary ? "done" : revisionDone ? "current" : "pending";
  const exportStatus: WorkbenchProgressStepStatus =
    revisionDone && legacyStepById.get("export")?.status === "current" ? "current" : "pending";

  const stages: WorkbenchStageProgressItem[] = [
    {
      id: "proofread",
      status: legacyStepById.get("transcription")?.status ?? "pending",
      count: input.segmentCount,
      action: "none",
      blockedReason: input.jobStatus === "succeeded" ? null : "转写完成后才能校对正文。",
    },
    {
      id: "precheck",
      status: legacyStepById.get("precheck")?.status ?? "pending",
      count: pendingPrecheckCount,
      action: legacyStepById.get("precheck")?.action === "run_precheck" ? "run_precheck" : legacyStepById.get("precheck")?.action === "open_pending" ? "open_pending" : "none",
      blockedReason: input.jobStatus === "succeeded" ? null : "转写完成后才能核对词组。",
    },
    {
      id: "revision",
      status: legacyStepById.get("revision")?.status ?? "pending",
      count: input.revisionCount,
      action: legacyStepById.get("revision")?.action === "start_revision" ? "start_revision" : "none",
      blockedReason: legacyStepById.get("revision")?.status === "pending" ? "先完成词组核对，再开始 AI 整理。" : null,
    },
    {
      id: "summary",
      status: summaryStatus,
      count: input.hasSummary ? 1 : 0,
      action: "none",
      blockedReason: revisionDone ? null : "先生成整理稿，再查看成品总结。",
    },
    {
      id: "export",
      status: exportStatus,
      count: input.markedCount,
      action: exportStatus === "current" && input.exportAvailable ? "export" : "none",
      blockedReason: revisionDone ? (input.exportAvailable ? null : "当前导出偏好没有可导出的内容。") : "先完成 AI 整理，再导出成品。",
    },
  ];

  const primaryAction =
    stages.find((stage) => stage.action === "run_precheck")?.action ??
    stages.find((stage) => stage.action === "open_pending")?.action ??
    stages.find((stage) => stage.action === "start_revision")?.action ??
    stages.find((stage) => stage.action === "export")?.action ??
    "none";

  return {
    visible: legacyProgress.visible,
    pendingPrecheckCount,
    primaryAction,
    stages,
  };
}

export function cleanChapterTitle(title: string) {
  return title.replace(/^#{1,6}\s*/, "").trim() || "未命名章节";
}

export function formatOverviewParagraphs(overview: string) {
  const paragraphs = sanitizeSummaryOverview(overview)
    .split(/\n{2,}|\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  return paragraphs.length > 0 ? paragraphs : [overview.trim()].filter(Boolean);
}

export function getOverviewVisibleSlice(paragraphs: string[], expanded: boolean) {
  if (paragraphs.length <= OVERVIEW_VISIBLE_THRESHOLD || expanded) {
    return {
      items: paragraphs,
      hasMore: false,
      total: paragraphs.length,
    };
  }

  return {
    items: paragraphs.slice(0, OVERVIEW_INITIAL_LIMIT),
    hasMore: true,
    total: paragraphs.length,
  };
}

export type WorkbenchSummarySectionId = "overview" | "chapters" | "terms" | "actionItems" | "keyPoints";

export type WorkbenchSummarySection = {
  id: WorkbenchSummarySectionId;
  label: string;
  count: number;
  defaultOpen: boolean;
  visible: boolean;
};

export type RevisionStatusSnapshot = {
  id: string;
  mode: TranscriptRevisionMode;
  status: TranscriptRevisionStatus;
};

export type PrecheckGuidance = {
  title: string;
  description: string;
  primaryLabel: string;
  primaryAction: "start_precheck" | "open_pending";
};

export type PendingTermConfirmResult = {
  items: PendingTermInput[];
  created: number;
  updated: number;
  skipped: number;
  updatedSegments?: TranscriptSegment[];
  replacementMisses?: Array<{ segmentId: string; from: string; to: string }>;
};

export function chunkPendingTermInputs(items: PendingTermInput[], size = PENDING_TERM_CONFIRM_CHUNK_SIZE) {
  const safeSize = Math.max(1, size);
  const chunks: PendingTermInput[][] = [];
  for (let index = 0; index < items.length; index += safeSize) {
    chunks.push(items.slice(index, index + safeSize));
  }
  return chunks;
}

export function emptyPendingTermConfirmResult(items: PendingTermInput[] = []): PendingTermConfirmResult {
  return { items, created: 0, updated: 0, skipped: 0, updatedSegments: [], replacementMisses: [] };
}

export function mergePendingTermConfirmResults(items: PendingTermInput[], results: PendingTermConfirmResult[]): PendingTermConfirmResult {
  return results.reduce<PendingTermConfirmResult>(
    (merged, result) => ({
      items: merged.items,
      created: merged.created + result.created,
      updated: merged.updated + result.updated,
      skipped: merged.skipped + result.skipped,
      updatedSegments: [...(merged.updatedSegments ?? []), ...(result.updatedSegments ?? [])],
      replacementMisses: [...(merged.replacementMisses ?? []), ...(result.replacementMisses ?? [])],
    }),
    emptyPendingTermConfirmResult(items)
  );
}

export function getWorkbenchSummarySections(result: TranscriptSummaryResult | null): WorkbenchSummarySection[] {
  const overviewCount = result?.overview ? formatOverviewParagraphs(result.overview).length : 0;
  const chapterCount = result?.chapters.length ?? 0;
  return [
    {
      id: "overview",
      label: "概要",
      count: overviewCount,
      defaultOpen: true,
      visible: overviewCount > 0,
    },
    {
      id: "chapters",
      label: "章节大纲",
      count: chapterCount,
      defaultOpen: chapterCount > 0 && chapterCount <= SUMMARY_CHAPTER_DEFAULT_OPEN_LIMIT,
      visible: chapterCount > 0,
    },
    {
      id: "terms",
      label: "关键术语",
      count: result?.terms.length ?? 0,
      defaultOpen: false,
      visible: Boolean(result?.terms.length),
    },
    {
      id: "actionItems",
      label: "行动建议",
      count: result?.actionItems.length ?? 0,
      defaultOpen: false,
      visible: Boolean(result?.actionItems.length),
    },
    {
      id: "keyPoints",
      label: "关键要点",
      count: result?.keyPoints.length ?? 0,
      defaultOpen: false,
      visible: Boolean(result?.keyPoints.length),
    },
  ];
}

export function buildPrecheckGuidance(precheckSucceeded: boolean, pendingPrecheckCount: number): PrecheckGuidance {
  if (!precheckSucceeded) {
    return {
      title: "词组核对还没完成",
      description: "为保证整理质量，建议先让 AI 核对一遍人名、品牌、产品名、固定术语等。预计 30-60 秒。",
      primaryLabel: "先核对词组",
      primaryAction: "start_precheck",
    };
  }

  if (pendingPrecheckCount > 0) {
    return {
      title: "词组核对还没完成",
      description: `还有 ${pendingPrecheckCount} 个待确认项没处理，建议先「确认入库」「替换」或「忽略」，再开始整理。`,
      primaryLabel: "去处理疑点",
      primaryAction: "open_pending",
    };
  }

  return {
    title: "词组核对已完成",
    description: "当前没有待确认项，可以开始整理。",
    primaryLabel: "查看待确认",
    primaryAction: "open_pending",
  };
}

export function shouldScrollToRevisionResult(
  prev: RevisionStatusSnapshot[],
  next: RevisionStatusSnapshot[],
  mode: TranscriptRevisionMode
) {
  if (mode === "summary" || mode === "doubts") {
    return false;
  }
  const prevHadRunningRevision = prev.some((revision) => revision.mode === mode && isRevisionActive(revision.status));
  if (!prevHadRunningRevision) {
    return false;
  }
  const nextHasRunningRevision = next.some((revision) => revision.mode === mode && isRevisionActive(revision.status));
  if (nextHasRunningRevision) {
    return false;
  }
  return next.some(
    (revision) =>
      revision.mode === mode &&
      revision.status === "succeeded" &&
      prev.some((previous) => previous.id === revision.id && previous.mode === revision.mode && isRevisionActive(previous.status))
  );
}

export function findArticleChapterForSummaryChapter(
  articleChapters: TranscriptRevisionArticle["chapters"],
  summaryChapter: Pick<TranscriptChapter, "startMs" | "endMs">,
  segments: Array<Pick<TranscriptSegment, "id" | "startMs" | "endMs">>
) {
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const timeline = articleChapters
    .map((chapter) => {
      const segment = segmentById.get(chapter.anchorSegmentId);
      return segment ? { chapter, startMs: segment.startMs } : null;
    })
    .filter((item): item is { chapter: TranscriptRevisionArticle["chapters"][number]; startMs: number } => Boolean(item))
    .sort((a, b) => a.startMs - b.startMs);

  if (timeline.length === 0) {
    return null;
  }

  const summaryStart = Math.max(0, summaryChapter.startMs);
  const summaryEnd = Math.max(summaryStart + 1, summaryChapter.endMs);
  const transcriptEnd =
    segments.length > 0
      ? Math.max(...segments.map((segment) => Math.max(segment.startMs, segment.endMs)))
      : timeline[timeline.length - 1]!.startMs + 1;

  let best: { chapter: TranscriptRevisionArticle["chapters"][number]; overlap: number } | null = null;
  for (let index = 0; index < timeline.length; index += 1) {
    const current = timeline[index]!;
    const nextChapter = timeline[index + 1];
    const chapterEnd = Math.max(current.startMs + 1, nextChapter?.startMs ?? transcriptEnd);
    const overlap = Math.min(summaryEnd, chapterEnd) - Math.max(summaryStart, current.startMs);
    if (overlap <= 0) {
      continue;
    }
    if (!best || overlap > best.overlap) {
      best = { chapter: current.chapter, overlap };
    }
  }

  return best?.chapter ?? null;
}

export function normalizeEditableText(value: string) {
  return value.replace(/\r\n?/g, "\n").replace(/[\u200B-\u200D\uFEFF]/g, "");
}

function sanitizeSummaryOverview(overview: string) {
  return overview
    .replace(/^\?\s*\d+\s*\?{2,}\s*/gm, "")
    .replace(/^第\s*\d+\s*批[：:]\s*/gm, "")
    .trim();
}

function isRevisionActive(status: TranscriptRevisionStatus) {
  return status === "pending" || status === "running";
}
