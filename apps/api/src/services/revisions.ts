import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { timeouts } from "../config/timeouts.js";
import { db } from "../db/client.js";
import { mediaFiles, transcriptJobs, transcriptRevisionBatches, transcriptRevisions, transcriptSegments } from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import {
  appendPersonalMemoryToSystemPrompt,
  normalizeLlmError,
  classifyLlmError,
  type LLMProvider,
  type LlmGenerateOptions,
} from "./llm-provider.js";
import { resolveLlmProvider } from "./llm-providers/registry.js";
import { getProviderMaxContextTokens, type LlmProviderKind } from "./llm-providers/presets.js";
import { buildLlmCredentialsForProfile, type ResolvedLlmCredentials } from "./llm-profiles.js";
import {
  isLlmJsonRecoveryError,
  recoverJsonFromLlmResponseWithMeta,
  LlmJsonRecoveryError,
} from "./llm-json-recovery.js";
import { readPersonalMemoryText } from "./personal-memory.js";
import { getPromptTemplate } from "./prompt-templates.js";
import { validateLlmCredentialsForActive } from "./settings.js";
import { collectGlobalHotwords } from "./transcription.js";

export const revisionModes = ["verbatim", "polished", "summary", "doubts"] as const;
export type RevisionMode = (typeof revisionModes)[number];

export type RevisionDiffItem = {
  segmentId: string;
  originalText: string;
  revisedText: string;
  accepted: boolean | null;
  kind?: "revision" | "question";
  note?: string | null;
};

type RevisionSegment = {
  id: string;
  idx: number;
  startMs: number;
  endMs: number;
  text: string;
};

type SummaryResult = {
  overview: string;
  chapters: Array<{
    title: string;
    startMs: number;
    endMs: number;
    points: string[];
  }>;
  keyPoints: string[];
  actionItems: string[];
  terms: Array<{ term: string; explanation: string }>;
};

// 单批小，单次请求快，容错好。
const maxMaxTokens = 32_000;

type RevisionRetryLogger = {
  info?: (details: Record<string, unknown>, message: string) => void;
  warn: (details: Record<string, unknown>, message: string) => void;
  error?: (details: Record<string, unknown>, message: string) => void;
};

export function estimateJobRevision(jobId: string, modeInput: string | undefined = "polished", profileId?: string | null) {
  const mode = normalizeMode(modeInput);
  const job = requireSucceededJob(jobId);
  const segments = loadSegmentsForJob(job.id);
  const activeLlm = buildLlmCredentialsForProfile(profileId);
  const hotwords = collectGlobalHotwords();
  const memory = readPersonalMemoryText();
  const inputTokens = estimateInputTokens(segments, hotwords, memory, mode);
  const outputTokens = estimateOutputTokens(segments, mode);

  return {
    model: activeLlm.creds.model,
    provider: activeLlm.kind,
    llmProfileId: activeLlm.profileId,
    llmProfileLabel: activeLlm.profileLabel,
    mode,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    estimatedCost: estimateCost(activeLlm.creds.model, inputTokens, outputTokens),
    segmentCount: segments.length,
  };
}

export function createFullRevision(
  jobId: string | undefined,
  modeInput: string | undefined = "polished",
  templateId?: string,
  profileId?: string | null,
  logger?: RevisionRetryLogger
) {
  if (!jobId) {
    throw badRequest("缺少转写任务 ID");
  }
  const template = templateId ? getPromptTemplate(templateId) : null;
  const mode = template ? inferModeFromTemplateName(template.name, modeInput) : normalizeMode(modeInput);
  const job = requireSucceededJob(jobId);
  const estimate = estimateJobRevision(job.id, mode, profileId);
  const revisionId = randomUUID();
  const timestamp = nowIso();
  const activeLlm = buildLlmCredentialsForProfile(profileId);
  const missing = validateLlmCredentialsForActive(activeLlm);
  if (missing.length > 0) {
    throw badRequest(`请先到设置页添加可用的 AI 服务：${missing.join(", ")}`);
  }

  db.insert(transcriptRevisions)
    .values({
      id: revisionId,
      jobId: job.id,
      scope: "full",
      mode,
      targetSegmentId: null,
      status: "pending",
      provider: activeLlm.kind,
      model: activeLlm.creds.model,
      llmProfileId: activeLlm.profileId,
      llmProfileLabel: activeLlm.profileLabel,
      diff: JSON.stringify([]),
      contentJson: null,
      resultJson: null,
      tokensUsed: null,
      estimatedCost: estimate.estimatedCost,
      finalCost: null,
      errorMessage: null,
      progressPercent: 0,
      progressStep: null,
      progressDetail: null,
      estimatedRemainingSeconds: null,
      cancelledAt: null,
      createdAt: timestamp,
      finishedAt: null,
    })
    .run();

  setImmediate(() => {
    void runRevision(revisionId, template?.content ?? null, logger);
  });

  return getRevision(revisionId);
}

export function enqueueSummaryRevisionForJob(jobId: string, logger?: RevisionRetryLogger) {
  const job = requireSucceededJob(jobId);
  const existing = db
    .select()
    .from(transcriptRevisions)
    .where(and(eq(transcriptRevisions.jobId, job.id), eq(transcriptRevisions.scope, "full"), eq(transcriptRevisions.mode, "summary")))
    .orderBy(desc(transcriptRevisions.createdAt))
    .all()
    .find((revision) => revision.status === "pending" || revision.status === "running" || revision.status === "succeeded");

  if (existing) {
    return serializeRevision(existing);
  }

  try {
    return createFullRevision(job.id, "summary", undefined, undefined, logger);
  } catch (error) {
    logger?.warn({ jobId: job.id, message: normalizeLlmError(error) }, "自动全文总结未启动");
    return null;
  }
}

export function createSegmentRevision(
  segmentId: string,
  modeInput: string | undefined = "verbatim",
  profileId?: string | null,
  logger?: RevisionRetryLogger
) {
  const mode = normalizeMode(modeInput);
  if (mode === "summary") {
    throw badRequest("单段校对不支持总结归纳模式");
  }

  const segment = db.select().from(transcriptSegments).where(eq(transcriptSegments.id, segmentId)).get();
  if (!segment) {
    throw notFound("转写分段不存在");
  }

  const job = requireSucceededJob(segment.transcriptJobId);
  const activeLlm = buildLlmCredentialsForProfile(profileId);
  const missing = validateLlmCredentialsForActive(activeLlm);
  if (missing.length > 0) {
    throw badRequest(`请先到设置页添加可用的 AI 服务：${missing.join(", ")}`);
  }

  const revisionSegment = toRevisionSegment(segment);
  const hotwords = collectGlobalHotwords();
  const memory = readPersonalMemoryText();
  const estimate = {
    inputTokens: estimateInputTokens([revisionSegment], hotwords, memory, mode),
    outputTokens: estimateOutputTokens([revisionSegment], mode),
  };
  const revisionId = randomUUID();
  const timestamp = nowIso();

  db.insert(transcriptRevisions)
    .values({
      id: revisionId,
      jobId: job.id,
      scope: "segment",
      mode,
      targetSegmentId: segment.id,
      status: "pending",
      provider: activeLlm.kind,
      model: activeLlm.creds.model,
      llmProfileId: activeLlm.profileId,
      llmProfileLabel: activeLlm.profileLabel,
      diff: JSON.stringify([]),
      contentJson: null,
      resultJson: null,
      tokensUsed: null,
      estimatedCost: estimateCost(activeLlm.creds.model, estimate.inputTokens, estimate.outputTokens),
      finalCost: null,
      errorMessage: null,
      progressPercent: 0,
      progressStep: null,
      progressDetail: null,
      estimatedRemainingSeconds: null,
      cancelledAt: null,
      createdAt: timestamp,
      finishedAt: null,
    })
    .run();

  setImmediate(() => {
    void runRevision(revisionId, null, logger);
  });

  return getRevision(revisionId);
}

export function listRevisions(jobId: string) {
  requireJob(jobId);
  return db
    .select()
    .from(transcriptRevisions)
    .where(eq(transcriptRevisions.jobId, jobId))
    .orderBy(desc(transcriptRevisions.createdAt))
    .all()
    .map(serializeRevision);
}

export function getRevision(revisionId: string) {
  const revision = db.select().from(transcriptRevisions).where(eq(transcriptRevisions.id, revisionId)).get();
  if (!revision) {
    throw notFound("AI 整理任务不存在");
  }
  return serializeRevision(revision);
}

