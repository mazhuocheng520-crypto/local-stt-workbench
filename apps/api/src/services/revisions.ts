import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaFiles, transcriptJobs, transcriptRevisionBatches, transcriptRevisions, transcriptSegments } from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import {
  appendPersonalMemoryToSystemPrompt,
  normalizeLlmError,
  classifyLlmError,
  LlmHttpError,
  LlmProviderError,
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
import { collectCommonDictionaryHotwords, collectHotwords } from "./transcription.js";
import { listProjectDictionaryAssociations } from "./dictionaries.js";
import { collectReferenceHotwordsByIds, listProjectReferenceAssociations } from "./reference-materials.js";

export const revisionModes = ["verbatim", "polished", "summary", "doubts"] as const;
export type RevisionMode = (typeof revisionModes)[number];

export type RevisionDiffItem = {
  segmentId: string;
  originalText: string;
  revisedText: string;
  term?: string | null;
  suggestedTerm?: string | null;
  accepted: boolean | null;
  kind?: "revision" | "question";
  note?: string | null;
};

export type RevisionArticleResult = {
  article: string;
  chapters: Array<{
    title: string;
    anchorSegmentId: string;
  }>;
};

type RevisionDiffPayload = RevisionDiffItem[] | RevisionArticleResult;
type RevisionOutputFormat = "segments" | "article";

type RevisionContext = {
  dictionaryIds?: string[];
  referenceIds?: string[];
};

type RevisionSegment = {
  id: string;
  idx: number;
  startMs: number;
  endMs: number;
  text: string;
};

type PostCheckItem = {
  segmentId: string;
  start: number;
  end: number;
  severity: "low" | "medium" | "high";
  text?: string;
  reason?: string;
  source?: "post_check" | "hallucination";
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

export type RevisionErrorCategory = "rate_limit" | "timeout" | "json_parse" | "context_length" | "network" | "unknown" | "model_refusal";

export type RevisionErrorClassification = {
  errorCode: string;
  errorCategory: RevisionErrorCategory;
  httpStatus: number | null;
  message: string;
  retryable: boolean;
};

// 单批小，单次请求快，容错好。
const maxMaxTokens = 32_000;

type RevisionRetryLogger = {
  info?: (details: Record<string, unknown>, message: string) => void;
  warn: (details: Record<string, unknown>, message: string) => void;
  error?: (details: Record<string, unknown>, message: string) => void;
};

export function estimateJobRevision(
  jobId: string,
  modeInput: string | undefined = "polished",
  profileId?: string | null,
  context?: RevisionContext
) {
  const mode = normalizeMode(modeInput);
  const job = requireSucceededJob(jobId);
  const segments = loadSegmentsForJob(job.id);
  const activeLlm = buildLlmCredentialsForProfile(profileId);
  const hotwords = collectRevisionHotwords(requireProjectIdForJob(job.id), context);
  const memory = readPersonalMemoryText();
  const outputFormat: RevisionOutputFormat = mode === "verbatim" || mode === "polished" ? "article" : "segments";
  const inputTokens = estimateInputTokens(segments, hotwords, memory, mode, activeLlm.kind, null, outputFormat);
  const outputTokens = estimateOutputTokens(segments, mode);
  const cost = estimateRevisionCostRange(activeLlm.kind, activeLlm.creds.model, inputTokens, outputTokens, mode);

  return {
    model: activeLlm.creds.model,
    provider: activeLlm.kind,
    llmProfileId: activeLlm.profileId,
    llmProfileLabel: activeLlm.profileLabel,
    mode,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    estimatedCost: cost.high,
    estimatedCostLow: cost.low,
    estimatedCostHigh: cost.high,
    estimatedCostCurrency: cost.currency,
    pricingSource: cost.source,
    pricingNote: cost.note,
    segmentCount: segments.length,
  };
}

export function createFullRevision(
  jobId: string | undefined,
  modeInput: string | undefined = "polished",
  templateId?: string,
  profileId?: string | null,
  logger?: RevisionRetryLogger,
  context?: RevisionContext
) {
  if (!jobId) {
    throw badRequest("缺少转写任务 ID");
  }
  const template = templateId ? getPromptTemplate(templateId) : null;
  const mode = template ? inferModeFromTemplateName(template.name, modeInput) : normalizeMode(modeInput);
  const job = requireSucceededJob(jobId);
  const estimate = estimateJobRevision(job.id, mode, profileId, context);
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
    void runRevision(revisionId, template?.content ?? null, logger, template?.id ?? null, context);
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
  const hotwords = collectRevisionHotwords(requireProjectIdForJob(job.id));
  const memory = readPersonalMemoryText();
  const estimate = {
    inputTokens: estimateInputTokens([revisionSegment], hotwords, memory, mode, activeLlm.kind, null, "segments"),
    outputTokens: estimateOutputTokens([revisionSegment], mode),
  };
  const cost = estimateRevisionCostRange(activeLlm.kind, activeLlm.creds.model, estimate.inputTokens, estimate.outputTokens, mode);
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
      estimatedCost: cost.high,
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
  db.transaction((tx) => {
    for (const batch of failedBatches) {
      tx.update(transcriptRevisionBatches)
        .set({
          status: "pending",
          partialContent: null,
          errorMessage: null,
          errorCode: null,
          errorCategory: null,
          httpStatus: null,
          startedAt: null,
          finishedAt: null,
          retryCount: 0,
        })
        .where(eq(transcriptRevisionBatches.id, batch.id))
        .run();
    }
    tx.update(transcriptRevisions)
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
  });

  setImmediate(() => {
    void runRevision(revisionId, null, logger);
  });

  return getRevision(revisionId);
}

export function reconcileInterruptedRevisions(logger?: RevisionRetryLogger) {
  const interrupted = db
    .select()
    .from(transcriptRevisions)
    .where(inArray(transcriptRevisions.status, ["pending", "running"]))
    .all();

  if (interrupted.length === 0) {
    return { revisions: 0, batches: 0 };
  }

  const timestamp = nowIso();
  let interruptedBatchCount = 0;

  for (const revision of interrupted) {
    const storedBatches = listStoredRevisionBatches(revision.id);
    const unfinishedBatches = storedBatches.filter((batch) => batch.status === "pending" || batch.status === "running");
    const succeededBatchCount = storedBatches.filter((batch) => batch.status === "succeeded").length;
    const nextStatus = unfinishedBatches.length > 0 && succeededBatchCount > 0 ? "partial_failure" : "failed";
    const nextMessage =
      unfinishedBatches.length > 0
        ? `上次运行中断，${unfinishedBatches.length} 批未完成，可点击“重试失败批次”继续`
        : "上次运行中断，任务未完成，请重新生成";
    interruptedBatchCount += unfinishedBatches.length;

    db.transaction((tx) => {
      for (const batch of unfinishedBatches) {
        tx.update(transcriptRevisionBatches)
          .set({
            status: "failed",
            partialContent: batch.partialContent,
            errorMessage: "上次运行中断，批次未完成",
            errorCode: "revision_interrupted",
            errorCategory: "unknown",
            httpStatus: null,
            finishedAt: timestamp,
          })
          .where(eq(transcriptRevisionBatches.id, batch.id))
          .run();
      }

      tx.update(transcriptRevisions)
        .set({
          status: nextStatus,
          progressPercent: 100,
          progressStep: "上次运行中断",
          progressDetail: JSON.stringify({
            currentStep: "上次运行中断",
            interruptedBatches: unfinishedBatches.length,
            succeededBatches: succeededBatchCount,
            totalBatches: storedBatches.length,
            recoveredAt: timestamp,
          }),
          estimatedRemainingSeconds: 0,
          partialFailureCount: unfinishedBatches.length,
          errorMessage: nextMessage,
          finishedAt: timestamp,
        })
        .where(eq(transcriptRevisions.id, revision.id))
        .run();
    });
  }

  logger?.warn(
    { revisions: interrupted.length, batches: interruptedBatchCount },
    "已清理上次进程中断的 AI 整理任务"
  );
  return { revisions: interrupted.length, batches: interruptedBatchCount };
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

  db.transaction((tx) => {
    for (const item of acceptedItems) {
      tx.update(transcriptSegments)
        .set({
          editedText: item.revisedText,
          edited: true,
          updatedAt: timestamp,
        })
        .where(eq(transcriptSegments.id, item.segmentId))
        .run();
    }
  });

  return { applied: acceptedItems.length };
}

async function runRevision(
  revisionId: string,
  customPrompt: string | null = null,
  logger?: RevisionRetryLogger,
  templateId: string | null = null,
  context?: RevisionContext
) {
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
      await runSummaryRevision(revisionId, revision.jobId, customPrompt, logger, templateId, context);
    } else {
      await runTextRevision(revisionId, revision.jobId, revision.scope, revision.targetSegmentId, mode, customPrompt, logger, templateId, context);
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
  logger?: RevisionRetryLogger,
  templateId: string | null = null,
  context?: RevisionContext
) {
  const revision = getStoredRevision(revisionId);
  const activeLlm = buildLlmCredentialsForProfile(revision.llmProfileId);
  const provider = resolveLlmProvider(activeLlm.kind);
  const hotwords = collectRevisionHotwords(requireProjectIdForJob(jobId), context);
  const memory = readPersonalMemoryText();
  const sourceSegments = scope === "segment" && targetSegmentId ? loadSingleSegment(targetSegmentId) : loadSegmentsForJob(jobId);
  const outputFormat: RevisionOutputFormat = scope === "full" && mode !== "doubts" ? "article" : "segments";
  const batches = makeBatches(
    sourceSegments,
    hotwords,
    memory,
    mode,
    getBatchLimits(activeLlm.kind, activeLlm.creds.model, mode),
    activeLlm.kind,
    customPrompt,
    outputFormat,
    logger
  );
  const storedBatches = ensureRevisionBatchRows(revisionId, batches);
  const diffItems: RevisionDiffItem[] = [];
  const articleResults: RevisionArticleResult[] = [];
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
      collectRevisionDiffPayload(
        parseRevisionDiffPayload(storedBatch.resultDiffJson),
        batches[index] ?? sourceSegments,
        outputFormat,
        diffItems,
        articleResults
      );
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
      let retryCount = storedBatch.retryCount ?? 0;
      const recordBatchRetry = (classification: RevisionErrorClassification) => {
        retryCount += 1;
        markRevisionBatchRetry(storedBatch.id, retryCount, classification);
      };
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
        onRetry: recordBatchRetry,
        run: () =>
          reviseBatch({
            llm: activeLlm,
            provider,
            hotwords,
            memory,
            mode,
            customPrompt,
            outputFormat,
            revisionId,
            templateId,
            segments: batches[index] ?? [],
            batchIndex: index + 1,
            batchCount: batches.length,
            logger,
            onRetry: recordBatchRetry,
            onPartialContent: partialUpdater,
          }),
      });
      collectRevisionDiffPayload(result.diff, batches[index] ?? sourceSegments, outputFormat, diffItems, articleResults);
      totalTokens += result.tokensUsed ?? 0;
      promptTokens += result.promptTokens ?? 0;
      completionTokens += result.completionTokens ?? 0;
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      markRevisionBatchSucceeded(storedBatch.id, result.diff, result.tokensUsed, result.promptTokens, result.completionTokens);
    } catch (error) {
      markRevisionBatchFailed(storedBatch.id, classifyRevisionError(error));
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      logger?.warn({ revisionId, batchIndex: index + 1, ...classifyRevisionError(error) }, "AI 整理批次失败，保留其他批次结果");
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
      ? estimateCost(activeLlm.creds.model, promptTokens, completionTokens, activeLlm.kind)
      : estimateCost(
          activeLlm.creds.model,
          estimateInputTokens(sourceSegments, hotwords, memory, mode, activeLlm.kind, customPrompt, outputFormat),
          estimateOutputTokens(sourceSegments, mode),
          activeLlm.kind
        );
  const finalDiff: RevisionDiffPayload =
    outputFormat === "article" ? mergeArticleRevisionResults(articleResults, sourceSegments) : diffItems;

  db.update(transcriptRevisions)
    .set({
      status: failedBatchCount > 0 ? "partial_failure" : "succeeded",
      diff: JSON.stringify(finalDiff),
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
      void runHallucinationCheck(revisionId, context);
    });
  }
}

async function runSummaryRevision(
  revisionId: string,
  jobId: string,
  customPrompt: string | null = null,
  logger?: RevisionRetryLogger,
  templateId: string | null = null,
  context?: RevisionContext
) {
  const revision = getStoredRevision(revisionId);
  const job = requireJob(jobId);
  const activeLlm = buildLlmCredentialsForProfile(revision.llmProfileId);
  const provider = resolveLlmProvider(activeLlm.kind);
  const hotwords = collectRevisionHotwords(requireProjectIdForJob(jobId), context);
  const memory = readPersonalMemoryText();
  const sourceSegments = loadSegmentsForJob(jobId);
  const batches = makeBatches(
    sourceSegments,
    hotwords,
    memory,
    "summary",
    getBatchLimits(activeLlm.kind, activeLlm.creds.model, "summary"),
    activeLlm.kind,
    customPrompt,
    "segments",
    logger
  );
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
      let retryCount = storedBatch.retryCount ?? 0;
      const recordBatchRetry = (classification: RevisionErrorClassification) => {
        retryCount += 1;
        markRevisionBatchRetry(storedBatch.id, retryCount, classification);
      };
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
        onRetry: recordBatchRetry,
        run: () =>
          summarizeBatch({
            llm: activeLlm,
            provider,
            hotwords,
            memory,
            customPrompt,
            segments: batches[index] ?? [],
            batchIndex: index + 1,
            batchCount: batches.length,
            revisionId,
            templateId,
            logger,
            onRetry: recordBatchRetry,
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
      markRevisionBatchFailed(storedBatch.id, classifyRevisionError(error));
      batchDurationsSec.push(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      logger?.warn({ revisionId, batchIndex: index + 1, ...classifyRevisionError(error) }, "总结归纳批次失败，保留其他批次结果");
    }
  }

  ensureRevisionNotCancelled(revisionId);
  const finalBatchRows = listStoredRevisionBatches(revisionId);
  const failedBatchCount = finalBatchRows.filter((batch) => batch.status === "failed").length;
  updateRevisionProgress(revisionId, 85, "解析 JSON", buildProgressDetail(batches.length, batches.length, null, batchDurationsSec), 20);
  const summary = mergeSummaries(summaries);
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
      ? estimateCost(activeLlm.creds.model, promptTokens, completionTokens, activeLlm.kind)
      : estimateCost(
          activeLlm.creds.model,
          estimateInputTokens(sourceSegments, hotwords, memory, "summary", activeLlm.kind, customPrompt, "segments"),
          estimateOutputTokens(sourceSegments, "summary"),
          activeLlm.kind
        );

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

  if (failedBatchCount === 0) {
    setImmediate(() => {
      void runHallucinationCheck(revisionId, context);
    });
  }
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
  onRetry?: (classification: RevisionErrorClassification) => void;
}) {
  const sleep = input.sleep ?? delay;
  const attemptsByCategory = new Map<RevisionErrorCategory, number>();
  for (let attemptIndex = 0; ; attemptIndex += 1) {
    try {
      return await input.run();
    } catch (error) {
      const classified = classifyRevisionError(error);
      const categoryAttempt = attemptsByCategory.get(classified.errorCategory) ?? 0;
      const delayMs = getRevisionRetryDelayMs(classified.errorCategory, categoryAttempt);
      if (delayMs === undefined || !classified.retryable) {
        throw error;
      }
      attemptsByCategory.set(classified.errorCategory, categoryAttempt + 1);

      const retryAttempt = attemptIndex + 1;
      input.onRetry?.(classified);
      input.logger?.warn(
        {
          batchIndex: input.batchIndex,
          retryAttempt,
          delayMs,
          errorCategory: classified.errorCategory,
          errorCode: classified.errorCode,
          httpStatus: classified.httpStatus,
          message: classified.message,
        },
        `第 ${input.batchIndex} 批第 ${retryAttempt} 次重试`
      );
      await sleep(delayMs);
    }
  }
}

export function isRetryableRevisionError(error: unknown) {
  return classifyRevisionError(error).retryable;
}

export function calculateRevisionBackoffMs(attemptIndex: number) {
  return Math.min(60_000, 5_000 * 2 ** Math.max(0, attemptIndex));
}

export function getRevisionRetryDelayMs(category: RevisionErrorCategory, attemptIndex: number) {
  if (category === "rate_limit") {
    return attemptIndex < 3 ? calculateRevisionBackoffMs(attemptIndex) : undefined;
  }
  if (category === "timeout") {
    return attemptIndex < 1 ? 0 : undefined;
  }
  if (category === "network") {
    return attemptIndex < 2 ? calculateRevisionBackoffMs(attemptIndex) : undefined;
  }
  if (category === "json_parse") {
    return attemptIndex < 1 ? 0 : undefined;
  }
  return undefined;
}

export function classifyRevisionError(error: unknown): RevisionErrorClassification {
  const httpStatus = readHttpStatus(error);
  const message = normalizeLlmError(error);
  const technicalDetail = readTechnicalDetail(error);
  const haystack = `${message}\n${technicalDetail}`.toLowerCase();

  if (isLlmJsonRecoveryError(error)) {
    return toRevisionError("json_parse", "revision_json_parse", httpStatus, message, true);
  }

  if (error instanceof RevisionBatchBudgetError) {
    return toRevisionError("context_length", "revision_batch_budget", httpStatus, message, false);
  }

  if (isContextLengthMessage(haystack)) {
    return toRevisionError("context_length", "revision_context_length", httpStatus, message, false);
  }

  if (isModelRefusalMessage(haystack)) {
    return toRevisionError("model_refusal", "revision_model_refusal", httpStatus, message, false);
  }

  const classified = classifyLlmError(error);
  if (classified.kind === "rate_limit") {
    return toRevisionError("rate_limit", "revision_rate_limit", httpStatus, message, true);
  }
  if (classified.kind === "timeout") {
    return toRevisionError("timeout", "revision_timeout", httpStatus, message, true);
  }
  if (classified.kind === "server" || isNetworkMessage(haystack)) {
    return toRevisionError("network", "revision_network", httpStatus, message, true);
  }

  const code = classified.kind === "auth" || classified.kind === "quota" ? `revision_${classified.kind}` : "revision_unknown";
  return toRevisionError("unknown", code, httpStatus, message, false);
}

function toRevisionError(
  errorCategory: RevisionErrorCategory,
  errorCode: string,
  httpStatus: number | null,
  message: string,
  retryable: boolean
): RevisionErrorClassification {
  return {
    errorCategory,
    errorCode,
    httpStatus,
    message,
    retryable,
  };
}