export function cancelRevision(revisionId: string) {
  const revision = getStoredRevision(revisionId);
  if (revision.status === "succeeded" || revision.status === "failed" || revision.status === "cancelled") {
    return serializeRevision(revision);
  }
  const timestamp = nowIso();
  markRevisionBatchesCancelled(revisionId);
  db.update(transcriptRevisions)
    .set({
      status: "cancelled",
      cancelledAt: timestamp,
      progressStep: "已取消",
      progressDetail: JSON.stringify({ currentStep: "已取消", completedSteps: [], pendingSteps: [] }),
      estimatedRemainingSeconds: 0,
      errorMessage: null,
      finishedAt: timestamp,
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
  return getRevision(revisionId);
}

export function retryFailedRevisionBatches(revisionId: string, logger?: RevisionRetryLogger) {
  const revision = getStoredRevision(revisionId);
  const failedBatches = listStoredRevisionBatches(revisionId).filter((batch) => batch.status === "failed");
  if (failedBatches.length === 0) {
    throw badRequest("没有可重试的失败批次");
  }
  for (const batch of failedBatches) {
    db.update(transcriptRevisionBatches)
      .set({
        status: "pending",
        partialContent: null,
        errorMessage: null,
        startedAt: null,
        finishedAt: null,
        retryCount: batch.retryCount + 1,
      })
      .where(eq(transcriptRevisionBatches.id, batch.id))
      .run();
  }
  db.update(transcriptRevisions)
    .set({
      status: "pending",
      errorMessage: null,
      progressStep: "等待重试失败批次",
      progressPercent: Math.max(0, Math.min(99, revision.progressPercent ?? 0)),
      progressDetail: JSON.stringify({ currentStep: "等待重试失败批次", retryingFailedBatches: failedBatches.length }),
      estimatedRemainingSeconds: null,
      partialFailureCount: 0,
      finishedAt: null,
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();

  setImmediate(() => {
    void runRevision(revisionId, null, logger);
  });

  return getRevision(revisionId);
}

export function updateRevisionDiff(
  revisionId: string,
  updates: Array<{ segmentId: string; accepted: boolean | null }>
) {
  const revision = getStoredRevision(revisionId);
  const updateMap = new Map(updates.map((item) => [item.segmentId, item.accepted]));
  const nextDiff = parseDiff(revision.diff).map((item) =>
    updateMap.has(item.segmentId) ? { ...item, accepted: updateMap.get(item.segmentId) ?? null } : item
  );

  db.update(transcriptRevisions)
    .set({ diff: JSON.stringify(nextDiff) })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();

  return getRevision(revisionId);
}

export function applyRevision(revisionId: string) {
  const revision = getStoredRevision(revisionId);
  if (revision.status !== "succeeded") {
    throw badRequest("AI 整理任务尚未完成，不能应用修订");
  }

  if (normalizeMode(revision.mode) === "summary") {
    throw badRequest("总结归纳结果是大纲，不会直接覆盖逐字稿");
  }

  const acceptedItems = parseDiff(revision.diff).filter((item) => item.accepted === true);
  const timestamp = nowIso();

  for (const item of acceptedItems) {
    db.update(transcriptSegments)
      .set({
        editedText: item.revisedText,
        edited: true,
        updatedAt: timestamp,
      })
      .where(eq(transcriptSegments.id, item.segmentId))
      .run();
  }

  return { applied: acceptedItems.length };
}

async function runRevision(revisionId: string, customPrompt: string | null = null, logger?: RevisionRetryLogger) {
  const revision = getStoredRevision(revisionId);
  const mode = normalizeMode(revision.mode);

  try {
    ensureRevisionNotCancelled(revisionId);
  } catch (error) {
    if (error instanceof RevisionCancelledError) {
      markRevisionCancelled(revisionId);
      return;
    }
    throw error;
  }

  db.update(transcriptRevisions)
    .set({ status: "running", errorMessage: null, progressPercent: 5, progressStep: "准备数据", estimatedRemainingSeconds: null })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();

  try {
    updateRevisionProgress(revisionId, 5, "准备数据", { currentStep: "准备数据", completedSteps: [], pendingSteps: ["分批", "调用 LLM", "解析 JSON", "AI 自检", "保存"] });
    if (mode === "summary") {
      await runSummaryRevision(revisionId, revision.jobId, logger);
    } else {
      await runTextRevision(revisionId, revision.jobId, revision.scope, revision.targetSegmentId, mode, customPrompt, logger);
    }
  } catch (error) {
    if (error instanceof RevisionCancelledError) {
      markRevisionCancelled(revisionId);
      return;
    }
    db.update(transcriptRevisions)
      .set({
        status: "failed",
        errorMessage: normalizeLlmError(error),
        progressStep: "失败",
        progressDetail: JSON.stringify({ currentStep: "失败", completedSteps: [], pendingSteps: [] }),
        estimatedRemainingSeconds: 0,
        finishedAt: nowIso(),
      })
      .where(eq(transcriptRevisions.id, revisionId))
      .run();
  }
}

async function runTextRevision(
  revisionId: string,
  jobId: string,
  scope: string,
  targetSegmentId: string | null,
  mode: Exclude<RevisionMode, "summary">,
  customPrompt: string | null = null,
  logger?: RevisionRetryLogger
) {
  const revision = getStoredRevision(revisionId);
  const activeLlm = buildLlmCredentialsForProfile(revision.llmProfileId);
  const provider = resolveLlmProvider(activeLlm.kind);
  const hotwords = collectGlobalHotwords();
  const memory = readPersonalMemoryText();
  const sourceSegments = scope === "segment" && targetSegmentId ? loadSingleSegment(targetSegmentId) : loadSegmentsForJob(jobId);
  const batches = makeBatches(sourceSegments, hotwords, memory, mode, getBatchLimits(activeLlm.kind, activeLlm.creds.model, mode));
  const storedBatches = ensureRevisionBatchRows(revisionId, batches);
  const diff: RevisionDiffItem[] = [];
  let totalTokens = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  const batchDurationsSec: number[] = [];
  const defaultBatchSeconds = readRecentBatchSeconds(mode) ?? 120;

  ensureRevisionNotCancelled(revisionId);
  updateRevisionProgress(revisionId, 10, "分批", buildProgressDetail(batches.length, 0, null, batchDurationsSec), estimateRemainingSeconds(batches.length, 0, batchDurationsSec, defaultBatchSeconds));

  for (let index = 0; index < batches.length; index += 1) {
    ensureRevisionNotCancelled(revisionId);
    const storedBatch = storedBatches[index];
    if (!storedBatch) {
      continue;
    }
    if (storedBatch.status === "succeeded") {
      diff.push(...parseDiff(storedBatch.resultDiffJson));
      totalTokens += storedBatch.tokensUsed ?? 0;
      promptTokens += storedBatch.promptTokens ?? 0;
      completionTokens += storedBatch.completionTokens ?? 0;
      continue;
    }
    const startedAt = Date.now();
    const batchPercent = Math.floor(10 + (index / Math.max(1, batches.length)) * 70);
    const batchStep = `调用 LLM 第 ${index + 1}/${batches.length} 批`;
    const batchDetail = buildProgressDetail(batches.length, index, index + 1, batchDurationsSec);
    const batchRemainingSeconds = estimateRemainingSeconds(batches.length, index, batchDurationsSec, defaultBatchSeconds);
    updateRevisionProgress(revisionId, batchPercent, batchStep, batchDetail, batchRemainingSeconds);
    markRevisionBatchRunning(storedBatch.id);
    try {
      const partialUpdater = createRevisionPartialUpdater(
        revisionId,
        batchPercent,
        batchStep,
        batchDetail,
        batchRemainingSeconds,
        storedBatch.id
      );
      const result = await runRevisionBatchWithRetry({
        batchIndex: index + 1,
        logger,
        run: () =>
          reviseBatch({
            llm: activeLlm,
            provider,
            hotwords,
            memory,
            mode,
            customPrompt,
            segments: batches[index] ?? [],
            batchIndex: index + 1,
            batchCount: batches.length,
            logger,
            onPartialContent: partialUpdater,
          }),
      });
      diff.push(...result.diff);
      totalTokens += result.tokensUsed ?? 0;
      promptTokens += result.promptTokens ?? 0;
      completionTokens += result.completionTokens ?? 0;
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      markRevisionBatchSucceeded(storedBatch.id, result.diff, result.tokensUsed, result.promptTokens, result.completionTokens);
    } catch (error) {
      markRevisionBatchFailed(storedBatch.id, normalizeLlmError(error));
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      logger?.warn({ revisionId, batchIndex: index + 1, message: normalizeLlmError(error) }, "AI 整理批次失败，保留其他批次结果");
    }
  }

  ensureRevisionNotCancelled(revisionId);
  const finalBatchRows = listStoredRevisionBatches(revisionId);
  const failedBatchCount = finalBatchRows.filter((batch) => batch.status === "failed").length;
  updateRevisionProgress(revisionId, 85, "解析 JSON", buildProgressDetail(batches.length, batches.length, null, batchDurationsSec), 20);
  updateRevisionProgress(revisionId, 90, "AI 自检", buildProgressDetail(batches.length, batches.length, null, batchDurationsSec), 10);
  updateRevisionProgress(revisionId, 95, "保存结果", buildProgressDetail(batches.length, batches.length, null, batchDurationsSec), 5);

  const finalCost =
    promptTokens > 0 || completionTokens > 0
      ? estimateCost(activeLlm.creds.model, promptTokens, completionTokens)
      : estimateCost(activeLlm.creds.model, estimateInputTokens(sourceSegments, hotwords, memory, mode), estimateOutputTokens(sourceSegments, mode));

  db.update(transcriptRevisions)
    .set({
      status: failedBatchCount > 0 ? "partial_failure" : "succeeded",
      diff: JSON.stringify(diff),
      contentJson: null,
      resultJson: null,
      tokensUsed: totalTokens || null,
      finalCost,
      progressPercent: 100,
      progressStep: failedBatchCount > 0 ? "部分完成" : "完成",
      progressDetail: JSON.stringify({
        ...buildProgressDetail(batches.length, batches.length, null, batchDurationsSec),
        failedBatchCount,
      }),
      estimatedRemainingSeconds: 0,
      partialFailureCount: failedBatchCount,
      errorMessage: failedBatchCount > 0 ? `${failedBatchCount} 批 AI 整理失败，可点击“重试失败批次”继续` : null,
      finishedAt: nowIso(),
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();

  if (failedBatchCount === 0) {
    setImmediate(() => {
      void runHallucinationCheck(revisionId);
    });
  }
}

async function runSummaryRevision(revisionId: string, jobId: string, logger?: RevisionRetryLogger) {
  const revision = getStoredRevision(revisionId);
  const activeLlm = buildLlmCredentialsForProfile(revision.llmProfileId);
  const provider = resolveLlmProvider(activeLlm.kind);
  const hotwords = collectGlobalHotwords();
  const memory = readPersonalMemoryText();
  const sourceSegments = loadSegmentsForJob(jobId);
  const batches = makeBatches(sourceSegments, hotwords, memory, "summary", getBatchLimits(activeLlm.kind, activeLlm.creds.model, "summary"));
  const storedBatches = ensureRevisionBatchRows(revisionId, batches);
  const summaries: SummaryResult[] = [];
  let totalTokens = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  const batchDurationsSec: number[] = [];
  const defaultBatchSeconds = readRecentBatchSeconds("summary") ?? 120;

  ensureRevisionNotCancelled(revisionId);
  updateRevisionProgress(revisionId, 10, "分批", buildProgressDetail(batches.length, 0, null, batchDurationsSec), estimateRemainingSeconds(batches.length, 0, batchDurationsSec, defaultBatchSeconds));

  for (let index = 0; index < batches.length; index += 1) {
    ensureRevisionNotCancelled(revisionId);
    const storedBatch = storedBatches[index];
    if (!storedBatch) {
      continue;
    }
    if (storedBatch.status === "succeeded") {
      const summary = parseStoredBatchSummary(storedBatch.resultDiffJson);
      if (summary) {
        summaries.push(summary);
      }
      totalTokens += storedBatch.tokensUsed ?? 0;
      promptTokens += storedBatch.promptTokens ?? 0;
      completionTokens += storedBatch.completionTokens ?? 0;
      continue;
    }
    const startedAt = Date.now();
    const batchPercent = Math.floor(10 + (index / Math.max(1, batches.length)) * 70);
    const batchStep = `调用 LLM 第 ${index + 1}/${batches.length} 批`;
    const batchDetail = buildProgressDetail(batches.length, index, index + 1, batchDurationsSec);
    const batchRemainingSeconds = estimateRemainingSeconds(batches.length, index, batchDurationsSec, defaultBatchSeconds);
    updateRevisionProgress(revisionId, batchPercent, batchStep, batchDetail, batchRemainingSeconds);
    markRevisionBatchRunning(storedBatch.id);
    try {
      const partialUpdater = createRevisionPartialUpdater(
        revisionId,
        batchPercent,
        batchStep,
        batchDetail,
        batchRemainingSeconds,
        storedBatch.id
      );
      const result = await runRevisionBatchWithRetry({
        batchIndex: index + 1,
        logger,
        run: () =>
          summarizeBatch({
            llm: activeLlm,
            provider,
            hotwords,
            memory,
            segments: batches[index] ?? [],
            batchIndex: index + 1,
            batchCount: batches.length,
            logger,
            onPartialContent: partialUpdater,
          }),
      });
      summaries.push(result.summary);
      totalTokens += result.tokensUsed ?? 0;
      promptTokens += result.promptTokens ?? 0;
      completionTokens += result.completionTokens ?? 0;
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      markRevisionBatchSucceeded(storedBatch.id, result.summary, result.tokensUsed, result.promptTokens, result.completionTokens);
    } catch (error) {
      markRevisionBatchFailed(storedBatch.id, normalizeLlmError(error));
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      logger?.warn({ revisionId, batchIndex: index + 1, message: normalizeLlmError(error) }, "总结归纳批次失败，保留其他批次结果");
    }
  }

  ensureRevisionNotCancelled(revisionId);
  const finalBatchRows = listStoredRevisionBatches(revisionId);
  const failedBatchCount = finalBatchRows.filter((batch) => batch.status === "failed").length;
  updateRevisionProgress(revisionId, 85, "解析 JSON", buildProgressDetail(batches.length, batches.length, null, batchDurationsSec), 20);
  const summary = mergeSummaries(summaries);
  const job = requireJob(jobId);
  updateRevisionProgress(revisionId, 95, "保存结果", buildProgressDetail(batches.length, batches.length, null, batchDurationsSec), 5);
  if (failedBatchCount === 0) {
    db.update(mediaFiles)
      .set({
        summaryJson: JSON.stringify(summary),
        chaptersJson: JSON.stringify(summary.chapters),
        updatedAt: nowIso(),
      })
      .where(eq(mediaFiles.id, job.mediaFileId))
      .run();
  }
  const finalCost =
    promptTokens > 0 || completionTokens > 0
      ? estimateCost(activeLlm.creds.model, promptTokens, completionTokens)
      : estimateCost(activeLlm.creds.model, estimateInputTokens(sourceSegments, hotwords, memory, "summary"), estimateOutputTokens(sourceSegments, "summary"));

  db.update(transcriptRevisions)
    .set({
      status: failedBatchCount > 0 ? "partial_failure" : "succeeded",
      diff: JSON.stringify([]),
      contentJson: JSON.stringify(summary),
      resultJson: JSON.stringify(summary),
      tokensUsed: totalTokens || null,
      finalCost,
      progressPercent: 100,
      progressStep: failedBatchCount > 0 ? "部分完成" : "完成",
      progressDetail: JSON.stringify({
        ...buildProgressDetail(batches.length, batches.length, null, batchDurationsSec),
        failedBatchCount,
      }),
      estimatedRemainingSeconds: 0,
      partialFailureCount: failedBatchCount,
      errorMessage: failedBatchCount > 0 ? `${failedBatchCount} 批总结归纳失败，可点击“重试失败批次”继续` : null,
      finishedAt: nowIso(),
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
}

class RevisionCancelledError extends Error {
  constructor() {
    super("AI 整理已取消");
  }
}

function ensureRevisionNotCancelled(revisionId: string) {
  const revision = getStoredRevision(revisionId);
  if (revision.cancelledAt || revision.status === "cancelled") {
    throw new RevisionCancelledError();
  }
}

function markRevisionCancelled(revisionId: string) {
  const timestamp = nowIso();
  markRevisionBatchesCancelled(revisionId);
  db.update(transcriptRevisions)
    .set({
      status: "cancelled",
      cancelledAt: timestamp,
      progressStep: "已取消",
      progressDetail: JSON.stringify({ currentStep: "已取消", completedSteps: [], pendingSteps: [] }),
      estimatedRemainingSeconds: 0,
      errorMessage: null,
      finishedAt: timestamp,
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
}

function updateRevisionProgress(
  revisionId: string,
  percent: number,
  step: string,
  detail: Record<string, unknown>,
  estimatedRemainingSeconds: number | null = null
) {
  db.update(transcriptRevisions)
    .set({
      progressPercent: Math.max(0, Math.min(100, Math.round(percent))),
      progressStep: step,
      progressDetail: JSON.stringify({ ...detail, currentStep: step }),
      estimatedRemainingSeconds,
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
}

function createRevisionPartialUpdater(
  revisionId: string,
  percent: number,
  step: string,
  detail: Record<string, unknown>,
  estimatedRemainingSeconds: number | null,
  batchId?: string
) {
  let lastUpdateAt = 0;
  return (content: string) => {
    const timestamp = Date.now();
    if (timestamp - lastUpdateAt < 1_000) {
      return;
    }
    lastUpdateAt = timestamp;
    if (batchId) {
      updateRevisionBatchPartial(batchId, content);
    }
    updateRevisionProgress(
      revisionId,
      percent,
      step,
      {
        ...detail,
        streamContent: truncateStreamContent(content),
        streamContentTruncated: content.length > maxStreamProgressChars,
      },
      estimatedRemainingSeconds
    );
  };
}

const maxStreamProgressChars = 20_000;

function truncateStreamContent(content: string) {
  if (content.length <= maxStreamProgressChars) {
    return content;
  }
  return content.slice(-maxStreamProgressChars);
}

function buildProgressDetail(totalBatches: number, completedBatches: number, currentBatch: number | null, batchDurationsSec: number[]) {
  const completedSteps = ["准备数据"];
  if (totalBatches > 0) {
    completedSteps.push(`分批 (${totalBatches} 批)`);
  }
  for (let index = 0; index < completedBatches; index += 1) {
    completedSteps.push(`第 ${index + 1} 批`);
  }
  const pendingSteps: string[] = [];
  for (let index = Math.max(completedBatches + (currentBatch ? 1 : 0), 0); index < totalBatches; index += 1) {
    pendingSteps.push(`第 ${index + 1} 批`);
  }
  pendingSteps.push("JSON 解析", "AI 自检", "保存");
  return {
    totalBatches,
    completedBatches,
    currentBatch,
    batchDurationsSec,
    completedSteps,
    pendingSteps,
  };
}

function estimateRemainingSeconds(totalBatches: number, completedBatches: number, batchDurationsSec: number[], fallbackBatchSeconds: number) {
  const averageBatchSeconds =
    batchDurationsSec.length > 0
      ? Math.max(1, Math.round(batchDurationsSec.reduce((sum, value) => sum + value, 0) / batchDurationsSec.length))
      : fallbackBatchSeconds;
  return Math.max(0, (totalBatches - completedBatches) * averageBatchSeconds);
}

function readRecentBatchSeconds(mode: RevisionMode) {
  const rows = db
    .select({ progressDetail: transcriptRevisions.progressDetail })
    .from(transcriptRevisions)
    .where(and(eq(transcriptRevisions.mode, mode), eq(transcriptRevisions.status, "succeeded")))
    .orderBy(desc(transcriptRevisions.finishedAt))
    .limit(10)
    .all();
  const durations = rows.flatMap((row) => {
    if (!row.progressDetail) {
      return [] as number[];
    }
    try {
      const parsed = JSON.parse(row.progressDetail) as { batchDurationsSec?: unknown };
      return Array.isArray(parsed.batchDurationsSec)
        ? parsed.batchDurationsSec.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0)
        : [];
    } catch {
      return [] as number[];
    }
  });
  if (durations.length === 0) {
    return null;
  }
  return Math.max(1, Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length));
}

export async function runRevisionBatchWithRetry<T>(input: {
  batchIndex: number;
  run: () => Promise<T>;
  logger?: RevisionRetryLogger;
  sleep?: (ms: number) => Promise<void>;
}) {
  const sleep = input.sleep ?? delay;
  for (let attemptIndex = 0; ; attemptIndex += 1) {
    try {
      return await input.run();
    } catch (error) {
      const classified = classifyLlmError(error);
      const retryDelaysMs = classified.kind === "rate_limit" ? timeouts.llmRetryDelaysRateLimit : timeouts.llmRetryDelays;
      const delayMs = retryDelaysMs[attemptIndex];
      if (delayMs === undefined || !isRetryableRevisionError(error)) {
        throw error;
      }

      const retryAttempt = attemptIndex + 1;
      input.logger?.warn(
        {
          batchIndex: input.batchIndex,
          retryAttempt,
          delayMs,
          message: normalizeLlmError(error),
        },
        `第 ${input.batchIndex} 批第 ${retryAttempt} 次重试`
      );
      await sleep(delayMs);
    }
  }
}

export function isRetryableRevisionError(error: unknown) {
  return classifyLlmError(error).retryable;
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function runHallucinationCheck(revisionId: string) {
  const revision = getStoredRevision(revisionId);
  const mode = normalizeMode(revision.mode);
  if (revision.status !== "succeeded" || mode === "summary" || mode === "doubts") {
    return;
  }

  const diff = parseDiff(revision.diff).filter((item) => item.kind !== "question");
  if (diff.length === 0) {
    saveHallucinationSegments(revisionId, []);
    return;
  }

  try {
    const activeLlm = buildLlmCredentialsForProfile(revision.llmProfileId);
    const missing = validateLlmCredentialsForActive(activeLlm);
    if (missing.length > 0) {
      saveHallucinationSegments(revisionId, []);
      return;
    }
    const response = await resolveLlmProvider(activeLlm.kind).generate(activeLlm.creds, {
      systemPrompt: [
        "你是转写整理稿事实自检助手。",
        "只对比原文和整理稿，找出整理稿里原文没有的信息。",
        "不要评价润色是否自然，只标记新增事实、数字、人名、地点、结论等疑似瞎编内容。",
        "只返回 JSON。",
      ].join("\n"),
      userMessage: JSON.stringify({
        items: diff.map((item) => ({
          segmentId: item.segmentId,
          originalText: item.originalText,
          revisedText: item.revisedText,
        })),
      }),
      jsonMode: true,
      temperature: 0,
      maxTokens: 4000,
      thinkingEnabled: getThinkingEnabled(activeLlm),
      jsonSchema: {
        name: "hallucination_check",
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
                  segmentId: { type: "string" },
                  start: { type: "integer" },
                  end: { type: "integer" },
                  severity: { type: "string", enum: ["low", "medium", "high"] },
                },
                required: ["segmentId", "start", "end", "severity"],
              },
            },
          },
          required: ["items"],
        },
      },
    });
    const parsed = parseJsonObject(response.content);
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    saveHallucinationSegments(
      revisionId,
      items
        .map((item) => normalizeHallucinationItem(item))
        .filter((item): item is { segmentId: string; start: number; end: number; severity: "low" | "medium" | "high" } =>
          Boolean(item)
        )
    );
  } catch {
    saveHallucinationSegments(revisionId, []);
  }
}

export function acceptHallucinationSegment(revisionId: string, segmentId: string) {
  const revision = getStoredRevision(revisionId);
  saveHallucinationSegments(
    revisionId,
    parseHallucinationSegments(revision.hallucinationSegmentsJson).filter((item) => item.segmentId !== segmentId)
  );
  return getRevision(revisionId);
}

export function rejectHallucinationSegment(revisionId: string, segmentId: string) {
  const revision = getStoredRevision(revisionId);
  const nextDiff = parseDiff(revision.diff).map((item) =>
    item.segmentId === segmentId ? { ...item, revisedText: item.originalText, accepted: false } : item
  );
  db.update(transcriptRevisions)
    .set({
      diff: JSON.stringify(nextDiff),
      hallucinationSegmentsJson: JSON.stringify(
        parseHallucinationSegments(revision.hallucinationSegmentsJson).filter((item) => item.segmentId !== segmentId)
      ),
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
  return getRevision(revisionId);
}

export async function regenerateHallucinationSegment(revisionId: string, segmentId: string) {
  const revision = getStoredRevision(revisionId);
  const mode = normalizeMode(revision.mode);
  if (mode === "summary") {
    throw badRequest("总结稿不支持单段重生");
  }
  const segment = loadSingleSegment(segmentId)[0];
  if (!segment) {
    throw notFound("转写分段不存在");
  }
  const activeLlm = buildLlmCredentialsForProfile(revision.llmProfileId);
  const missing = validateLlmCredentialsForActive(activeLlm);
  if (missing.length > 0) {
    throw badRequest(`请先到设置页添加可用的 AI 服务：${missing.join(", ")}`);
  }
  const result = await reviseBatch({
    llm: activeLlm,
    provider: resolveLlmProvider(activeLlm.kind),
    hotwords: collectGlobalHotwords(),
    memory: readPersonalMemoryText(),
    mode: mode === "doubts" ? "polished" : mode,
    customPrompt: "只重写这一段。不得加入原文没有的新事实；表达自然即可。",
    segments: [segment],
    batchIndex: 1,
    batchCount: 1,
  });
  const regenerated = result.diff[0];
  const nextDiff = parseDiff(revision.diff).map((item) =>
    item.segmentId === segmentId && regenerated ? { ...item, revisedText: regenerated.revisedText, accepted: null } : item
  );
  db.update(transcriptRevisions)
    .set({
      diff: JSON.stringify(nextDiff),
      hallucinationSegmentsJson: JSON.stringify(
        parseHallucinationSegments(revision.hallucinationSegmentsJson).filter((item) => item.segmentId !== segmentId)
      ),
    })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
  return getRevision(revisionId);
}

function saveHallucinationSegments(
  revisionId: string,
  items: Array<{ segmentId?: string; start: number; end: number; severity?: "low" | "medium" | "high" }>
) {
  db.update(transcriptRevisions)
    .set({ hallucinationSegmentsJson: JSON.stringify(items) })
    .where(eq(transcriptRevisions.id, revisionId))
    .run();
}

function normalizeHallucinationItem(value: unknown) {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.segmentId !== "string") {
    return null;
  }
  const start = typeof record.start === "number" ? Math.max(0, Math.floor(record.start)) : 0;
  const end = typeof record.end === "number" ? Math.max(start, Math.floor(record.end)) : start;
  const severity = record.severity === "low" || record.severity === "high" ? record.severity : "medium";
  return { segmentId: record.segmentId, start, end, severity };
}

function getThinkingEnabled(input: ResolvedLlmCredentials) {
  return input.kind === "volcengine" ? input.creds.thinkingEnabled : false;
}

type ReviseBatchInput = {
  llm: ResolvedLlmCredentials;
  provider: LLMProvider;
  hotwords: string[];
  memory: string;
  mode: Exclude<RevisionMode, "summary">;
  customPrompt?: string | null;
  segments: RevisionSegment[];
  batchIndex: number;
  batchCount: number;
  logger?: RevisionRetryLogger;
  onPartialContent?: (content: string) => void;
};

type SummaryBatchInput = {
  llm: ResolvedLlmCredentials;
  provider: LLMProvider;
  hotwords: string[];
  memory: string;
  segments: RevisionSegment[];
  batchIndex: number;
  batchCount: number;
  logger?: RevisionRetryLogger;
  onPartialContent?: (content: string) => void;
};

async function generateWithStream(
  provider: LLMProvider,
  creds: unknown,
  options: LlmGenerateOptions,
  onPartialContent?: (content: string) => void
) {
  let assembled = "";
  return provider.generateStream(creds, options, (chunk) => {
    if (chunk.done) {
      return;
    }
    assembled += chunk.delta;
    onPartialContent?.(assembled);
  });
}

async function reviseBatch(input: ReviseBatchInput) {
  const maxTokens = estimateAdaptiveMaxTokens(input.segments, input.hotwords, input.memory, input.mode);
  try {
    return await executeReviseBatch(input, maxTokens);
  } catch (error) {
    return retryReviseBatchAfterJsonError(input, maxTokens, error);
  }
}

async function executeReviseBatch(
  input: ReviseBatchInput,
  maxTokens: number
) {
  const baseOptions: LlmGenerateOptions = {
    systemPrompt: appendPersonalMemoryToSystemPrompt(input.customPrompt?.trim() || buildSystemPrompt(input.mode), input.memory),
    userMessage: buildUserMessage(input.hotwords, input.segments, input.batchIndex, input.batchCount),
    jsonMode: true,
    temperature: 0.1,
    maxTokens,
    thinkingEnabled: getThinkingEnabled(input.llm),
    log: input.logger,
  };
  let response = await generateWithStream(input.provider, input.llm.creds, {
    ...baseOptions,
    jsonSchema: revisionJsonSchema(input.mode),
  }, input.onPartialContent);
  let parsedItems: Array<{ segmentId: string; revisedText: string; note?: string | null; kind?: "revision" | "question" }>;
  try {
    parsedItems = parseRevisionResponse(response.content, input.mode, input.logger);
  } catch (error) {
    if (!isLlmJsonRecoveryError(error)) {
      throw error;
    }
    input.onPartialContent?.("");
    response = await generateWithStream(input.provider, input.llm.creds, baseOptions, input.onPartialContent);
    parsedItems = parseRevisionResponse(response.content, input.mode, input.logger);
  }

  let diff: RevisionDiffItem[];
  if (input.mode === "doubts") {
    const segmentsById = new Map(input.segments.map((segment) => [segment.id, segment]));
    diff = [];
    for (const item of parsedItems) {
      const segment = segmentsById.get(item.segmentId);
      if (!segment) {
        continue;
      }
      diff.push({
        segmentId: segment.id,
        originalText: segment.text,
        revisedText: item.revisedText || segment.text,
        accepted: null,
        kind: "question",
        note: item.note ?? "AI 标记此处需要人工确认",
      });
    }
  } else {
    const revisedBySegmentId = new Map(parsedItems.map((item) => [item.segmentId, item.revisedText]));
    diff = input.segments.map((segment) => ({
      segmentId: segment.id,
      originalText: segment.text,
      revisedText: revisedBySegmentId.get(segment.id) ?? segment.text,
      accepted: null,
      kind: "revision" as const,
      note: null,
    }));
  }

  return {
    diff,
    tokensUsed: response.tokensUsed,
    promptTokens: response.promptTokens,
    completionTokens: response.completionTokens,
  };
}

async function retryReviseBatchAfterJsonError(
  input: ReviseBatchInput,
  maxTokens: number,
  error: unknown
) {
  if (!isLlmJsonRecoveryError(error)) {
    throw error;
  }

  const increasedMaxTokens = increaseMaxTokens(maxTokens);
  input.logger?.warn(
    {
      batchIndex: input.batchIndex,
      segmentCount: input.segments.length,
      maxTokens,
      retryMaxTokens: increasedMaxTokens,
      message: normalizeLlmError(error),
    },
    "LLM JSON 格式异常，增大 max_tokens 后重试"
  );

  try {
    return await executeReviseBatch(input, increasedMaxTokens);
  } catch (retryError) {
    if (!isLlmJsonRecoveryError(retryError) || input.segments.length <= 1) {
      throw retryError;
    }

    const [leftSegments, rightSegments] = splitSegmentsInHalf(input.segments);
    if (rightSegments.length === 0) {
      throw retryError;
    }

    input.logger?.warn(
      {
        batchIndex: input.batchIndex,
        segmentCount: input.segments.length,
        leftSegmentCount: leftSegments.length,
        rightSegmentCount: rightSegments.length,
        message: normalizeLlmError(retryError),
      },
      "LLM JSON 格式异常，切分小批后重试"
    );

    const left = await executeReviseBatch(
      { ...input, segments: leftSegments },
      estimateAdaptiveMaxTokens(leftSegments, input.hotwords, input.memory, input.mode)
    );
    const right = await executeReviseBatch(
      { ...input, segments: rightSegments },
      estimateAdaptiveMaxTokens(rightSegments, input.hotwords, input.memory, input.mode)
    );

    return {
      diff: [...left.diff, ...right.diff],
      tokensUsed: sumTokenUsage(left.tokensUsed, right.tokensUsed),
      promptTokens: sumTokenUsage(left.promptTokens, right.promptTokens),
      completionTokens: sumTokenUsage(left.completionTokens, right.completionTokens),
    };
  }
}

async function summarizeBatch(input: SummaryBatchInput) {
  const maxTokens = estimateAdaptiveMaxTokens(input.segments, input.hotwords, input.memory, "summary");
  try {
    return await executeSummarizeBatch(input, maxTokens);
  } catch (error) {
    return retrySummarizeBatchAfterJsonError(input, maxTokens, error);
  }
}

async function executeSummarizeBatch(
  input: SummaryBatchInput,
  maxTokens: number
) {
  const baseOptions: LlmGenerateOptions = {
    systemPrompt: appendPersonalMemoryToSystemPrompt(buildSystemPrompt("summary"), input.memory),
    userMessage: buildUserMessage(input.hotwords, input.segments, input.batchIndex, input.batchCount),
    jsonMode: true,
    temperature: 0.1,
    maxTokens,
    thinkingEnabled: getThinkingEnabled(input.llm),
    log: input.logger,
  };
  let response = await generateWithStream(input.provider, input.llm.creds, {
    ...baseOptions,
    jsonSchema: summaryJsonSchema,
  }, input.onPartialContent);
  let summary: SummaryResult;
  try {
    summary = parseSummaryResponse(response.content, input.logger);
  } catch (error) {
    if (!isLlmJsonRecoveryError(error)) {
      throw error;
    }
    input.onPartialContent?.("");
    response = await generateWithStream(input.provider, input.llm.creds, baseOptions, input.onPartialContent);
    summary = parseSummaryResponse(response.content, input.logger);
  }

  return {
    summary,
    tokensUsed: response.tokensUsed,
    promptTokens: response.promptTokens,
    completionTokens: response.completionTokens,
  };
}

async function retrySummarizeBatchAfterJsonError(
  input: SummaryBatchInput,
  maxTokens: number,
  error: unknown
) {
  if (!isLlmJsonRecoveryError(error)) {
    throw error;
  }

  const increasedMaxTokens = increaseMaxTokens(maxTokens);
  input.logger?.warn(
    {
      batchIndex: input.batchIndex,
      segmentCount: input.segments.length,
      maxTokens,
      retryMaxTokens: increasedMaxTokens,
      message: normalizeLlmError(error),
    },
    "LLM JSON 格式异常，增大 max_tokens 后重试"
  );

  try {
    return await executeSummarizeBatch(input, increasedMaxTokens);
  } catch (retryError) {
    if (!isLlmJsonRecoveryError(retryError) || input.segments.length <= 1) {
      throw retryError;
    }

    const [leftSegments, rightSegments] = splitSegmentsInHalf(input.segments);
    if (rightSegments.length === 0) {
      throw retryError;
    }

    input.logger?.warn(
      {
        batchIndex: input.batchIndex,
        segmentCount: input.segments.length,
        leftSegmentCount: leftSegments.length,
        rightSegmentCount: rightSegments.length,
        message: normalizeLlmError(retryError),
      },
      "LLM JSON 格式异常，切分小批后重试"
    );

    const left = await executeSummarizeBatch(
      { ...input, segments: leftSegments },
      estimateAdaptiveMaxTokens(leftSegments, input.hotwords, input.memory, "summary")
    );
    const right = await executeSummarizeBatch(
      { ...input, segments: rightSegments },
      estimateAdaptiveMaxTokens(rightSegments, input.hotwords, input.memory, "summary")
    );

    return {
      summary: mergeSummaries([left.summary, right.summary]),
      tokensUsed: sumTokenUsage(left.tokensUsed, right.tokensUsed),
      promptTokens: sumTokenUsage(left.promptTokens, right.promptTokens),
      completionTokens: sumTokenUsage(left.completionTokens, right.completionTokens),
    };
  }
}

function requireJob(jobId: string) {
  const job = db.select().from(transcriptJobs).where(and(eq(transcriptJobs.id, jobId), isNull(transcriptJobs.deletedAt))).get();
  if (!job) {
    throw notFound("转写任务不存在");
  }
  return job;
}

function requireSucceededJob(jobId: string) {
  const job = requireJob(jobId);
  if (job.status !== "succeeded") {
    throw badRequest("只有已完成的转写任务可以进行 AI 整理");
  }
  return job;
}

function getStoredRevision(revisionId: string) {
  const revision = db.select().from(transcriptRevisions).where(eq(transcriptRevisions.id, revisionId)).get();
  if (!revision) {
    throw notFound("AI 整理任务不存在");
  }
  return revision;
}

function loadSegmentsForJob(jobId: string) {
  const rows = db
    .select()
    .from(transcriptSegments)
    .where(eq(transcriptSegments.transcriptJobId, jobId))
    .orderBy(asc(transcriptSegments.idx))
    .all();

  return rows.map(toRevisionSegment);
}

function loadSingleSegment(segmentId: string) {
  const segment = db.select().from(transcriptSegments).where(eq(transcriptSegments.id, segmentId)).get();
  if (!segment) {
    throw notFound("转写分段不存在");
  }
  return [toRevisionSegment(segment)];
}

function ensureRevisionBatchRows(revisionId: string, batches: RevisionSegment[][]) {
  const existing = listStoredRevisionBatches(revisionId);
  if (existing.length > 0) {
    return existing;
  }

  const timestamp = nowIso();
  for (let index = 0; index < batches.length; index += 1) {
    const batchSegments = batches[index] ?? [];
    const first = batchSegments[0];
    const last = batchSegments[batchSegments.length - 1] ?? first;
    if (!first || !last) {
      continue;
    }
    db.insert(transcriptRevisionBatches)
      .values({
        id: randomUUID(),
        revisionId,
        batchIndex: index + 1,
        segmentStartId: first.id,
        segmentEndId: last.id,
        status: "pending",
        resultDiffJson: null,
        partialContent: null,
        tokensUsed: null,
        promptTokens: null,
        completionTokens: null,
        startedAt: null,
        finishedAt: null,
        errorMessage: null,
        retryCount: 0,
        createdAt: timestamp,
      })
      .run();
  }
  return listStoredRevisionBatches(revisionId);
}

function listStoredRevisionBatches(revisionId: string) {
  return db
    .select()
    .from(transcriptRevisionBatches)
    .where(eq(transcriptRevisionBatches.revisionId, revisionId))
    .orderBy(asc(transcriptRevisionBatches.batchIndex))
    .all();
}

function markRevisionBatchRunning(batchId: string) {
  db.update(transcriptRevisionBatches)
    .set({
      status: "running",
      partialContent: null,
      errorMessage: null,
      startedAt: nowIso(),
      finishedAt: null,
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchSucceeded(
  batchId: string,
  result: RevisionDiffItem[] | SummaryResult,
  tokensUsed?: number,
  promptTokens?: number,
  completionTokens?: number
) {
  db.update(transcriptRevisionBatches)
    .set({
      status: "succeeded",
      resultDiffJson: JSON.stringify(result),
      partialContent: null,
      tokensUsed: tokensUsed ?? null,
      promptTokens: promptTokens ?? null,
      completionTokens: completionTokens ?? null,
      errorMessage: null,
      finishedAt: nowIso(),
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchFailed(batchId: string, errorMessage: string) {
  db.update(transcriptRevisionBatches)
    .set({
      status: "failed",
      errorMessage,
      finishedAt: nowIso(),
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchesCancelled(revisionId: string) {
  for (const batch of listStoredRevisionBatches(revisionId)) {
    if (batch.status === "pending" || batch.status === "running") {
      db.update(transcriptRevisionBatches)
        .set({ status: "cancelled", finishedAt: nowIso() })
        .where(eq(transcriptRevisionBatches.id, batch.id))
        .run();
    }
  }
}

function updateRevisionBatchPartial(batchId: string, content: string) {
  db.update(transcriptRevisionBatches)
    .set({ partialContent: truncateStreamContent(content) })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function parseStoredBatchSummary(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as SummaryResult;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return {
      overview: typeof parsed.overview === "string" ? parsed.overview : "",
      chapters: Array.isArray(parsed.chapters) ? parsed.chapters : [],
      keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
      terms: Array.isArray(parsed.terms) ? parsed.terms : [],
    } satisfies SummaryResult;
  } catch {
    return null;
  }
}

function toRevisionSegment(segment: typeof transcriptSegments.$inferSelect): RevisionSegment {
  return {
    id: segment.id,
    idx: segment.idx,
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.editedText ?? segment.originalText,
  };
}

const modeBatchInputBudgets: Record<RevisionMode, number> = {
  verbatim: 12_000,
  polished: 12_000,
  summary: 12_000,
  doubts: 12_000,
};

const modeBatchInputThresholds: Record<RevisionMode, number> = {
  verbatim: 15_000,
  polished: 15_000,
  summary: 15_000,
  doubts: 15_000,
};

const providerBatchInputBudgets: Record<LlmProviderKind, number> = {
  volcengine: 12_000,
  deepseek: 12_000,
  kimi: 12_000,
  openai: 12_000,
  custom: 12_000,
};

const providerBatchInputThresholds: Record<LlmProviderKind, number> = {
  volcengine: 15_000,
  deepseek: 15_000,
  kimi: 15_000,
  openai: 15_000,
  custom: 15_000,
};

export function getBatchLimits(providerKind: LlmProviderKind, model?: string, mode: RevisionMode = "polished") {
  const maxContext = getProviderMaxContextTokens(providerKind, model);
  const contextBudget = Math.max(1_000, Math.floor(maxContext * 0.45));
  const contextThreshold = Math.max(1_000, Math.floor(maxContext * 0.55));
  const budget = Math.min(contextBudget, providerBatchInputBudgets[providerKind], modeBatchInputBudgets[mode]);
  const threshold = Math.min(contextThreshold, providerBatchInputThresholds[providerKind], modeBatchInputThresholds[mode]);
  return {
    threshold: Math.max(budget, threshold),
    budget,
  };
}

type RevisionBatchLimits = ReturnType<typeof getBatchLimits>;

function makeBatches(segments: RevisionSegment[], hotwords: string[], memory: string, mode: RevisionMode, limits: RevisionBatchLimits) {
  const inputTokens = estimateInputTokens(segments, hotwords, memory, mode);
  if (inputTokens <= limits.threshold) {
    return [segments];
  }

  const batches: RevisionSegment[][] = [];
  let current: RevisionSegment[] = [];
  let currentTokens = estimateTokenCount(`${appendPersonalMemoryToSystemPrompt(buildSystemPrompt(mode), memory)}\n${buildHotwordText(hotwords)}`);
  for (const segment of segments) {
    const segmentTokens = estimateTokenCount(formatSegmentForPrompt(segment));
    if (current.length > 0 && currentTokens + segmentTokens > limits.budget) {
      batches.push(current);
      current = [];
      currentTokens = estimateTokenCount(`${appendPersonalMemoryToSystemPrompt(buildSystemPrompt(mode), memory)}\n${buildHotwordText(hotwords)}`);
    }
    current.push(segment);
    currentTokens += segmentTokens;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}

function estimateAdaptiveMaxTokens(segments: RevisionSegment[], hotwords: string[], memory: string, mode: RevisionMode) {
  const inputTokens = estimateInputTokens(segments, hotwords, memory, mode);
  return Math.min(Math.max(Math.ceil(inputTokens * 1.5), 1), maxMaxTokens);
}

function increaseMaxTokens(maxTokens: number) {
  return Math.min(Math.max(Math.ceil(maxTokens * 1.5), 1), maxMaxTokens);
}

function splitSegmentsInHalf(segments: RevisionSegment[]) {
  const midpoint = Math.max(1, Math.ceil(segments.length / 2));
  return [segments.slice(0, midpoint), segments.slice(midpoint)] as const;
}

function sumTokenUsage(...values: Array<number | undefined>) {
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return total > 0 ? total : undefined;
}

function estimateInputTokens(segments: RevisionSegment[], hotwords: string[], memory: string, mode: RevisionMode) {
  return estimateTokenCount(
    `${appendPersonalMemoryToSystemPrompt(buildSystemPrompt(mode), memory)}\n${buildUserMessage(hotwords, segments, 1, 1)}`
  );
}

function estimateOutputTokens(segments: RevisionSegment[], mode: RevisionMode) {
  const sourceTokens = estimateTokenCount(segments.map((segment) => segment.text).join("\n"));
  if (mode === "summary") {
    return Math.max(800, Math.ceil(sourceTokens * 0.35));
  }
  if (mode === "doubts") {
    return Math.max(200, Math.ceil(sourceTokens * 0.2));
  }
  if (mode === "polished") {
    return Math.max(1, Math.ceil(sourceTokens * 0.9));
  }
  return Math.max(1, sourceTokens);
}

export function estimateTokenCount(text: string) {
  let total = 0;
  let asciiRun = 0;
  for (const char of Array.from(text)) {
    if (/[\p{Script=Han}]/u.test(char)) {
      if (asciiRun > 0) {
        total += Math.ceil(asciiRun / 3);
        asciiRun = 0;
      }
      total += 1.5;
    } else if (/[A-Za-z0-9]/.test(char)) {
      asciiRun += 1;
    } else {
      if (asciiRun > 0) {
        total += Math.ceil(asciiRun / 3);
        asciiRun = 0;
      }
      total += /\s/.test(char) ? 0.1 : 0.5;
    }
  }

  if (asciiRun > 0) {
    total += Math.ceil(asciiRun / 3);
  }

  return Math.max(1, Math.ceil(total));
}

export function estimateCost(model: string, inputTokens: number, outputTokens: number) {
  const tier = selectPriceTier(inputTokens);
  return roundMoney((inputTokens / 1_000_000) * tier.input + (outputTokens / 1_000_000) * tier.output);
}

function selectPriceTier(inputTokens: number) {
  if (inputTokens <= 32_000) {
    return { input: 0.8, output: 8 };
  }
  if (inputTokens <= 128_000) {
    return { input: 1.2, output: 16 };
  }
  return { input: 2.4, output: 24 };
}

function roundMoney(value: number) {
  return Math.round(value * 10000) / 10000;
}

const revisionPromptTemplates = {
  transcribe_verbatim: [
    "模式定义：逐句整理。",
    "核心规则：说什么打什么，但默认减略。",
    "- 语气词（嗯、呢、呃、啊、唉、哈、哦、嗨）默认不出现或合并。",
    "- 口语虚词（这个、那个、然后、那么、这么）默认减略。",
    "- 一句话说两次，只保留一次。",
    "- 重复词语说两次，只保留一次。",
    "- 保留原话顺序，不调换语序。",
    "- 不补充原文没有的信息，不改写成总结。",
  ].join("\n"),
  polish_fluent: [
    "模式定义：通顺流畅整理。",
    "核心规则：把原话整理成可读的连贯版本。",
    "- 去除口语和重复词。",
    "- 顺语序，只做轻度调整。",
    "- 口误后重说的，保留正确版本，删除错误版本。",
    "- 半句话要么补充完整、要么删除。",
    "- 语序乱的，稍微顺一下。",
    "- 绝不改变原话的意思。",
    "- 绝不总结、不概括、不改变逻辑。",
    "- 输出仍是原话级别的连贯版本，不是摘要。",
  ].join("\n"),
  summary_outline: [
    "模式定义：总结归纳。",
    "核心规则：输出结构化笔记，不是逐字稿。",
    "- 讨论会场景：按讨论环节分板块整理。",
    "- 单人讲座场景：提纲挈领，整理出大标题 / 小标题。",
    "- 标题用 ## / ###，重点用 - 列表。",
    "- 保留关键观点、数据、名词。",
    "- 舍弃细节描述，不逐句复述。",
    "- startMs/endMs 必须来自输入 segments 的真实时间戳。",
  ].join("\n"),
  mark_doubts: [
    "你是专业的录音转写校对助手。只标出疑点不直接修改：",
    "- 标出可能听错的专业词、人名、地名、缩写",
    "- 标出表达奇怪但不确定怎么改的句子",
    "输出：保持原 segments 边界，对每段返回 doubts 数组 [{ start, end, originalText, suggestion?, reason }]。",
    "start/end 是该段内字符位置。suggestion 可空。reason 简短说明。",
  ].join("\n"),
} as const;

const revisionOutputContract = [
  "输出格式：",
  "- 输出严格的 JSON 数组，每段对应原文一段。",
  "- 每个元素必须是 {\"segmentId\":\"原 segmentId\",\"revisedText\":\"整理后的文字\"}。",
  "- 不要输出 markdown 代码块，不要输出解释文字。",
].join("\n");

const absoluteForbiddenBlock = [
  "【绝对禁止】",
  "- 不要编造原文没有的内容",
  "- 不要总结（除非用户明确选了总结归纳模式）",
  "- 不要改变事实和数字",
  "- 输出严格的 JSON 数组，每段对应原文一段",
].join("\n");

function buildSystemPrompt(mode: RevisionMode) {
  const base = [
    "你是专业的录音转写整理助手。",
    "用户会提供一份 ASR 转写稿和一份业务专业词列表。",
    "请优先参考专业词，尤其是人名、公司名、产品名、地名、型号、口头习惯。",
  ].join("\n");

  if (mode === "verbatim") {
    return [
      base,
      revisionPromptTemplates.transcribe_verbatim,
      revisionOutputContract,
      absoluteForbiddenBlock,
    ].join("\n");
  }

  if (mode === "polished") {
    return [
      base,
      revisionPromptTemplates.polish_fluent,
      revisionOutputContract,
      absoluteForbiddenBlock,
    ].join("\n");
  }

  if (mode === "doubts") {
    return [
      base,
      "模式：疑点标注。",
      revisionPromptTemplates.mark_doubts,
      "不要直接修改原稿。没有疑点时输出空数组。",
      "输出格式：输出严格的 JSON 数组，每个元素必须是 {\"segmentId\":\"原 segmentId\",\"revisedText\":\"原文或建议文本\",\"note\":\"为什么需要人工确认\"}。",
      absoluteForbiddenBlock,
    ].join("\n");
  }

  return [
    base,
    revisionPromptTemplates.summary_outline,
    "调用此模式时输入包含每段的 segmentId、startMs、endMs、text。",
    "只输出 JSON：{\"overview\":\"2-3句话全文概要\",\"chapters\":[{\"title\":\"## 标题\",\"startMs\":0,\"endMs\":0,\"points\":[\"- 要点\"]}],\"keyPoints\":[\"...\"],\"actionItems\":[\"...\"],\"terms\":[{\"term\":\"...\",\"explanation\":\"...\"}]}。",
    "不要输出 markdown 代码块，不要输出解释文字。",
    "【绝对禁止】",
    "- 不要编造原文没有的内容",
    "- 不要改变事实和数字",
    "- 不要输出逐字稿",
  ].join("\n");
}

function buildUserMessage(hotwords: string[], segments: RevisionSegment[], batchIndex: number, batchCount: number) {
  return [
    `批次：${batchIndex}/${batchCount}`,
    "专业词列表：",
    buildHotwordText(hotwords) || "（无）",
    "",
    "待处理内容：",
    segments.map(formatSegmentForPrompt).join("\n"),
  ].join("\n");
}

function buildHotwordText(hotwords: string[]) {
  return hotwords.join("、");
}

function formatSegmentForPrompt(segment: RevisionSegment) {
  return `[${segment.id}] ${formatHhMmSs(segment.startMs)} ${segment.startMs}-${segment.endMs}ms ${segment.text}`;
}

function formatHhMmSs(valueMs: number) {
  const totalSeconds = Math.max(0, Math.floor(valueMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
}

function revisionJsonSchema(mode: Exclude<RevisionMode, "summary">) {
  const properties: Record<string, unknown> = {
    segmentId: { type: "string" },
    revisedText: { type: "string" },
  };
  const required = ["segmentId", "revisedText"];
  if (mode === "doubts") {
    properties.note = { type: "string" };
    required.push("note");
  }

  return {
    name: "transcript_revision",
    schema: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties,
        required,
      },
    },
  };
}

const summaryJsonSchema = {
  name: "transcript_summary",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      overview: { type: "string" },
      chapters: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            title: { type: "string" },
            startMs: { type: "integer" },
            endMs: { type: "integer" },
            points: { type: "array", items: { type: "string" } },
          },
          required: ["title", "startMs", "endMs", "points"],
        },
      },
      keyPoints: { type: "array", items: { type: "string" } },
      actionItems: { type: "array", items: { type: "string" } },
      terms: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            term: { type: "string" },
            explanation: { type: "string" },
          },
          required: ["term", "explanation"],
        },
      },
    },
    required: ["overview", "chapters", "keyPoints", "actionItems", "terms"],
  },
};

function parseRevisionResponse(content: string, mode: Exclude<RevisionMode, "summary">, logger?: RevisionRetryLogger) {
  const parsed = parseJsonValue(content, logger);
  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).items)
      ? ((parsed as Record<string, unknown>).items as unknown[])
      : [];
  return items
    .map((item) => {
      if (!item || typeof item !== "object") {
        return null;
      }
      const record = item as Record<string, unknown>;
      const segmentId = record.segmentId;
      const revisedText = record.revisedText;
      const note = record.note;
      if (typeof segmentId !== "string" || typeof revisedText !== "string") {
        return null;
      }
      return {
        segmentId,
        revisedText,
        kind: mode === "doubts" ? ("question" as const) : ("revision" as const),
        note: typeof note === "string" ? note : null,
      };
    })
    .filter(
      (item): item is { segmentId: string; revisedText: string; kind: "revision" | "question"; note: string | null } =>
        Boolean(item)
    );
}

function parseSummaryResponse(content: string, logger?: RevisionRetryLogger): SummaryResult {
  const parsed = parseJsonObject(content, logger);
  return normalizeSummaryResult(parsed);
}

function normalizeSummaryResult(parsed: Record<string, unknown>): SummaryResult {
  const overview =
    typeof parsed.overview === "string"
      ? parsed.overview
      : typeof parsed.summary === "string"
        ? parsed.summary
        : "";
  const keyPoints = Array.isArray(parsed.keyPoints)
    ? parsed.keyPoints.filter((item): item is string => typeof item === "string")
    : [];

  return {
    overview,
    chapters: Array.isArray(parsed.chapters)
      ? parsed.chapters
          .map((chapter) => {
            if (!chapter || typeof chapter !== "object") {
              return null;
            }
            const record = chapter as Record<string, unknown>;
            const points = Array.isArray(record.points)
              ? record.points.filter((item): item is string => typeof item === "string")
              : Array.isArray(record.keyPoints)
                ? record.keyPoints.filter((item): item is string => typeof item === "string")
                : [];
            return {
              title: typeof record.title === "string" ? record.title : "?????",
              startMs: typeof record.startMs === "number" ? Math.max(0, Math.floor(record.startMs)) : 0,
              endMs: typeof record.endMs === "number" ? Math.max(0, Math.floor(record.endMs)) : 0,
              points,
            };
          })
          .filter((chapter): chapter is SummaryResult["chapters"][number] => Boolean(chapter))
      : [],
    keyPoints,
    actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.filter((item): item is string => typeof item === "string") : [],
    terms: Array.isArray(parsed.terms)
      ? parsed.terms
          .map((term) => {
            if (!term || typeof term !== "object") {
              return null;
            }
            const record = term as Record<string, unknown>;
            if (typeof record.term !== "string") {
              return null;
            }
            return {
              term: record.term,
              explanation: typeof record.explanation === "string" ? record.explanation : "",
            };
          })
          .filter((term): term is SummaryResult["terms"][number] => Boolean(term))
      : [],
  };
}

function mergeSummaries(summaries: SummaryResult[]): SummaryResult {
  if (summaries.length === 0) {
    return { overview: "", chapters: [], keyPoints: [], actionItems: [], terms: [] };
  }
  if (summaries.length === 1) {
    return summaries[0]!;
  }

  const termMap = new Map<string, string>();
  const actionItems = new Set<string>();
  const keyPoints = new Set<string>();
  for (const summary of summaries) {
    for (const point of summary.keyPoints) {
      keyPoints.add(point);
    }
    for (const term of summary.terms) {
      if (!termMap.has(term.term)) {
        termMap.set(term.term, term.explanation);
      }
    }
    for (const item of summary.actionItems) {
      actionItems.add(item);
    }
  }

  return {
    overview: summaries.map((summary, index) => "? " + (index + 1) + " ???" + summary.overview).join("\n"),
    chapters: summaries.flatMap((summary) => summary.chapters).sort((a, b) => a.startMs - b.startMs),
    keyPoints: Array.from(keyPoints),
    actionItems: Array.from(actionItems),
    terms: Array.from(termMap.entries()).map(([term, explanation]) => ({ term, explanation })),
  };
}

function parseJsonValue(content: string, logger?: RevisionRetryLogger) {
  try {
    const recovered = recoverJsonFromLlmResponseWithMeta(content);
    if (recovered.strategy === "direct") {
      logger?.info?.(
        {
          strategy: recovered.strategy,
          responseLength: content.length,
        },
        "LLM JSON 响应直接解析成功"
      );
    } else {
      logger?.warn(
        {
          strategy: recovered.strategy,
          responseLength: content.length,
          truncatedResponse: content.slice(0, 500),
        },
        "LLM JSON 响应已自动修复"
      );
    }
    return recovered.value;
  } catch (error) {
    if (isLlmJsonRecoveryError(error)) {
      logger?.error?.(
        {
          responseLength: content.length,
          truncatedResponse: content.slice(0, 500),
          message: normalizeLlmError(error),
        },
        "LLM JSON 响应无法自动修复"
      );
    }
    throw error;
  }
}

function parseJsonObject(content: string, logger?: RevisionRetryLogger) {
  const parsed = parseJsonValue(content, logger);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new LlmJsonRecoveryError(content, "解析结果不是 JSON object");
  }
  return parsed as Record<string, unknown>;
}

function parseDiff(value: string | null): RevisionDiffItem[] {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as RevisionDiffItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseHallucinationSegments(
  value: string | null
): Array<{ segmentId?: string; start: number; end: number; severity: "low" | "medium" | "high" }> {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as Array<{ segmentId?: string; start?: number; end?: number; severity?: string }>;
    return Array.isArray(parsed)
      ? parsed
          .map((item) => {
            const severity: "low" | "medium" | "high" =
              item.severity === "low" || item.severity === "medium" || item.severity === "high" ? item.severity : "medium";
            return {
              segmentId: typeof item.segmentId === "string" ? item.segmentId : undefined,
              start: Number.isFinite(item.start) ? Math.max(0, Math.floor(item.start ?? 0)) : 0,
              end: Number.isFinite(item.end) ? Math.max(0, Math.floor(item.end ?? 0)) : 0,
              severity,
            };
          })
          .filter((item) => item.end >= item.start)
      : [];
  } catch {
    return [];
  }
}

function parseResultJson(value: string | null): SummaryResult | Record<string, unknown> | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && (Array.isArray(parsed.chapters) || "overview" in parsed || "summary" in parsed)) {
      return normalizeSummaryResult(parsed);
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseProgressDetail(value: string | null): Record<string, unknown> | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function normalizeMode(mode: string | null): RevisionMode {
  if (mode === "verbatim" || mode === "polished" || mode === "summary" || mode === "doubts") {
    return mode;
  }
  if (mode === "sentence" || mode === "transcribe_verbatim") {
    return "verbatim";
  }
  if (mode === "fluent" || mode === "smooth" || mode === "通顺" || mode === "polish_fluent") {
    return "polished";
  }
  if (mode === "suspicious" || mode === "mark_doubts") {
    return "doubts";
  }
  if (mode === "summary_outline") {
    return "summary";
  }
  return "polished";
}

function inferModeFromTemplateName(name: string, fallback: string | null | undefined): RevisionMode {
  if (name.includes("逐句")) {
    return "verbatim";
  }
  if (name.includes("通顺") || name.includes("流畅")) {
    return "polished";
  }
  if (name.includes("总结") || name.includes("归纳") || name.includes("大纲")) {
    return "summary";
  }
  const mode = normalizeMode(fallback ?? "polished");
  return mode;
}

function serializeRevision(revision: typeof transcriptRevisions.$inferSelect) {
  return {
    id: revision.id,
    jobId: revision.jobId,
    scope: revision.scope,
    mode: normalizeMode(revision.mode),
    targetSegmentId: revision.targetSegmentId,
    status: revision.status,
    provider: revision.provider,
    model: revision.model,
    llmProfileId: revision.llmProfileId ?? null,
    llmProfileLabel: revision.llmProfileLabel ?? null,
    diff: parseDiff(revision.diff),
    contentJson: parseResultJson(revision.contentJson ?? revision.resultJson),
    resultJson: parseResultJson(revision.resultJson),
    hallucinationSegments: parseHallucinationSegments(revision.hallucinationSegmentsJson),
    progressPercent: revision.progressPercent ?? 0,
    progressStep: revision.progressStep ?? null,
    progressDetail: parseProgressDetail(revision.progressDetail),
    estimatedRemainingSeconds: revision.estimatedRemainingSeconds ?? null,
    partialFailureCount: revision.partialFailureCount ?? 0,
    batches: listStoredRevisionBatches(revision.id).map(serializeRevisionBatch),
    cancelledAt: revision.cancelledAt ?? null,
    tokensUsed: revision.tokensUsed,
    estimatedCost: revision.estimatedCost,
    finalCost: revision.finalCost,
    errorMessage: revision.errorMessage,
    createdAt: revision.createdAt,
    finishedAt: revision.finishedAt,
  };
}

function serializeRevisionBatch(batch: typeof transcriptRevisionBatches.$inferSelect) {
  return {
    id: batch.id,
    revisionId: batch.revisionId,
    batchIndex: batch.batchIndex,
    segmentStartId: batch.segmentStartId,
    segmentEndId: batch.segmentEndId,
    status: batch.status,
    resultDiff: parseDiff(batch.resultDiffJson),
    partialContent: batch.partialContent ?? null,
    tokensUsed: batch.tokensUsed ?? null,
    promptTokens: batch.promptTokens ?? null,
    completionTokens: batch.completionTokens ?? null,
    startedAt: batch.startedAt ?? null,
    finishedAt: batch.finishedAt ?? null,
    errorMessage: batch.errorMessage ?? null,
    retryCount: batch.retryCount,
    createdAt: batch.createdAt,
  };
}