function readHttpStatus(error: unknown) {
  if (error instanceof LlmHttpError || error instanceof LlmProviderError) {
    return error.status ?? null;
  }
  if (error instanceof Error) {
    const match = error.message.match(/\b([45]\d{2})\b/);
    return match ? Number(match[1]) : null;
  }
  return null;
}

function readTechnicalDetail(error: unknown) {
  if (error instanceof LlmProviderError) {
    return error.technicalDetail;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function isContextLengthMessage(message: string) {
  return (
    message.includes("context length") ||
    message.includes("context_length") ||
    message.includes("maximum context") ||
    message.includes("prompt too long") ||
    message.includes("too many tokens") ||
    message.includes("input is too long") ||
    message.includes("maximum length") ||
    message.includes("超过上下文") ||
    message.includes("上下文长度") ||
    message.includes("令牌过长")
  );
}

function isModelRefusalMessage(message: string) {
  return (
    message.includes("refusal") ||
    message.includes("content policy") ||
    message.includes("safety") ||
    message.includes("unsafe") ||
    message.includes("无法协助") ||
    message.includes("不能协助") ||
    message.includes("拒绝")
  );
}

function isNetworkMessage(message: string) {
  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("econnreset") ||
    message.includes("etimedout") ||
    message.includes("enotfound") ||
    message.includes("socket hang up") ||
    message.includes("连接失败") ||
    message.includes("网络")
  );
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function logRevisionPromptSummary(
  logger: RevisionRetryLogger | undefined,
  input: {
    revisionId: string;
    mode: RevisionMode;
    providerKind: LlmProviderKind;
    templateId: string | null;
    systemPrompt: string;
    userMessage: string;
    outputFormat: RevisionOutputFormat;
    batchIndex: number;
    batchCount: number;
  }
) {
  logger?.info?.(
    {
      revisionId: input.revisionId,
      mode: input.mode,
      providerKind: input.providerKind,
      templateId: input.templateId,
      outputFormat: input.outputFormat,
      batchIndex: input.batchIndex,
      batchCount: input.batchCount,
      systemPromptLength: input.systemPrompt.length,
      systemPromptPreview: input.systemPrompt.slice(0, 100),
      userMessageLength: input.userMessage.length,
    },
    "AI 整理调用 LLM 前 prompt 摘要"
  );
}

async function runHallucinationCheck(revisionId: string, context?: RevisionContext) {
  const revision = getStoredRevision(revisionId);
  const mode = normalizeMode(revision.mode);
  if (revision.status !== "succeeded" || mode === "doubts") {
    return;
  }

  const checkItems = buildPostCheckItems(revision);
  if (checkItems.length === 0) {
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
        "只对比原文和整理稿，找出整理稿里原文没有的信息，或可能被误改的人名、地址、产品名、品牌名、缩写、数字单位。",
        "专业词列表是核对依据，不要把专业词自行改成相近普通词。",
        "不要评价润色是否自然，只标记新增事实、数字、人名、地点、结论等需要人工确认的内容。",
        "只返回 JSON。",
      ].join("\n"),
      userMessage: JSON.stringify({
        hotwords: collectRevisionHotwords(requireProjectIdForJob(revision.jobId), context),
        items: checkItems,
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
                  text: { type: "string" },
                  reason: { type: "string" },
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
    const normalizedItems: PostCheckItem[] = [];
    for (const item of items) {
      const normalized = normalizeHallucinationItem(item);
      if (normalized) {
        normalizedItems.push(normalized);
      }
    }
    saveHallucinationSegments(revisionId, normalizedItems);
  } catch {
    saveHallucinationSegments(revisionId, []);
  }
}

function buildPostCheckItems(revision: ReturnType<typeof getStoredRevision>) {
  const mode = normalizeMode(revision.mode);
  const sourceSegments = loadSegmentsForJob(revision.jobId);
  const firstSegmentId = sourceSegments[0]?.id ?? "";
  const sourceText = sourceSegments.map((segment) => `[${segment.id}] ${segment.text}`).join("\n");
  if (!firstSegmentId) {
    return [];
  }

  if (mode === "summary") {
    const result = parseResultJson(revision.contentJson ?? revision.resultJson);
    if (!result || !("overview" in result)) {
      return [];
    }
    const summary = result as SummaryResult;
    const revisedText = [
      summary.overview,
      ...summary.chapters.flatMap((chapter) => [chapter.title, ...chapter.points]),
      ...summary.keyPoints,
      ...summary.actionItems,
      ...summary.terms.map((term) => `${term.term}：${term.explanation}`),
    ].filter(Boolean).join("\n");
    return revisedText ? [{ segmentId: firstSegmentId, originalText: sourceText, revisedText }] : [];
  }

  const payload = parseRevisionDiffPayload(revision.diff);
  if (Array.isArray(payload)) {
    return payload
      .filter((item) => item.kind !== "question")
      .map((item) => ({
        segmentId: item.segmentId,
        originalText: item.originalText,
        revisedText: item.revisedText,
      }));
  }

  const anchorSegmentId = payload.chapters[0]?.anchorSegmentId ?? firstSegmentId;
  return payload.article.trim()
    ? [{ segmentId: anchorSegmentId, originalText: sourceText, revisedText: payload.article }]
    : [];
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
  const job = requireJob(revision.jobId);
  const result = await reviseBatch({
    llm: activeLlm,
    provider: resolveLlmProvider(activeLlm.kind),
    hotwords: collectRevisionHotwords(requireProjectIdForJob(revision.jobId)),
    memory: readPersonalMemoryText(),
    mode: mode === "doubts" ? "polished" : mode,
    customPrompt: "只重写这一段。不得加入原文没有的新事实；表达自然即可。",
    outputFormat: "segments",
    revisionId,
    templateId: null,
    segments: [segment],
    batchIndex: 1,
    batchCount: 1,
  });
  const regenerated = toRevisionDiffItems(result.diff)[0];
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
  items: Array<{
    segmentId?: string;
    start: number;
    end: number;
    severity?: "low" | "medium" | "high";
    text?: string;
    reason?: string;
    source?: "post_check" | "hallucination";
  }>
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
  const severity: "low" | "medium" | "high" =
    record.severity === "low" || record.severity === "medium" || record.severity === "high" ? record.severity : "medium";
  const source: "post_check" | "hallucination" = record.source === "hallucination" ? "hallucination" : "post_check";
  return {
    segmentId: record.segmentId,
    start,
    end,
    severity,
    text: typeof record.text === "string" ? record.text : undefined,
    reason: typeof record.reason === "string" ? record.reason : undefined,
    source,
  };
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
  outputFormat: RevisionOutputFormat;
  revisionId: string;
  templateId?: string | null;
  segments: RevisionSegment[];
  batchIndex: number;
  batchCount: number;
  logger?: RevisionRetryLogger;
  onRetry?: (classification: RevisionErrorClassification) => void;
  onPartialContent?: (content: string) => void;
};

type SummaryBatchInput = {
  llm: ResolvedLlmCredentials;
  provider: LLMProvider;
  hotwords: string[];
  memory: string;
  customPrompt?: string | null;
  segments: RevisionSegment[];
  batchIndex: number;
  batchCount: number;
  revisionId: string;
  templateId?: string | null;
  logger?: RevisionRetryLogger;
  onRetry?: (classification: RevisionErrorClassification) => void;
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
  const maxTokens = estimateAdaptiveMaxTokens(
    input.segments,
    input.hotwords,
    input.memory,
    input.mode,
    input.llm.kind,
    input.customPrompt ?? null,
    input.outputFormat
  );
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
  const systemPrompt = appendPersonalMemoryToSystemPrompt(
    buildSystemPrompt(input.mode, input.llm.kind, input.customPrompt, input.outputFormat),
    input.memory
  );
  const userMessage = buildUserMessage(input.hotwords, input.segments, input.batchIndex, input.batchCount);
  logRevisionPromptSummary(input.logger, {
    revisionId: input.revisionId,
    mode: input.mode,
    providerKind: input.llm.kind,
    templateId: input.templateId ?? null,
    systemPrompt,
    userMessage,
    outputFormat: input.outputFormat,
    batchIndex: input.batchIndex,
    batchCount: input.batchCount,
  });
  const baseOptions: LlmGenerateOptions = {
    systemPrompt,
    userMessage,
    jsonMode: true,
    temperature: 0.1,
    maxTokens,
    thinkingEnabled: getThinkingEnabled(input.llm),
    log: input.logger,
  };
  let response = await generateWithStream(input.provider, input.llm.creds, {
    ...baseOptions,
    jsonSchema: revisionJsonSchema(input.mode, input.outputFormat),
  }, input.onPartialContent);
  try {
    const diff = parseTextRevisionResponse(response.content, input);
    return {
      diff,
      tokensUsed: response.tokensUsed,
      promptTokens: response.promptTokens,
      completionTokens: response.completionTokens,
    };
  } catch (error) {
    if (!isLlmJsonRecoveryError(error)) {
      throw error;
    }
    input.onRetry?.(classifyRevisionError(error));
    input.onPartialContent?.("");
    response = await generateWithStream(
      input.provider,
      input.llm.creds,
      {
        ...baseOptions,
        userMessage: buildJsonRetryUserMessage(userMessage, error),
        jsonSchema: revisionJsonSchema(input.mode, input.outputFormat),
      },
      input.onPartialContent
    );
    const diff = parseTextRevisionResponse(response.content, input);
    return {
      diff,
      tokensUsed: response.tokensUsed,
      promptTokens: response.promptTokens,
      completionTokens: response.completionTokens,
    };
  }
}

function parseTextRevisionResponse(content: string, input: ReviseBatchInput): RevisionDiffPayload {
  if (input.outputFormat === "article" && input.mode !== "doubts") {
    return parseArticleRevisionResponse(content, input.segments, input.logger);
  }

  const parsedItems = parseRevisionResponse(content, input.mode, input.logger);
  if (input.mode === "doubts") {
    const segmentsById = new Map(input.segments.map((segment) => [segment.id, segment]));
    const diff: RevisionDiffItem[] = [];
    for (const item of parsedItems) {
      const segment = segmentsById.get(item.segmentId);
      if (!segment) {
        continue;
      }
      diff.push({
        segmentId: segment.id,
        originalText: segment.text,
        revisedText: item.revisedText || item.term || segment.text,
        term: item.term ?? null,
        suggestedTerm: item.suggestedTerm ?? null,
        accepted: null,
        kind: "question",
        note: item.note ?? "AI 标记此处需要人工确认",
      });
    }
    return diff;
  }

  const revisedBySegmentId = new Map(parsedItems.map((item) => [item.segmentId, item.revisedText]));
  return input.segments.map((segment) => ({
    segmentId: segment.id,
    originalText: segment.text,
    revisedText: revisedBySegmentId.get(segment.id) ?? segment.text,
    accepted: null,
    kind: "revision" as const,
    note: null,
  }));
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
  input.onRetry?.(classifyRevisionError(error));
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
      estimateAdaptiveMaxTokens(leftSegments, input.hotwords, input.memory, input.mode, input.llm.kind, input.customPrompt ?? null, input.outputFormat)
    );
    const right = await executeReviseBatch(
      { ...input, segments: rightSegments },
      estimateAdaptiveMaxTokens(rightSegments, input.hotwords, input.memory, input.mode, input.llm.kind, input.customPrompt ?? null, input.outputFormat)
    );

    const diff: RevisionDiffPayload =
      input.outputFormat === "article"
        ? mergeArticleRevisionResults(
            [
              toArticleRevisionResult(left.diff, leftSegments),
              toArticleRevisionResult(right.diff, rightSegments),
            ],
            input.segments
          )
        : [...toRevisionDiffItems(left.diff), ...toRevisionDiffItems(right.diff)];

    return {
      diff,
      tokensUsed: sumTokenUsage(left.tokensUsed, right.tokensUsed),
      promptTokens: sumTokenUsage(left.promptTokens, right.promptTokens),
      completionTokens: sumTokenUsage(left.completionTokens, right.completionTokens),
    };
  }
}

async function summarizeBatch(input: SummaryBatchInput) {
  const maxTokens = estimateAdaptiveMaxTokens(
    input.segments,
    input.hotwords,
    input.memory,
    "summary",
    input.llm.kind,
    input.customPrompt ?? null,
    "segments"
  );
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
  const systemPrompt = appendPersonalMemoryToSystemPrompt(
    buildSystemPrompt("summary", input.llm.kind, input.customPrompt, "segments"),
    input.memory
  );
  const userMessage = buildUserMessage(input.hotwords, input.segments, input.batchIndex, input.batchCount);
  logRevisionPromptSummary(input.logger, {
    revisionId: input.revisionId,
    mode: "summary",
    providerKind: input.llm.kind,
    templateId: input.templateId ?? null,
    systemPrompt,
    userMessage,
    outputFormat: "segments",
    batchIndex: input.batchIndex,
    batchCount: input.batchCount,
  });
  const baseOptions: LlmGenerateOptions = {
    systemPrompt,
    userMessage,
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
    input.onRetry?.(classifyRevisionError(error));
    input.onPartialContent?.("");
    response = await generateWithStream(
      input.provider,
      input.llm.creds,
      {
        ...baseOptions,
        userMessage: buildJsonRetryUserMessage(userMessage, error),
        jsonSchema: summaryJsonSchema,
      },
      input.onPartialContent
    );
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
  input.onRetry?.(classifyRevisionError(error));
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
      estimateAdaptiveMaxTokens(leftSegments, input.hotwords, input.memory, "summary", input.llm.kind, input.customPrompt ?? null, "segments")
    );
    const right = await executeSummarizeBatch(
      { ...input, segments: rightSegments },
      estimateAdaptiveMaxTokens(rightSegments, input.hotwords, input.memory, "summary", input.llm.kind, input.customPrompt ?? null, "segments")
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

function requireProjectIdForJob(jobId: string) {
  const job = requireJob(jobId);
  const media = db.select({ projectId: mediaFiles.projectId }).from(mediaFiles).where(eq(mediaFiles.id, job.mediaFileId)).get();
  if (!media?.projectId) {
    throw notFound("转写任务所属项目不存在");
  }
  return media.projectId;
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
  db.transaction((tx) => {
    for (let index = 0; index < batches.length; index += 1) {
      const batchSegments = batches[index] ?? [];
      const first = batchSegments[0];
      const last = batchSegments[batchSegments.length - 1] ?? first;
      if (!first || !last) {
        continue;
      }
      tx.insert(transcriptRevisionBatches)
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
          errorCode: null,
          errorCategory: null,
          httpStatus: null,
          retryCount: 0,
          createdAt: timestamp,
        })
        .run();
    }
  });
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
      errorCode: null,
      errorCategory: null,
      httpStatus: null,
      startedAt: nowIso(),
      finishedAt: null,
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchSucceeded(
  batchId: string,
  result: RevisionDiffPayload | SummaryResult,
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
      errorCode: null,
      errorCategory: null,
      httpStatus: null,
      finishedAt: nowIso(),
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchRetry(batchId: string, retryCount: number, classification: RevisionErrorClassification) {
  db.update(transcriptRevisionBatches)
    .set({
      retryCount,
      errorMessage: classification.message,
      errorCode: classification.errorCode,
      errorCategory: classification.errorCategory,
      httpStatus: classification.httpStatus,
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchFailed(batchId: string, classification: RevisionErrorClassification) {
  db.update(transcriptRevisionBatches)
    .set({
      status: "failed",
      errorMessage: classification.message,
      errorCode: classification.errorCode,
      errorCategory: classification.errorCategory,
      httpStatus: classification.httpStatus,
      finishedAt: nowIso(),
    })
    .where(eq(transcriptRevisionBatches.id, batchId))
    .run();
}

function markRevisionBatchesCancelled(revisionId: string) {
  const cancellableBatches = listStoredRevisionBatches(revisionId).filter(
    (batch) => batch.status === "pending" || batch.status === "running"
  );
  if (cancellableBatches.length === 0) {
    return;
  }
  const timestamp = nowIso();
  db.transaction((tx) => {
    for (const batch of cancellableBatches) {
      tx.update(transcriptRevisionBatches)
        .set({ status: "cancelled", finishedAt: timestamp })
        .where(eq(transcriptRevisionBatches.id, batch.id))
        .run();
    }
  });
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

// 注意：重写后的 system prompt（含示例和规则）已占用 5-10k token，
// budget 必须留够余量给实际 segments，不然每段一批切爆。
// mode 维度只设保守上限，真实 budget 主要看 provider context。
const modeBatchInputBudgets: Record<RevisionMode, number> = {
  verbatim: 30_000,
  polished: 30_000,
  summary: 30_000,
  doubts: 30_000,
};

const modeBatchInputThresholds: Record<RevisionMode, number> = {
  verbatim: 40_000,
  polished: 40_000,
  summary: 40_000,
  doubts: 40_000,
};

// 按 provider 实测响应能力 + context 真实大小放宽。
// 流式响应已落地，只要 LLM 在吐字就不算超时，可以放大单批。
const providerBatchInputBudgets: Record<LlmProviderKind, number> = {
  volcengine: 12_000,    // 豆包 32k context，单批 12k 是上限
  deepseek: 45_000,      // DeepSeek 128k + 响应最快国产模型
  kimi: 30_000,          // Kimi 128k 但实测吐字较慢
  openai: 45_000,        // GPT 系列 128k + 响应快
  "codex-oauth": 45_000, // Codex 后端速度同 GPT
  custom: 15_000,        // 自定义保守
};

const providerBatchInputThresholds: Record<LlmProviderKind, number> = {
  volcengine: 15_000,
  deepseek: 55_000,
  kimi: 38_000,
  openai: 55_000,
  "codex-oauth": 55_000,
  custom: 18_000,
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

function makeBatches(
  segments: RevisionSegment[],
  hotwords: string[],
  memory: string,
  mode: RevisionMode,
  limits: RevisionBatchLimits,
  providerKind: LlmProviderKind = "custom",
  customPrompt: string | null = null,
  outputFormat: RevisionOutputFormat = "segments",
  logger?: RevisionRetryLogger
) {
  const inputTokens = estimateInputTokens(segments, hotwords, memory, mode, providerKind, customPrompt, outputFormat);
  const basePromptText = `${appendPersonalMemoryToSystemPrompt(buildSystemPrompt(mode, providerKind, customPrompt, outputFormat), memory)}\n${buildHotwordText(hotwords)}`;
  const basePromptTokens = estimateTokenCount(basePromptText);
  if (limits.budget <= basePromptTokens + 2_000) {
    throw new RevisionBatchBudgetError(limits.budget, basePromptTokens);
  }

  if (inputTokens <= limits.threshold) {
    logger?.info?.(
      {
        batchIdx: 1,
        totalEstimated: inputTokens,
        inputTokens,
        segmentsInBatch: segments.length,
      },
      "AI 整理分批：单批命中阈值"
    );
    logger?.info?.(
      {
        totalBatches: 1,
        totalTokens: inputTokens,
        avgTokensPerBatch: inputTokens,
      },
      "AI 整理分批完成"
    );
    return [segments];
  }

  const batches: RevisionSegment[][] = [];
  let current: RevisionSegment[] = [];
  let currentTokens = basePromptTokens;
  for (const segment of segments) {
    const segmentTokens = estimateTokenCount(formatSegmentForPrompt(segment));
    if (current.length > 0 && currentTokens + segmentTokens > limits.budget) {
      batches.push(current);
      logger?.info?.(
        {
          batchIdx: batches.length,
          totalEstimated: inputTokens,
          inputTokens: currentTokens,
          segmentsInBatch: current.length,
        },
        "AI 整理分批"
      );
      current = [];
      currentTokens = basePromptTokens;
    }
    current.push(segment);
    currentTokens += segmentTokens;
  }

  if (current.length > 0) {
    batches.push(current);
    logger?.info?.(
      {
        batchIdx: batches.length,
        totalEstimated: inputTokens,
        inputTokens: currentTokens,
        segmentsInBatch: current.length,
      },
      "AI 整理分批"
    );
  }

  logger?.info?.(
    {
      totalBatches: batches.length,
      totalTokens: inputTokens,
      avgTokensPerBatch: Math.round(inputTokens / Math.max(1, batches.length)),
    },
    "AI 整理分批完成"
  );

  return batches;
}

class RevisionBatchBudgetError extends Error {
  constructor(
    readonly budget: number,
    readonly basePromptTokens: number
  ) {
    super(`批次预算不足：basePromptTokens=${basePromptTokens}，budget=${budget}，需要缩小 prompt、专业词或个人记忆后再整理`);
    this.name = "RevisionBatchBudgetError";
  }
}

function estimateAdaptiveMaxTokens(
  segments: RevisionSegment[],
  hotwords: string[],
  memory: string,
  mode: RevisionMode,
  providerKind: LlmProviderKind = "custom",
  customPrompt: string | null = null,
  outputFormat: RevisionOutputFormat = "segments"
) {
  const inputTokens = estimateInputTokens(segments, hotwords, memory, mode, providerKind, customPrompt, outputFormat);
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

function estimateInputTokens(
  segments: RevisionSegment[],
  hotwords: string[],
  memory: string,
  mode: RevisionMode,
  providerKind: LlmProviderKind = "custom",
  customPrompt: string | null = null,
  outputFormat: RevisionOutputFormat = "segments"
) {
  return estimateTokenCount(
    `${appendPersonalMemoryToSystemPrompt(buildSystemPrompt(mode, providerKind, customPrompt, outputFormat), memory)}\n${buildUserMessage(hotwords, segments, 1, 1)}`
  );
}

function collectRevisionHotwords(projectId: string, context?: RevisionContext) {
  const dictionaryIds =
    context?.dictionaryIds ?? listProjectDictionaryAssociations(projectId).map((dictionary) => dictionary.id);
  const referenceIds =
    context?.referenceIds ?? listProjectReferenceAssociations(projectId).map((reference) => reference.id);
  const words = [
    ...collectCommonDictionaryHotwords(),
    ...(dictionaryIds.length > 0 ? collectHotwords(dictionaryIds) : []),
    ...collectReferenceHotwordsByIds(referenceIds).map((row) => row.word),
  ];
  const seen = new Set<string>();
  return words
    .map((word) => word.trim())
    .filter((word) => {
      if (!word || seen.has(word)) {
        return false;
      }
      seen.add(word);
      return true;
    });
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

type CostCurrency = "CNY" | "USD";
type PricingSource = "model" | "provider-default" | "fallback";

type TokenPrice = {
  input: number;
  output: number;
  currency: CostCurrency;
  source: PricingSource;
};

type CostRange = {
  low: number;
  high: number;
  currency: CostCurrency;
  source: PricingSource;
  note: string;
};

export function estimateCost(model: string, inputTokens: number, outputTokens: number, providerKind?: LlmProviderKind) {
  const price = resolveTokenPrice(providerKind ?? inferProviderKindFromModel(model), model, inputTokens);
  return calculateTokenCost(inputTokens, outputTokens, price);
}

export function estimateRevisionCostRange(
  providerKind: LlmProviderKind,
  model: string,
  inputTokens: number,
  outputTokens: number,
  mode: RevisionMode
): CostRange {
  const price = resolveTokenPrice(providerKind, model, inputTokens);
  const low = calculateTokenCost(inputTokens, outputTokens, price);
  const multiplier = selectConservativeCostMultiplier(mode);
  const high = roundMoney(low * multiplier);
  return {
    low,
    high: Math.max(low, high),
    currency: price.currency,
    source: price.source,
    note: buildPricingNote(price, multiplier),
  };
}

function calculateTokenCost(inputTokens: number, outputTokens: number, price: TokenPrice) {
  return roundMoney((inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output);
}

function resolveTokenPrice(providerKind: LlmProviderKind, model: string, inputTokens: number): TokenPrice {
  const normalizedModel = model.trim().toLowerCase();
  if (providerKind === "volcengine" || normalizedModel.includes("doubao")) {
    return { ...selectVolcenginePriceTier(inputTokens), currency: "CNY", source: providerKind === "volcengine" ? "model" : "provider-default" };
  }

  if (providerKind === "deepseek" || normalizedModel.includes("deepseek")) {
    if (normalizedModel.includes("pro") || normalizedModel.includes("reasoner")) {
      return { input: 0.435, output: 0.87, currency: "USD", source: "model" };
    }
    return { input: 0.14, output: 0.28, currency: "USD", source: "model" };
  }

  if (providerKind === "kimi" || normalizedModel.includes("moonshot") || normalizedModel.includes("kimi")) {
    if (normalizedModel.includes("128k") || normalizedModel.includes("latest")) {
      return { input: 2, output: 5, currency: "USD", source: "model" };
    }
    if (normalizedModel.includes("32k")) {
      return { input: 1, output: 3, currency: "USD", source: "model" };
    }
    if (normalizedModel.includes("8k")) {
      return { input: 0.2, output: 2, currency: "USD", source: "model" };
    }
    return { input: 2, output: 5, currency: "USD", source: "provider-default" };
  }

  if (providerKind === "openai" || providerKind === "codex-oauth" || normalizedModel.includes("gpt")) {
    return resolveOpenAiTokenPrice(normalizedModel);
  }

  return { input: 5, output: 30, currency: "USD", source: "fallback" };
}

function resolveOpenAiTokenPrice(model: string): TokenPrice {
  if (model.includes("gpt-4o-mini")) {
    return { input: 0.15, output: 0.6, currency: "USD", source: "model" };
  }
  if (model.includes("gpt-5.5-pro")) {
    return { input: 30, output: 180, currency: "USD", source: "model" };
  }
  if (model.includes("gpt-5.5")) {
    return { input: 5, output: 30, currency: "USD", source: "model" };
  }
  if (model.includes("gpt-5.4-mini")) {
    return { input: 0.75, output: 4.5, currency: "USD", source: "model" };
  }
  if (model.includes("gpt-5-mini")) {
    return { input: 0.25, output: 2, currency: "USD", source: "model" };
  }
  if (model.includes("gpt-5")) {
    return { input: 1.25, output: 10, currency: "USD", source: "model" };
  }
  return { input: 5, output: 30, currency: "USD", source: "provider-default" };
}

function inferProviderKindFromModel(model: string): LlmProviderKind {
  const normalizedModel = model.trim().toLowerCase();
  if (normalizedModel.includes("doubao")) {
    return "volcengine";
  }
  if (normalizedModel.includes("deepseek")) {
    return "deepseek";
  }
  if (normalizedModel.includes("moonshot") || normalizedModel.includes("kimi")) {
    return "kimi";
  }
  if (normalizedModel.includes("gpt")) {
    return "openai";
  }
  return "custom";
}

function selectConservativeCostMultiplier(mode: RevisionMode) {
  if (mode === "summary" || mode === "doubts") {
    return 2.5;
  }
  return 3.5;
}

function buildPricingNote(price: TokenPrice, multiplier: number) {
  const currencyLabel = price.currency === "USD" ? "美元" : "人民币";
  const sourceLabel =
    price.source === "model"
      ? "当前模型公开单价"
      : price.source === "provider-default"
        ? "服务商默认高档位单价"
        : "OpenAI 兼容高档位兜底单价";
  return `按${sourceLabel}估算，单位为${currencyLabel}；上界已乘以 ${multiplier} 倍，覆盖分批提示词、重试和自检等额外消耗。`;
}

function selectVolcenginePriceTier(inputTokens: number) {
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

const commonOutputRules = `
【中文排版规范】（国产模型经常忽略，必须严格遵守）

1. 标点符号必须全部使用中文全角符号：
   - 句号用「。」不是「.」
   - 逗号用「，」不是「,」
   - 问号用「？」不是「?」
   - 感叹号用「！」不是「!」
   - 冒号用「：」不是「:」
   - 分号用「；」不是「;」
   - 双引号用「“”」，不要用英文直引号
   - 括号用「（）」不是「()」
   - 顿号用「、」（中英文混合时酌情）

2. 数字与英文保持半角：
   - 写作「2024 年」「GPT-4」「100 元」
   - 数字、英文与中文之间保留一个空格
   - 型号、公司名、产品名不要随意改写

3. 段落规范：
   - 每段不超过 200 字，口语稿尤其不能堆成长段
   - 一个意思一段，话题切换必须换段
   - 段落之间用一个空行（\\n\\n）分隔
   - 长篇章用 ## 二级标题分块，标题独立成行

4. 长句必须断句：
   - 单句超过 50 字时，按语义在合适位置加逗号
   - 避免「然后……然后……然后……」连环句
   - 断句只为了可读性，不要改变原意

5. 列举与对比：
   - 三项以上的列举用「、」分隔
   - 「第一/第二/第三」「首先/其次/最后」要换行成列表
   - 表格化数据用 markdown 表格

6. 强调与重点：
   - 关键术语、人名、产品名首次出现可用「」括住
   - 重要数字、结论可用 **粗体**
   - 重点段落前可用 > 引用

【课程轻结构化规则】

1. 正文保留完整课程流程：
   - 主持人口播、课堂活动、学员问答、老师讲课、工具分享都保留
   - 自动结构化只服务阅读，可以拆小标题、自然段、步骤和要点，但不能改成讲义式总结

2. 非课程内容统一放到文末附录：
   - 附录A｜疑似串音
   - 附录B｜明显课间闲聊/吃饭/抽糖果
   - 附录C｜场外个别咨询/行业闲聊
   - 只有明显非课程内容进入附录，不要把正式讲课内容移走

3. 数字单位必须规范：
   - 「百分之三十」写成「30%」
   - 「500、300、200元」写成「500 元、300 元、200 元」
   - 奖励、奖金、现金场景缺单位时，能确认是金额再补「元」；不能确认就保留原文并标疑
   - 人数、分数、糖果币、比例、金额、时间必须逐项核对

4. 不确定内容不要猜：
   - 无法确认含义的词汇或缩写，必须保留并标记待确认
   - 可能有误或表达奇怪的词组，不要自行假设或自动更正
   - 口误保留正确版本；半句话能顺就补顺，不能确认就删或放入待确认
`.trim();

const verbatimPrompt = `
【模式定义】逐句整理 · 保真原话

【目标】
用户希望保留老师/讲者原话顺序和语气，只去掉口语糟粕，让原话能正常阅读。

【保留的内容】
✓ 原话的句子顺序，不打乱前后逻辑
✓ 原话的关键词、术语、人名，按专业词列表校对
✓ 原话的语气强调，如「我跟你说！」可以保留感叹
✓ 原话的举例细节，不省略具体例子
✓ 原话的数字、时间、金额、型号
✓ 原话里自然出现的转折、递进、对比

【去掉的内容】
✗ 语气词：嗯、呢、呃、啊、唉、哈、哦、嗨、咳、哼
✗ 高频口语虚词：这个、那个、然后、那么、这么、就是说、其实就是
✗ 完全重复的内容：「我跟你说，我跟你说」→「我跟你说」
✗ 重复词语：「真的真的非常重要」→「真的非常重要」
✗ ASR 明显误识，参考专业词列表纠正，如「京科 271」「久龙农资」

【不做的事】
✗ 不要改写成书面论文腔
✗ 不要重新组织语序
✗ 不要总结、不要概括
✗ 不要添加原文没有的解释、过渡、链接句
✗ 不要套用「今天我们来学习」「下面我们总结一下」这类模板话

【处理边界】
- 如果原文一句话明显没说完，但上下文能接上，只做轻微补齐。
- 如果无法判断缺失内容，保留原话，不要猜。
- 如果原文有口误后重说，保留后面说清楚的版本。
- 如果同一个意思连续重复两三次，只保留最完整的一次。

【示例】

输入（原文 ASR）：
「嗯那个，我们这个，呃，今天就讲一下啊，就讲一下这个 BB 肥的，嗯，使用方法，这个 BB 肥啊它，它是一个混配的肥料，嗯，那么我们使用的时候啊，要注意几点，第一个就是说啊，要看土壤，看土壤的酸碱度。」

错误输出（过度整理）：
「今天我们来学习 BB 肥的使用方法。BB 肥作为一种混配肥料，使用时需要注意几个关键点，首先要检测土壤的酸碱度。」
错因：改成了教学套话，添加了「作为」「关键点」「检测」等原文没有的表达。

正确输出（逐句整理）：
「今天讲一下 BB 肥的使用方法。

BB 肥是一个混配的肥料，使用的时候要注意几点。第一个，要看土壤，看土壤的酸碱度。」
对的地方：保留原话顺序和「第一个」的讲法，只去掉「嗯」「呃」「那个」「这个」「就是说」和无意义重复。

${commonOutputRules}
`.trim();

const polishedPrompt = `
【模式定义】通顺流畅整理 · 可读但忠实

【目标】
用户希望读起来流畅、不像口语碎片，但意思与原文完全一致。输出应像一篇正常文章，而不是每段独立小作文拼起来。

【可以做的调整】
✓ 删除口语虚词，如这个、那个、然后、就是说、其实
✓ 合并重复表达，如「我跟你说，我跟你说」→「我跟你说」
✓ 调整明显语序错乱，如「今天我们要讲，BB 肥的使用方法」→「今天我们要讲 BB 肥的使用方法」
✓ 口误后重说的，保留正确版本
✓ 半句话如果能凭上下文补完整则补，否则删除
✓ 按语义自然分段，一个观点一段
✓ 列举性内容整理为列表格式
✓ 章节标题必须根据原文真实话题切换生成

【绝对不能做的事】
✗ 不要总结，不能把三段话压成一句结论
✗ 不要概括，不能省略具体例子和数字
✗ 不要改变作者立场、因果关系和判断
✗ 不要添加原文没有的解释、背景、建议
✗ 不要给原文不存在的话题强行加标题
✗ 不要套用「今天我们来学习」「本文主要介绍」等模板套话

【结构要求】
- 整理后的 article 必须是一篇连续文章。
- 章节之间自然衔接，不要让每个 segment 都像单独段落。
- 长稿必须使用 3-8 个 ## 标题。
- 标题下面直接放正文，不要堆砌空泛导语。
- 段落之间用 \\n\\n 分隔。
- 重要列表可以用 markdown 列表，但不要滥用。

【示例】

输入（原文）：
「嗯今天这个，我们呢，要讲一下，啊就是说 BB 肥的使用啊。这个 BB 肥呢它是混配的，混配的肥料。我们在使用的时候啊要，要注意几点。第一个嗯就是说看土壤，看土壤的酸碱度。第二个嗯，看作物，看作物种类。第三个看天气，看天气情况。」

错误输出（过度精简）：
「BB 肥是混配肥料，使用前需注意土壤酸碱度、作物种类和天气情况。」
错因：把多段讲解压成一句话，丢掉了讲解节奏和层次。

正确输出（通顺整理）：
「## BB 肥的使用

今天主要讲 BB 肥的使用。

BB 肥是混配的肥料。使用的时候要注意几点：

- 第一，看土壤的酸碱度。
- 第二，看作物的种类。
- 第三，看天气情况。」
对的地方：保留原意和讲解顺序，去掉口语碎片，把列举整理成清楚的列表。

${commonOutputRules}
`.trim();

const summaryPrompt = `
【模式定义】总结归纳 · 结构化笔记

【目标】
用户希望快速复习，得到带标题、要点、案例和关键数据的笔记，而不是逐字稿。

【输出结构】

# {一句话主题概括，不超过 20 字}

## 全文概要
{200-400 字，分成 2-4 个自然段，覆盖讲了什么、得出什么结论、关键数字和名词}

## 章节大纲

### 1. {章节标题}
- **要点**：{核心观点 1}
- **要点**：{核心观点 2}
- **举例**：{具体例子或数据}

### 2. {章节标题}
按同样结构继续。

## 关键术语 / 数据
- 「{术语 1}」：{简要解释}
- 「{数据 1}」：{出现的上下文}

## 行动建议（如果原文涉及）
- {操作 1}（来源：本次音频 / 个人记忆 / 参考资料；依据：一句话说明为什么建议这样做）
- {操作 2}（来源：本次音频 / 个人记忆 / 参考资料；依据：一句话说明为什么建议这样做）

【规则】
✓ 标题层级：# 主题 / ## 一级分块 / ### 章节
✓ 要点用 - 列表，长内容用 > 引用
✓ 关键术语和数字必须保留原文准确性
✓ 章节按内容自然切分，3-8 章为宜
✓ 全文概要控制在 200-400 字；章节大纲可以更详细
✓ startMs/endMs 必须来自输入 segments 的真实时间戳
✓ 行动建议要优先结合个人记忆中的客户、项目、业务目标和历史偏好；如果没有可用记忆，只基于本次音频给建议，并标明来源为“本次音频”

【绝对禁止】
✗ 不要编造原文没有的结论、数据、行动建议
✗ 不要把个人记忆里没有依据的推断写成事实
✗ 不要把讲者口误当成事实
✗ 不要漏掉具体数字，例如「约 50%」不能省成「较高」
✗ 不要输出逐字稿

【示例】

输入（原文 1500 字 BB 肥讲解）：
讲者介绍了 BB 肥定义、三个使用注意点、两个实际案例、推荐用量。

正确输出：
「# BB 肥使用方法详解

## 全文概要
本节课讲解 BB 肥（混配肥料）的科学使用方法。讲者强调，使用前要考虑土壤酸碱度、作物种类和天气三个关键因素，并通过实际案例说明用量推荐。

## 章节大纲

### 1. BB 肥定义
- **定义**：「BB 肥」是混配的肥料，不是单一养分。
- **特点**：可针对不同作物定制配方。

### 2. 使用前三个注意点
- **土壤酸碱度**：先测 pH 值，不同 pH 用不同配方。
- **作物种类**：玉米和小麦的需求差异大。
- **天气情况**：避免雨天施用。

### 3. 实际案例
> 玉米地用「状元 398」配 BB 肥，亩用量 40 公斤。
> 小麦地建议 30-35 公斤每亩。

## 关键术语 / 数据
- 「BB 肥」：bulk blending fertilizer 的简称。
- 玉米地用量：40 公斤/亩。
- 小麦地用量：30-35 公斤/亩。

## 行动建议
- 施用前先做土壤 pH 测试。（来源：本次音频；依据：讲者强调不同 pH 需要不同配方。）
- 按作物种类选择对应配方。（来源：本次音频；依据：玉米和小麦示例中的推荐用量不同。）」

${commonOutputRules}
`.trim();

const revisionPromptTemplates = {
  transcribe_verbatim: verbatimPrompt,
  polish_fluent: polishedPrompt,
  summary_outline: summaryPrompt,
  mark_doubts: [
    "你是专业的录音转写术语/固定词组核对助手。在处理改写或总结之前，请先主动核对以下内容，并以列表形式让用户确认。",
    "- 地址：街道、城市、邮编、门店、地块、区域名称",
    "- 人名：中文、英文或其他语言姓名、老师/学员称呼",
    "- 产品名称 / 品牌名称 / 公司名称 / 型号 / 作物品种",
    "- 无法确认含义的词汇、固定词组或缩写",
    "- 你认为可能有误、听错或表达奇怪的词组",
    "每条只核对一个最小术语或固定词组：term 只能放 2-10 个字的原词/词组，不要把整句放进 term。",
    "suggestedTerm 只能放建议改成的词组；如果没有明确建议改成什么词，就不要输出这一条。",
    "已经明显是正确专名、品牌、产品名或固定术语的，不要作为待核对项输出；它们会由系统自动入库。",
    "不是术语/固定词组的口语片段、半句话、普通动词短语、普通表达，不要输出。",
    "revisedText 只放包含该 term 的原文短句或上下文，方便用户回看；不要直接修改原稿，suggestedTerm 只是给用户确认的建议。",
    "如果只能定位到整句、无法拆出具体术语/词组，不要输出这一条。",
    "没有疑点时 items 输出空数组。",
  ].join("\n"),
} as const;

const fluentOutputContract = [
  "输出格式：",
  "- 输出整篇连贯文章，不是按 segment 切分的数组。",
  "- 用 JSON 包装：{\"article\":\"...全文...\",\"chapters\":[{\"title\":\"## ...\",\"anchorSegmentId\":\"...\"}]}。",
  "- article 是连贯的多段文字，段落之间用 \\n\\n 分隔。",
  "- chapters 是 3-8 个章节，每个 title 必须以 ## 开头，anchorSegmentId 是该章节对应原文最早 segment id，用于点章节跳音频。",
  "- 不要输出 markdown 代码块，不要输出解释文字。",
].join("\n");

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
].join("\n");

function buildProviderHint(providerKind: LlmProviderKind): string {
  if (providerKind === "kimi" || providerKind === "volcengine" || providerKind === "deepseek") {
    return [
      "【针对国产模型的额外提醒】",
      "1. 标点必须用全角中文符号（。，？！：；“”‘’（）），输出半角符号视为格式错误。",
      "2. 输出必须按章节自然分段，不要输出一坨没分段的长文本。",
      "3. 整体保持口语稿的真实感，不要套用「今天我们来学习」「总结一下」等模板套话。",
      "4. 严格遵守 JSON Schema，不要在 JSON 外加解释文字或 markdown 代码块。",
    ].join("\n");
  }
  if (providerKind === "openai") {
    return [
      "【OpenAI 模型额外要求】",
      "1. 中文标点用全角符号。",
      "2. 严格输出 JSON，无前后缀解释。",
    ].join("\n");
  }
  return "";
}

function buildCustomPromptBlock(customPrompt?: string | null) {
  const content = customPrompt?.trim();
  if (!content) {
    return "";
  }
  return [
    "【用户自定义整理模板】",
    "下面是用户在设置页选择的模板。它用于补充整理风格、业务要求和术语偏好。",
    "如果自定义模板与 JSON 输出格式、事实保真、中文标点、段落规范冲突，必须优先遵守本系统规则。",
    content,
  ].join("\n");
}

function buildSystemPrompt(
  mode: RevisionMode,
  providerKind: LlmProviderKind = "custom",
  customPrompt: string | null = null,
  outputFormat: RevisionOutputFormat = "segments"
) {
  const base = [
    "你是专业的录音转写整理助手。",
    "用户会提供一份 ASR 转写稿和一份业务专业词列表。",
    "请优先参考专业词，尤其是人名、公司名、产品名、地名、型号、口头习惯。",
  ].join("\n");
  const providerHint = buildProviderHint(providerKind);
  const customPromptBlock = buildCustomPromptBlock(customPrompt);
  const textOutputContract = outputFormat === "article" ? fluentOutputContract : revisionOutputContract;

  if (mode === "verbatim") {
    return [
      providerHint,
      base,
      customPromptBlock,
      revisionPromptTemplates.transcribe_verbatim,
      textOutputContract,
      absoluteForbiddenBlock,
    ].filter(Boolean).join("\n\n");
  }

  if (mode === "polished") {
    return [
      providerHint,
      base,
      customPromptBlock,
      revisionPromptTemplates.polish_fluent,
      textOutputContract,
      absoluteForbiddenBlock,
    ].filter(Boolean).join("\n\n");
  }

  if (mode === "doubts") {
    return [
      providerHint,
      base,
      customPromptBlock,
      "模式：疑点标注。",
      revisionPromptTemplates.mark_doubts,
      "不要直接修改原稿。没有疑点时 items 输出空数组。",
      "输出格式：输出严格的 JSON object：{\"items\":[{\"segmentId\":\"原 segmentId\",\"term\":\"原词或原词组\",\"suggestedTerm\":\"建议改成的词组\",\"revisedText\":\"包含原词组的原文短句\",\"note\":\"为什么建议这样改\"}],\"metadata\":{\"completeCheck\":true,\"uncoveredReason\":null}}。",
      "metadata.completeCheck 表示本批是否已完整核对；如果某些段落信息太短、格式破碎或无法判断，completeCheck=false，并在 uncoveredReason 里说明未覆盖原因。",
      absoluteForbiddenBlock,
    ].filter(Boolean).join("\n\n");
  }

  return [
    providerHint,
    base,
    customPromptBlock,
    revisionPromptTemplates.summary_outline,
    "调用此模式时输入包含每段的 segmentId、startMs、endMs、text。",
    "只输出 JSON：{\"overview\":\"80字以内的本批概要\",\"chapters\":[{\"title\":\"## 标题\",\"startMs\":0,\"endMs\":0,\"points\":[\"- 要点\"]}],\"keyPoints\":[\"...\"],\"actionItems\":[\"...\"],\"terms\":[{\"term\":\"...\",\"explanation\":\"...\"}]}。",
    "actionItems 中每条行动建议都要写清来源和依据，例如“建议事项（来源：本次音频 / 个人记忆 / 参考资料；依据：...）”。如果没有可用个人记忆，不要假装引用记忆。",
    "overview 必须精简，不允许用“本段主要”“本批主要”“本章节主要”这类模板开头。",
    "不要输出 markdown 代码块，不要输出解释文字。",
    "【绝对禁止】",
    "- 不要编造原文没有的内容",
    "- 不要改变事实和数字",
    "- 不要输出逐字稿",
  ].filter(Boolean).join("\n\n");
}

function buildUserMessage(hotwords: string[], segments: RevisionSegment[], batchIndex: number, batchCount: number) {
  return [
    `批次：${batchIndex}/${batchCount}`,
    "输出要求：只返回 JSON，不要返回解释文字。",
    "专业词列表：",
    buildHotwordText(hotwords) || "（无）",
    "",
    "待处理内容：",
    segments.map(formatSegmentForPrompt).join("\n"),
  ].join("\n");
}

function buildJsonRetryUserMessage(userMessage: string, error: unknown) {
  const rawPreview = error instanceof LlmJsonRecoveryError ? error.rawPreview : normalizeLlmError(error);
  return [
    userMessage,
    "",
    "上次模型输出不是合法 JSON，必须重新输出。",
    "不要解释原因，不要使用 markdown 代码块，只返回符合 schema 的 JSON。",
    `上次输出预览：${rawPreview}`,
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

function revisionJsonSchema(mode: Exclude<RevisionMode, "summary">, outputFormat: RevisionOutputFormat = "segments") {
  if (outputFormat === "article" && mode !== "doubts") {
    return articleJsonSchema;
  }

  if (mode === "doubts") {
    return {
      name: "transcript_doubts",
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
                term: { type: "string" },
                suggestedTerm: { type: "string" },
                revisedText: { type: "string" },
                note: { type: "string" },
              },
              required: ["segmentId", "term", "suggestedTerm", "revisedText", "note"],
            },
          },
          metadata: {
            type: "object",
            additionalProperties: false,
            properties: {
              completeCheck: { type: "boolean" },
              uncoveredReason: { type: ["string", "null"] },
            },
            required: ["completeCheck", "uncoveredReason"],
          },
        },
        required: ["items", "metadata"],
      },
    };
  }

  const properties: Record<string, unknown> = {
    segmentId: { type: "string" },
    revisedText: { type: "string" },
  };
  const required = ["segmentId", "revisedText"];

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

const articleJsonSchema = {
  name: "transcript_article",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      article: { type: "string" },
      chapters: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            title: { type: "string" },
            anchorSegmentId: { type: "string" },
          },
          required: ["title", "anchorSegmentId"],
        },
      },
    },
    required: ["article", "chapters"],
  },
};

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
  if (mode === "doubts") {
    logDoubtsMetadata(parsed, logger);
  }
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
      const term = record.term;
      const suggestedTerm = record.suggestedTerm;
      const revisedText = record.revisedText;
      const note = record.note;
      if (typeof segmentId !== "string" || typeof revisedText !== "string") {
        return null;
      }
      return {
        segmentId,
        revisedText,
        term: typeof term === "string" ? term : null,
        suggestedTerm: typeof suggestedTerm === "string" ? suggestedTerm : null,
        kind: mode === "doubts" ? ("question" as const) : ("revision" as const),
        note: typeof note === "string" ? note : null,
      };
    })
    .filter(
      (item): item is { segmentId: string; revisedText: string; term: string | null; suggestedTerm: string | null; kind: "revision" | "question"; note: string | null } =>
        Boolean(item)
    );
}

function logDoubtsMetadata(parsed: unknown, logger?: RevisionRetryLogger) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return;
  }
  const metadata = (parsed as Record<string, unknown>).metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return;
  }
  const record = metadata as Record<string, unknown>;
  logger?.info?.(
    {
      completeCheck: record.completeCheck === true,
      uncoveredReason: typeof record.uncoveredReason === "string" ? record.uncoveredReason : null,
    },
    "疑点标注批次完整性反馈"
  );
}

function parseArticleRevisionResponse(content: string, segments: RevisionSegment[], logger?: RevisionRetryLogger): RevisionArticleResult {
  const parsed = parseJsonObject(content, logger);
  return normalizeArticleRevisionResult(parsed, segments, content);
}

function normalizeArticleRevisionResult(
  parsed: Record<string, unknown>,
  segments: RevisionSegment[],
  rawContentForError: string
): RevisionArticleResult {
  const article =
    typeof parsed.article === "string"
      ? normalizeArticleText(parsed.article)
      : typeof parsed.text === "string"
        ? normalizeArticleText(parsed.text)
        : typeof parsed.content === "string"
          ? normalizeArticleText(parsed.content)
          : "";
  if (!article) {
    throw new LlmJsonRecoveryError(rawContentForError, "解析结果缺少 article 字段");
  }

  const segmentIds = new Set(segments.map((segment) => segment.id));
  const fallbackAnchor = segments[0]?.id ?? "";
  const chapters = Array.isArray(parsed.chapters)
    ? parsed.chapters
        .map((item) => {
          if (!item || typeof item !== "object") {
            return null;
          }
          const record = item as Record<string, unknown>;
          const rawTitle = typeof record.title === "string" ? record.title.trim() : "";
          if (!rawTitle) {
            return null;
          }
          const rawAnchor = typeof record.anchorSegmentId === "string" ? record.anchorSegmentId : "";
          return {
            title: normalizeArticleChapterTitle(rawTitle),
            anchorSegmentId: segmentIds.has(rawAnchor) ? rawAnchor : fallbackAnchor,
          };
        })
        .filter((item): item is RevisionArticleResult["chapters"][number] => Boolean(item && item.anchorSegmentId))
    : [];

  return {
    article,
    chapters: limitArticleChapters(chapters.length > 0 ? chapters : buildFallbackArticleChapters(segments)),
  };
}

function normalizeArticleText(value: string) {
  return value
    .trim()
    .replace(/^```(?:json|markdown|md)?\s*/i, "")
    .replace(/```$/i, "")
    .replace(/^`+/, "")
    .replace(/`+$/, "")
    .trim();
}

function normalizeArticleChapterTitle(title: string) {
  const clean = stripMarkdownHeading(title);
  return `## ${clean || "整理稿"}`;
}

function stripMarkdownHeading(title: string) {
  return title.replace(/^#+\s*/, "").trim();
}

function buildFallbackArticleChapters(segments: RevisionSegment[]) {
  const first = segments[0];
  return first ? [{ title: "## 正文", anchorSegmentId: first.id }] : [];
}

function limitArticleChapters(chapters: RevisionArticleResult["chapters"]) {
  if (chapters.length <= 8) {
    return chapters;
  }
  const selected = new Map<number, RevisionArticleResult["chapters"][number]>();
  for (let i = 0; i < 8; i += 1) {
    const index = Math.round((i * (chapters.length - 1)) / 7);
    selected.set(index, chapters[index]);
  }
  return [...selected.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, chapter]) => chapter)
    .filter((chapter): chapter is RevisionArticleResult["chapters"][number] => Boolean(chapter));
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
              title: typeof record.title === "string" ? stripMarkdownHeading(record.title) : "未命名章节",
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
    overview: summaries.map((summary) => summary.overview.trim()).filter(Boolean).join("\n\n"),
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

function parseRevisionDiffPayload(value: string | null): RevisionDiffPayload {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (isRevisionArticleResult(parsed)) {
      return parsed;
    }
    return Array.isArray(parsed) ? (parsed as RevisionDiffItem[]) : [];
  } catch {
    return [];
  }
}

function isRevisionArticleResult(value: unknown): value is RevisionArticleResult {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as Record<string, unknown>).article === "string" &&
      Array.isArray((value as Record<string, unknown>).chapters)
  );
}

function collectRevisionDiffPayload(
  payload: RevisionDiffPayload,
  fallbackSegments: RevisionSegment[],
  outputFormat: RevisionOutputFormat,
  diffItems: RevisionDiffItem[],
  articleResults: RevisionArticleResult[]
) {
  if (outputFormat === "article") {
    articleResults.push(toArticleRevisionResult(payload, fallbackSegments));
    return;
  }
  diffItems.push(...toRevisionDiffItems(payload));
}

function toRevisionDiffItems(payload: RevisionDiffPayload): RevisionDiffItem[] {
  return Array.isArray(payload) ? payload : [];
}

function toArticleRevisionResult(payload: RevisionDiffPayload, fallbackSegments: RevisionSegment[]): RevisionArticleResult {
  if (isRevisionArticleResult(payload)) {
    return {
      article: payload.article.trim(),
      chapters: limitArticleChapters(
        payload.chapters
          .map((chapter) => ({
            title: normalizeArticleChapterTitle(chapter.title),
            anchorSegmentId: chapter.anchorSegmentId,
          }))
          .filter((chapter) => Boolean(chapter.anchorSegmentId))
      ),
    };
  }

  return {
    article: payload
      .filter((item) => item.kind !== "question")
      .map((item) => item.revisedText)
      .join("\n\n"),
    chapters: buildFallbackArticleChapters(fallbackSegments),
  };
}

function mergeArticleRevisionResults(
  results: RevisionArticleResult[],
  fallbackSegments: RevisionSegment[]
): RevisionArticleResult {
  const article = results
    .map((item) => item.article.trim())
    .filter(Boolean)
    .join("\n\n");
  const chapters = limitArticleChapters(results.flatMap((item) => item.chapters));
  return {
    article,
    chapters: chapters.length > 0 ? chapters : buildFallbackArticleChapters(fallbackSegments),
  };
}

function parseHallucinationSegments(
  value: string | null
): Array<{
  segmentId?: string;
  start: number;
  end: number;
  severity: "low" | "medium" | "high";
  text?: string;
  reason?: string;
  source?: "post_check" | "hallucination";
}> {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as Array<{
      segmentId?: string;
      start?: number;
      end?: number;
      severity?: string;
      text?: string;
      reason?: string;
      source?: string;
    }>;
    return Array.isArray(parsed)
      ? parsed
          .map((item) => {
            const severity: "low" | "medium" | "high" =
              item.severity === "low" || item.severity === "medium" || item.severity === "high" ? item.severity : "medium";
            const source: "post_check" | "hallucination" = item.source === "hallucination" ? "hallucination" : "post_check";
            return {
              segmentId: typeof item.segmentId === "string" ? item.segmentId : undefined,
              start: Number.isFinite(item.start) ? Math.max(0, Math.floor(item.start ?? 0)) : 0,
              end: Number.isFinite(item.end) ? Math.max(0, Math.floor(item.end ?? 0)) : 0,
              severity,
              text: typeof item.text === "string" ? item.text : undefined,
              reason: typeof item.reason === "string" ? item.reason : undefined,
              source,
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
    diff: parseRevisionDiffPayload(revision.diff),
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
    resultDiff: parseRevisionDiffPayload(batch.resultDiffJson),
    partialContent: batch.partialContent ?? null,
    tokensUsed: batch.tokensUsed ?? null,
    promptTokens: batch.promptTokens ?? null,
    completionTokens: batch.completionTokens ?? null,
    startedAt: batch.startedAt ?? null,
    finishedAt: batch.finishedAt ?? null,
    errorMessage: batch.errorMessage ?? null,
    errorCode: batch.errorCode ?? null,
    errorCategory: batch.errorCategory ?? null,
    httpStatus: batch.httpStatus ?? null,
    retryCount: batch.retryCount,
    createdAt: batch.createdAt,
  };
}

export const revisionPromptTestUtils = {
  buildSystemPrompt,
  buildUserMessage,
  mergeSummaries,
  revisionJsonSchema,
  parseArticleRevisionResponse,
  parseRevisionResponse,
};
