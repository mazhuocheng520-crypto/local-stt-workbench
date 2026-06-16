import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  dictEntries,
  dictionaries,
  jobPendingActions,
  mediaFiles,
  projects,
  transcriptJobs,
  transcriptRevisions,
  transcriptSegments,
  type TranscriptJobRow,
  type TranscriptSegmentRow,
} from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { recordErrorCorrection } from "./error-corrections.js";
import { createErrorReport } from "./error-reports.js";
import { getActiveTranscriptProvider } from "./providers.js";
import { buildProjectHotwordPreview, parseHotwordSnapshot } from "./hotwords.js";
import {
  buildTranscriptCredentials,
  readEffectiveSettings,
  type SettingsMap,
  validateFlashCredentials,
  validateStandardCredentials,
} from "./settings.js";
import {
  filterFrequentTermsWithAi,
  type FrequentTermsAiFilterResult,
} from "./frequent-terms-classify.js";
import { shouldKeepFrequentTerm as shouldKeepFrequentTermShared } from "./term-extraction.js";
import type { TranscriptSegment, TranscriptTransport } from "./transcript-provider.js";

const flashMaxDurationSec = 90 * 60;
const flashMaxBytes = 80 * 1024 * 1024;
const standardMaxDurationSec = 5 * 60 * 60;
const standardMaxBytes = 512 * 1024 * 1024;
const pollingJobs = new Set<string>();
const maxHotwordCount = 5000;
const maxHotwordLength = 10;
const hotwordPunctuationPattern = /[\p{P}\p{S}]/u;

type Logger = {
  info: (value: unknown, message?: string) => void;
  error: (value: unknown, message?: string) => void;
  warn: (value: unknown, message?: string) => void;
};

function enqueueAutoSummary(jobId: string, logger?: Logger) {
  if (!isAutoSummaryEnabled()) {
    logger?.info({ jobId }, "自动全文总结未开启，跳过");
    return;
  }

  setImmediate(() => {
    void import("./revisions.js")
      .then(({ enqueueSummaryRevisionForJob }) => {
        enqueueSummaryRevisionForJob(jobId, logger);
      })
      .catch((error: unknown) => {
        logger?.warn({ jobId, message: normalizeTranscriptionError(error) }, "自动全文总结启动失败");
      });
  });
}

function isAutoSummaryEnabled(settings: SettingsMap = readEffectiveSettings()) {
  return settings["workflow.autoSummaryEnabled"] === "true";
}

// 转写成功后，如果用户在「本地笔记同步」里开启了自动同步且配置了 Vault 路径，
// 就把这条任务的转写结果自动写入本地笔记文件夹。失败会留在最近错误里，不影响转写流程。
function enqueueAutoObsidianSync(jobId: string, logger?: Logger) {
  setImmediate(() => {
    void import("./obsidian.js")
      .then(({ getObsidianConfig, syncJobToObsidian }) => {
        const config = getObsidianConfig();
        if (!config.autoSyncEnabled || !config.vaultPath.trim()) {
          return;
        }
        const result = syncJobToObsidian(jobId);
        logger?.info({ jobId, path: result.path }, "自动同步到本地笔记完成");
      })
      .catch((error: unknown) => {
        reportAutoObsidianSyncFailure(jobId, error, logger);
      });
  });
}

function reportAutoObsidianSyncFailure(jobId: string, error: unknown, logger?: Logger) {
  const message = normalizeTranscriptionError(error);
  logger?.warn({ jobId, message }, "自动同步到本地笔记失败");
  try {
    createErrorReport({
      source: "api",
      message: `自动同步到本地笔记失败：${message}`,
      context: { jobId },
      userAction: "auto_obsidian_sync",
    });
  } catch (reportError) {
    logger?.warn({ jobId, message: normalizeTranscriptionError(reportError) }, "自动同步失败记录写入失败");
  }
}

export async function createTranscriptJob(
  mediaId: string,
  transport: TranscriptTransport = "standard",
  options: { dictionaryIds?: string[]; includeProjectTerms?: boolean; logger?: Logger } = {}
) {
  const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt))).get();
  if (!media) {
    throw notFound("媒体文件不存在");
  }

  if (media.status !== "converted" || !media.audioPath || media.durationSec === null) {
    throw badRequest("媒体文件尚未完成 MP3 转换");
  }

  const audioStat = await stat(media.audioPath);
  if (transport === "flash") {
    validateFlashInput(media.durationSec, audioStat.size);
  } else {
    validateStandardInput(media.durationSec, audioStat.size);
  }

  const settings = readEffectiveSettings();
  const provider = getActiveTranscriptProvider(settings["provider.active"]);
  const creds = buildTranscriptCredentials(settings);
  const requestedDictionaryIds = options.dictionaryIds ?? [];
  const hotwordPreview = buildProjectHotwordPreview(media.projectId, {
    dictionaryIds: requestedDictionaryIds,
    includeProjectTerms: options.includeProjectTerms !== false,
  });
  const hotwordSnapshotJson = JSON.stringify(hotwordPreview.snapshot);
  const hotwords = hotwordPreview.snapshot.items.map((item) => item.word);
  const missing =
    transport === "flash" ? validateFlashCredentials(creds) : validateStandardCredentials(creds);

  if (missing.length > 0) {
    throw badRequest(`转写凭证未配置完整：${missing.join(", ")}`);
  }

  const timestamp = nowIso();
  const jobId = randomUUID();
  options.logger?.info(
    { jobId, mediaId: media.id, provider: provider.name, transport, hotwordCount: hotwords.length },
    "transcription job started"
  );
  db.insert(transcriptJobs)
    .values({
      id: jobId,
      mediaFileId: media.id,
      provider: provider.name,
      providerTaskId: null,
      transport,
      status: "pending",
      errorMessage: null,
      progressPercent: 0,
      progressMessage: "正在提交转写任务",
      startedAt: timestamp,
      finishedAt: null,
      rawResultJson: null,
      hotwordSnapshotJson,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();

  try {
    options.logger?.info({ jobId, transport, provider: provider.name }, "transcription submit started");
    const submitResult = await provider.submit(creds, {
      audioFilePath: media.audioPath,
      durationSec: media.durationSec,
      sizeBytes: audioStat.size,
      transport,
      hotwords,
      logger: options.logger,
    });

    if (submitResult.transport === "flash") {
      writeSegments(jobId, submitResult.syncSegments ?? []);
      db.update(transcriptJobs)
        .set({
          providerTaskId: submitResult.providerTaskId,
          status: "succeeded",
          rawResultJson: buildRawResultJson(submitResult.syncRawResult ?? null, hotwords.length),
          progressPercent: 100,
          progressMessage: "转写完成",
          finishedAt: nowIso(),
          updatedAt: nowIso(),
        })
        .where(eq(transcriptJobs.id, jobId))
        .run();
      options.logger?.info({ jobId, providerTaskId: submitResult.providerTaskId }, "flash transcription completed");
      enqueueAutoSummary(jobId, options.logger);
      enqueueAutoObsidianSync(jobId, options.logger);
    } else {
      db.update(transcriptJobs)
        .set({
          providerTaskId: submitResult.providerTaskId,
          status: "running",
          rawResultJson: buildRawResultJson(null, hotwords.length),
          progressPercent: 5,
          progressMessage: "已提交，正在等待识别结果",
          updatedAt: nowIso(),
        })
        .where(eq(transcriptJobs.id, jobId))
        .run();
      options.logger?.info({ jobId, providerTaskId: submitResult.providerTaskId }, "standard transcription submitted");
    }
  } catch (error) {
    db.update(transcriptJobs)
      .set({
        status: "failed",
        errorMessage: normalizeTranscriptionError(error),
        progressPercent: 100,
        progressMessage: "转写失败",
        finishedAt: nowIso(),
        updatedAt: nowIso(),
      })
      .where(eq(transcriptJobs.id, jobId))
      .run();
    options.logger?.error({ jobId, message: normalizeTranscriptionError(error), error }, "transcription submit failed");
  }

  return getJob(jobId);
}

export function getJob(jobId: string) {
  const job = db.select().from(transcriptJobs).where(and(eq(transcriptJobs.id, jobId), isNull(transcriptJobs.deletedAt))).get();
  if (!job) {
    throw notFound("转写任务不存在");
  }

  const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, job.mediaFileId), isNull(mediaFiles.deletedAt))).get();
  const project = media ? db.select({ name: projects.name }).from(projects).where(and(eq(projects.id, media.projectId), isNull(projects.deletedAt))).get() : null;
  const hotwordSnapshot = parseHotwordSnapshot(job.hotwordSnapshotJson);
  return {
    ...job,
    projectId: media?.projectId ?? null,
    projectName: project?.name ?? null,
    mediaName: media?.originalName ?? "",
    durationSec: media?.durationSec ?? null,
    audioSizeBytes: media?.audioSizeBytes ?? null,
    hotwordCount: hotwordSnapshot?.includedCount ?? readHotwordCount(job.rawResultJson),
    hotwordSnapshot,
    chapters: parseChapters(media?.chaptersJson ?? null),
  };
}

export function getJobSegments(jobId: string, options: { cursor?: number; limit?: number } = {}) {
  requireJobExists(jobId);
  const whereClause =
    typeof options.cursor === "number"
      ? and(eq(transcriptSegments.transcriptJobId, jobId), gt(transcriptSegments.idx, options.cursor))
      : eq(transcriptSegments.transcriptJobId, jobId);

  const query = db
    .select()
    .from(transcriptSegments)
    .where(whereClause)
    .orderBy(transcriptSegments.idx);

  return typeof options.limit === "number" ? query.limit(options.limit).all() : query.all();
}

export function updateTranscriptSegment(segmentId: string, editedText: string | null) {
  const segment = requireActiveSegment(segmentId);

  db.update(transcriptSegments)
    .set({
      editedText,
      edited: editedText !== null,
      updatedAt: nowIso(),
    })
    .where(eq(transcriptSegments.id, segmentId))
    .run();

  try {
    recordErrorCorrection(segment, editedText);
  } catch (error) {
    console.error("Failed to record error correction:", error);
  }

  return db.select().from(transcriptSegments).where(eq(transcriptSegments.id, segmentId)).get();
}

export function updateTranscriptSegmentMark(
  segmentId: string,
  input: { isMarked?: boolean; reviewerNote?: string | null }
) {
  const segment = requireActiveSegment(segmentId);

  db.update(transcriptSegments)
    .set({
      isMarked: typeof input.isMarked === "boolean" ? input.isMarked : segment.isMarked,
      reviewerNote: input.reviewerNote !== undefined ? input.reviewerNote : segment.reviewerNote,
      updatedAt: nowIso(),
    })
    .where(eq(transcriptSegments.id, segmentId))
    .run();

  return db.select().from(transcriptSegments).where(eq(transcriptSegments.id, segmentId)).get();
}

export function getMarkedSegments(jobId: string) {
  requireJobExists(jobId);
  return db
    .select()
    .from(transcriptSegments)
    .where(and(eq(transcriptSegments.transcriptJobId, jobId), eq(transcriptSegments.isMarked, true)))
    .orderBy(transcriptSegments.idx)
    .all();
}

export async function getFrequentTerms(
  jobId: string,
  options: { threshold?: number; aiFilter?: boolean } = {}
): Promise<FrequentTermsAiFilterResult> {
  const threshold = options.threshold ?? 8;
  const candidates = getFrequentTermCandidates(jobId, threshold);
  if (!shouldUseFrequentTermsAiFilter(options)) {
    const items = filterContainedFrequentTermSubstrings(candidates);
    return {
      items,
      classifiedBy: "fallback",
      model: null,
      candidateCount: candidates.length,
      filteredCount: candidates.length - items.length,
    };
  }

  const sourceText = getJobSegments(jobId).map(segmentText).join("\n");
  const result = await filterFrequentTermsWithAi({
    jobId,
    candidates,
    sourceText,
    profileId: null,
  });
  const items = filterContainedFrequentTermSubstrings(result.items);
  return {
    ...result,
    items,
    filteredCount: result.filteredCount + (result.items.length - items.length),
  };
}

function shouldUseFrequentTermsAiFilter(options: { aiFilter?: boolean } = {}) {
  return options.aiFilter === true;
}

export function getFrequentTermCandidates(jobId: string, threshold = 8) {
  requireJobExists(jobId);
  const segments = getJobSegments(jobId);
  const counts = new Map<
    string,
    {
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
    }
  >();

  for (const segment of segments) {
    const text = segmentText(segment);
    for (const token of extractNgramsWithPositions(text)) {
      const occurrence = {
        segmentId: segment.id,
        segmentIdx: segment.idx,
        startMs: segment.startMs,
        termStart: token.start,
        termEnd: token.end,
        context: buildTermContext(text, token.start, token.end),
      };
      const existing = counts.get(token.term);
      if (existing) {
        existing.count += 1;
        if (existing.occurrences.length < 50) {
          existing.occurrences.push(occurrence);
        }
      } else {
        counts.set(token.term, {
          count: 1,
          firstSegmentId: segment.id,
          firstSegmentIdx: segment.idx,
          occurrences: [occurrence],
        });
      }
    }
  }

  return Array.from(counts.entries())
    .filter(([, value]) => value.count >= threshold)
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "zh-CN"))
    .slice(0, 200)
    .map(([term, value]) => ({
      term,
      count: value.count,
      firstSegmentId: value.firstSegmentId,
      firstSegmentIdx: value.firstSegmentIdx,
      occurrences: value.occurrences,
    }));
}

type FrequentTermWithPositionOccurrences = {
  term: string;
  occurrences: Array<{
    segmentId: string;
    termStart: number;
    termEnd: number;
  }>;
};

function filterContainedFrequentTermSubstrings<T extends FrequentTermWithPositionOccurrences>(items: T[]) {
  const kept: T[] = [];
  const removedTerms = new Set<string>();
  const byLengthDesc = [...items].sort(
    (a, b) => Array.from(b.term).length - Array.from(a.term).length || a.term.localeCompare(b.term, "zh-CN")
  );

  for (const item of byLengthDesc) {
    if (isFullyCoveredByLongerTerm(item, kept)) {
      removedTerms.add(item.term);
      continue;
    }
    kept.push(item);
  }

  return items.filter((item) => !removedTerms.has(item.term));
}

function isFullyCoveredByLongerTerm(
  item: FrequentTermWithPositionOccurrences,
  longerItems: FrequentTermWithPositionOccurrences[]
) {
  const itemLength = Array.from(item.term).length;
  if (item.occurrences.length === 0) {
    return false;
  }

  return item.occurrences.every((occurrence) =>
    longerItems.some((longerItem) => {
      if (Array.from(longerItem.term).length <= itemLength) {
        return false;
      }
      return longerItem.occurrences.some(
        (longerOccurrence) =>
          longerOccurrence.segmentId === occurrence.segmentId &&
          longerOccurrence.termStart <= occurrence.termStart &&
          occurrence.termEnd <= longerOccurrence.termEnd
      );
    })
  );
}

export function batchReplaceTranscriptTerm(jobId: string, from: string, to: string) {
  requireJobExists(jobId);
  const source = from.trim();
  if (!source) {
    throw badRequest("要替换的词不能为空");
  }

  const segments = getJobSegments(jobId);
  const timestamp = nowIso();
  const updated: ReturnType<typeof getJobSegments> = [];

  db.transaction((tx) => {
    for (const segment of segments) {
      const currentText = segmentText(segment);
      const ranges = findReplaceRanges(currentText, source);
      if (ranges.length === 0) {
        continue;
      }
      const nextText = applyRanges(currentText, ranges, to);
      tx.update(transcriptSegments)
        .set({
          editedText: nextText,
          edited: true,
          updatedAt: timestamp,
        })
        .where(eq(transcriptSegments.id, segment.id))
        .run();
      updated.push({
        ...segment,
        editedText: nextText,
        edited: true,
        updatedAt: timestamp,
      });
    }
  });

  return { updatedCount: updated.length, segments: updated };
}

function findReplaceRanges(text: string, source: string) {
  const ranges = extractNgramsWithPositions(text)
    .filter((token) => token.term === source)
    .map((token) => ({ start: token.start, end: token.end }));
  if (ranges.length > 0) {
    return nonOverlappingRanges(ranges);
  }

  if (Array.from(source).length <= 4 && !/[A-Za-z0-9]/.test(source)) {
    return [];
  }

  return findLiteralRanges(text, source);
}

function nonOverlappingRanges(ranges: Array<{ start: number; end: number }>) {
  const result: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (range.start < cursor) {
      continue;
    }
    result.push(range);
    cursor = range.end;
  }
  return result;
}

function findLiteralRanges(text: string, source: string) {
  const ranges: Array<{ start: number; end: number }> = [];
  let index = text.indexOf(source);
  while (index >= 0) {
    const end = index + source.length;
    if (hasTextBoundary(text, index, end)) {
      ranges.push({ start: index, end });
    }
    index = text.indexOf(source, Math.max(index + source.length, index + 1));
  }
  return ranges;
}

function hasTextBoundary(text: string, start: number, end: number) {
  return !isWordLikeCodeUnit(text.charCodeAt(start - 1)) && !isWordLikeCodeUnit(text.charCodeAt(end));
}

function isWordLikeCodeUnit(value: number) {
  return (
    (value >= 48 && value <= 57) ||
    (value >= 65 && value <= 90) ||
    (value >= 97 && value <= 122) ||
    (value >= 0x4e00 && value <= 0x9fff)
  );
}

function applyRanges(text: string, ranges: Array<{ start: number; end: number }>, replacement: string) {
  let cursor = 0;
  let output = "";
  for (const range of ranges) {
    output += text.slice(cursor, range.start);
    output += replacement;
    cursor = range.end;
  }
  return output + text.slice(cursor);
}

type PendingActionInput = {
  action: "add_to_dictionary" | "ignore" | "jump";
  term?: string;
  segmentId?: string;
  dictionaryId?: string;
  source?: "frequent_term" | "doubt";
};

type PendingTermDictionaryInput = {
  term: string;
  dictionaryTerm?: string;
  replacement?: {
    from: string;
    to: string;
  };
  segmentId: string;
  dictionaryId: string;
  source: "frequent_term" | "doubt";
};

type PendingTermDictionaryResult = {
  items: PendingTermDictionaryInput[];
  created: number;
  updated: number;
  skipped: number;
  updatedSegments: TranscriptSegmentRow[];
  replacementMisses: Array<{ segmentId: string; from: string; to: string }>;
};

export function listPendingReviewActions(jobId: string) {
  requireJobExists(jobId);
  return db
    .select()
    .from(jobPendingActions)
    .where(eq(jobPendingActions.jobId, jobId))
    .orderBy(desc(jobPendingActions.updatedAt))
    .all();
}

export function recordPendingReviewAction(jobId: string, input: PendingActionInput) {
  requireJobExists(jobId);
  if (input.action === "jump") {
    return null;
  }
  const term = input.term?.trim();
  if (!term || !input.segmentId || !input.source) {
    throw badRequest("待确认操作缺少词、分段或来源");
  }

  const segment = db
    .select({ id: transcriptSegments.id })
    .from(transcriptSegments)
    .where(and(eq(transcriptSegments.id, input.segmentId), eq(transcriptSegments.transcriptJobId, jobId)))
    .get();
  if (!segment) {
    throw badRequest("待确认操作的分段不属于当前任务");
  }

  if (input.dictionaryId) {
    const dictionary = db.select({ id: dictionaries.id }).from(dictionaries).where(eq(dictionaries.id, input.dictionaryId)).get();
    if (!dictionary) {
      throw badRequest("目标词库不存在");
    }
  }

  const timestamp = nowIso();
  const existing = db
    .select()
    .from(jobPendingActions)
    .where(
      and(
        eq(jobPendingActions.jobId, jobId),
        eq(jobPendingActions.source, input.source),
        eq(jobPendingActions.term, term),
        eq(jobPendingActions.segmentId, input.segmentId)
      )
    )
    .get();

  if (existing) {
    db.update(jobPendingActions)
      .set({
        action: input.action,
        dictionaryId: input.dictionaryId ?? null,
        updatedAt: timestamp,
      })
      .where(eq(jobPendingActions.id, existing.id))
      .run();
    return db.select().from(jobPendingActions).where(eq(jobPendingActions.id, existing.id)).get();
  }

  const row = {
    id: randomUUID(),
    jobId,
    action: input.action,
    source: input.source,
    term,
    segmentId: input.segmentId,
    dictionaryId: input.dictionaryId ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  db.insert(jobPendingActions).values(row).run();
  return row;
}

export function confirmPendingTermsToDictionary(jobId: string, input: PendingTermDictionaryInput[]): PendingTermDictionaryResult {
  requireJobExists(jobId);
  if (input.length === 0) {
    return { items: [], created: 0, updated: 0, skipped: 0, updatedSegments: [], replacementMisses: [] };
  }

  const items = input.map((item) => {
    const term = item.term.trim();
    const dictionaryTerm = (item.dictionaryTerm ?? item.term).trim();
    validatePendingDictionaryTerm(term);
    validatePendingDictionaryTerm(dictionaryTerm);
    const replacement = item.replacement
      ? {
          from: item.replacement.from.trim(),
          to: item.replacement.to.trim(),
        }
      : undefined;
    if (replacement) {
      validatePendingDictionaryTerm(replacement.from);
      validatePendingDictionaryTerm(replacement.to);
    }
    return { ...item, term, dictionaryTerm, replacement };
  });

  ensurePendingTermSegmentsBelongToJob(jobId, items.map((item) => item.segmentId));
  ensurePendingTermDictionariesExist(items.map((item) => item.dictionaryId));

  const result: PendingTermDictionaryResult = { items: [], created: 0, updated: 0, skipped: 0, updatedSegments: [], replacementMisses: [] };
  const timestamp = nowIso();
  const corrections: Array<{ segment: TranscriptSegmentRow; editedText: string }> = [];

  db.transaction((tx) => {
    for (const item of items) {
      let segmentToUpdate: TranscriptSegmentRow | null = null;
      let replacementText: string | null = null;
      if (item.replacement && item.replacement.from !== item.replacement.to) {
        const segment = tx
          .select()
          .from(transcriptSegments)
          .where(and(eq(transcriptSegments.id, item.segmentId), eq(transcriptSegments.transcriptJobId, jobId)))
          .get();
        if (!segment) {
          throw badRequest("待确认操作的分段不属于当前任务");
        }
        const currentText = segmentText(segment);
        const nextText = replaceFirstPendingTerm(currentText, item.replacement.from, item.replacement.to);
        if (!nextText) {
          result.replacementMisses.push({ segmentId: item.segmentId, from: item.replacement.from, to: item.replacement.to });
          continue;
        }
        if (nextText !== currentText) {
          segmentToUpdate = segment;
          replacementText = nextText;
        }
      }

      const existingEntry = tx
        .select({ id: dictEntries.id })
        .from(dictEntries)
        .where(and(eq(dictEntries.dictId, item.dictionaryId), eq(dictEntries.pattern, item.dictionaryTerm), eq(dictEntries.matchType, "exact")))
        .get();

      if (existingEntry) {
        result.skipped += 1;
      } else {
        tx.insert(dictEntries)
          .values({
            id: randomUUID(),
            dictId: item.dictionaryId,
            pattern: item.dictionaryTerm,
            replacement: item.dictionaryTerm,
            matchType: "exact",
            caseSensitive: true,
            priority: 100,
            enabled: true,
            note: "来自工作台待确认",
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run();
        result.created += 1;
      }

      const existingAction = tx
        .select({ id: jobPendingActions.id })
        .from(jobPendingActions)
        .where(
          and(
            eq(jobPendingActions.jobId, jobId),
            eq(jobPendingActions.source, item.source),
            eq(jobPendingActions.term, item.term),
            eq(jobPendingActions.segmentId, item.segmentId)
          )
        )
        .get();

      if (existingAction) {
        tx.update(jobPendingActions)
          .set({
            action: "add_to_dictionary",
            dictionaryId: item.dictionaryId,
            updatedAt: timestamp,
          })
          .where(eq(jobPendingActions.id, existingAction.id))
          .run();
      } else {
        tx.insert(jobPendingActions)
          .values({
            id: randomUUID(),
            jobId,
            action: "add_to_dictionary",
            source: item.source,
            term: item.term,
            segmentId: item.segmentId,
            dictionaryId: item.dictionaryId,
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run();
      }
      result.items.push(item);

      if (segmentToUpdate && replacementText !== null) {
        const updatedSegment = {
          ...segmentToUpdate,
          editedText: replacementText,
          edited: true,
          updatedAt: timestamp,
        };
        tx.update(transcriptSegments)
          .set({
            editedText: replacementText,
            edited: true,
            updatedAt: timestamp,
          })
          .where(eq(transcriptSegments.id, segmentToUpdate.id))
          .run();
        result.updatedSegments.push(updatedSegment);
        corrections.push({ segment: segmentToUpdate, editedText: replacementText });
      }
    }
  });

  for (const correction of corrections) {
    try {
      recordErrorCorrection(correction.segment, correction.editedText);
    } catch (error) {
      console.error("Failed to record pending term replacement:", error);
    }
  }

  return result;
}

function replaceFirstPendingTerm(text: string, source: string, replacement: string) {
  const start = text.indexOf(source);
  if (start < 0) {
    return null;
  }
  return `${text.slice(0, start)}${replacement}${text.slice(start + source.length)}`;
}

function validatePendingDictionaryTerm(term: string) {
  const length = Array.from(term).length;
  if (length < 1 || length > maxHotwordLength) {
    throw badRequest(`专业词“${term}”长度必须是 1-10 个字`);
  }
  if (hotwordPunctuationPattern.test(term)) {
    throw badRequest(`专业词“${term}”不能包含标点或符号`);
  }
}

function ensurePendingTermSegmentsBelongToJob(jobId: string, segmentIds: string[]) {
  const uniqueSegmentIds = Array.from(new Set(segmentIds));
  if (uniqueSegmentIds.length === 0) {
    return;
  }
  const rows = db
    .select({ id: transcriptSegments.id })
    .from(transcriptSegments)
    .where(and(eq(transcriptSegments.transcriptJobId, jobId), inArray(transcriptSegments.id, uniqueSegmentIds)))
    .all();
  if (rows.length !== uniqueSegmentIds.length) {
    throw badRequest("待确认操作的分段不属于当前任务");
  }
}

function ensurePendingTermDictionariesExist(dictionaryIds: string[]) {
  const uniqueDictionaryIds = Array.from(new Set(dictionaryIds));
  if (uniqueDictionaryIds.length === 0) {
    return;
  }
  const rows = db
    .select({ id: dictionaries.id })
    .from(dictionaries)
    .where(inArray(dictionaries.id, uniqueDictionaryIds))
    .all();
  if (rows.length !== uniqueDictionaryIds.length) {
    throw badRequest("目标词库不存在");
  }
}

export type TranscriptExportOptions = {
  includeSummary?: boolean;
  includeAiDraft?: boolean;
  includeOriginalSegments?: boolean;
  includeHighlights?: boolean;
  highlightsOnly?: boolean;
  includeSpeakerLabels?: boolean;
  includeTimestamps?: boolean;
};

const defaultExportOptions: Required<TranscriptExportOptions> = {
  includeSummary: true,
  includeAiDraft: true,
  includeOriginalSegments: true,
  includeHighlights: false,
  highlightsOnly: false,
  includeSpeakerLabels: false,
  includeTimestamps: false,
};

export function exportTranscriptJob(jobId: string, format: "md" | "txt" | "srt" | "vtt", options?: TranscriptExportOptions) {
  const job = db.select().from(transcriptJobs).where(eq(transcriptJobs.id, jobId)).get();
  if (!job) {
    throw notFound("转写任务不存在");
  }

  const media = db.select().from(mediaFiles).where(eq(mediaFiles.id, job.mediaFileId)).get();
  if (!media) {
    throw notFound("媒体文件不存在");
  }

  const project = db.select().from(projects).where(eq(projects.id, media.projectId)).get();
  if (!project) {
    throw notFound("项目不存在");
  }

  const exportOptions = { ...defaultExportOptions, ...options };
  const allSegments = getJobSegments(jobId);
  const highlights = exportOptions.includeHighlights || exportOptions.highlightsOnly ? getMarkedSegments(jobId) : [];
  const segments = exportOptions.highlightsOnly ? highlights : allSegments;
  const latestSummary = exportOptions.includeSummary ? getLatestSummaryExport(jobId) : null;
  const latestAiDraft = exportOptions.includeAiDraft ? getLatestAiDraftExport(jobId) : null;
  const editedCount = segments.filter((segment) => segment.edited).length;
  const baseName = stripExtension(media.originalName);
  const createdDate = formatDatePart(job.createdAt);
  const filename = `${sanitizeDownloadName(project.name)}-${sanitizeDownloadName(baseName)}-${createdDate}.${format}`;

  const content = buildExportContent(format, {
    projectName: project.name,
    mediaName: media.originalName,
    createdAt: job.createdAt,
    provider: job.provider,
    transport: job.transport,
    durationSec: media.durationSec,
    segmentCount: segments.length,
    editedCount,
    segments,
    highlights,
    summary: latestSummary,
    aiDraft: latestAiDraft,
    options: exportOptions,
  });

  return {
    content,
    filename,
    contentType: exportContentType(format),
  };
}

export function exportTranscriptHighlights(jobId: string) {
  const job = getJob(jobId);
  const highlights = getMarkedSegments(jobId);
  const lines = [
    `# ${job.mediaName ?? "精华摘录"}`,
    "",
    `项目：${job.projectName ?? "未命名项目"}`,
    `导出时间：${nowIso()}`,
    "",
  ];

  for (const segment of highlights) {
    lines.push(`## ${formatHhMmSs(segment.startMs)} - ${formatHhMmSs(segment.endMs)}`);
    lines.push("");
    lines.push(segmentText(segment));
    if (segment.reviewerNote?.trim()) {
      lines.push("");
      lines.push(`> 批注：${segment.reviewerNote.trim()}`);
    }
    lines.push("");
  }

  return {
    content: lines.join("\n"),
    filename: `${sanitizeDownloadName(job.mediaName ?? "highlights")}-精华.md`,
    contentType: "text/markdown; charset=utf-8",
  };
}

type ExportSegment = ReturnType<typeof getJobSegments>[number];
type MarkdownExportInput = {
  projectName: string;
  mediaName: string;
  createdAt: string;
  provider: string;
  transport: string;
  durationSec: number | null;
  segmentCount: number;
  editedCount: number;
  segments: ExportSegment[];
  highlights: ExportSegment[];
  summary: SummaryExport | null;
  aiDraft: string | null;
  options: Required<TranscriptExportOptions>;
};

type SummaryExport = {
  overview?: string;
  keyPoints?: string[];
  actionItems?: string[];
  terms?: Array<{ term?: string; explanation?: string }>;
};

function buildExportContent(format: "md" | "txt" | "srt" | "vtt", input: MarkdownExportInput) {
  if (format === "md") {
    return buildMarkdownExport(input);
  }
  if (format === "srt") {
    return buildSrtExport(input.segments, input.options);
  }
  if (format === "vtt") {
    return buildVttExport(input.segments, input.options);
  }
  return buildTextExport(input);
}

function exportContentType(format: "md" | "txt" | "srt" | "vtt") {
  if (format === "md") {
    return "text/markdown; charset=utf-8";
  }
  if (format === "vtt") {
    return "text/vtt; charset=utf-8";
  }
  return "text/plain; charset=utf-8";
}

function buildMarkdownExport(input: MarkdownExportInput) {
  const header = [
    "# 转写导出",
    "",
    `项目名：${input.projectName}`,
    `媒体原始文件名：${input.mediaName}`,
    `转写时间：${formatLocalDateTime(input.createdAt)}`,
    `provider：${input.provider}`,
    `transport：${input.transport}`,
    `总时长：${input.durationSec === null ? "-" : formatDurationSec(input.durationSec)}`,
    `总段数：${input.segmentCount}`,
    `已编辑段数：${input.editedCount}`,
  ];

  const sections = [header.join("\n")];
  if (input.options.includeSummary) {
    sections.push(buildMarkdownSummary(input.summary));
  }
  if (input.options.includeAiDraft) {
    sections.push(`## AI 整理稿\n\n${input.aiDraft?.trim() || "暂无 AI 整理稿"}`);
  }
  if (input.options.includeOriginalSegments) {
    const segmentTitle = input.options.highlightsOnly ? "精华分段" : "原始分段";
    const body = input.segments.map((segment) => `${formatSegmentPrefix(segment, input.options, "md")}${segmentText(segment)}`);
    sections.push(`## ${segmentTitle}\n\n${body.join("\n\n") || "暂无精华分段"}`);
  }
  if (input.options.includeHighlights && !input.options.highlightsOnly) {
    sections.push(buildMarkdownHighlights(input.highlights));
  }
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}

function buildTextExport(input: MarkdownExportInput) {
  const sections = [
    [
      "转写导出",
      `项目名：${input.projectName}`,
      `媒体原始文件名：${input.mediaName}`,
      `转写时间：${formatLocalDateTime(input.createdAt)}`,
    ].join("\n"),
  ];
  if (input.options.includeSummary) {
    sections.push(buildTextSummary(input.summary));
  }
  if (input.options.includeAiDraft) {
    sections.push(`AI 整理稿\n${input.aiDraft?.trim() || "暂无 AI 整理稿"}`);
  }
  if (input.options.includeOriginalSegments) {
    const segmentTitle = input.options.highlightsOnly ? "精华分段" : "原始分段";
    sections.push(`${segmentTitle}\n${input.segments.map((segment) => `${formatSegmentPrefix(segment, input.options, "txt")}${segmentText(segment)}`).join("\n") || "暂无精华分段"}`);
  }
  if (input.options.includeHighlights && !input.options.highlightsOnly) {
    sections.push(buildTextHighlights(input.highlights));
  }
  return sections.join("\n\n");
}

function buildMarkdownHighlights(highlights: ExportSegment[]) {
  if (highlights.length === 0) {
    return "## 精华收藏\n\n暂无星标精华段落";
  }
  const body = highlights.map((segment) => {
    const lines = [`### ${formatHhMmSs(segment.startMs)} - ${formatHhMmSs(segment.endMs)}`, "", segmentText(segment)];
    if (segment.reviewerNote?.trim()) {
      lines.push("", `> 批注：${segment.reviewerNote.trim()}`);
    }
    return lines.join("\n");
  });
  return `## 精华收藏\n\n${body.join("\n\n")}`;
}

function buildTextHighlights(highlights: ExportSegment[]) {
  if (highlights.length === 0) {
    return "精华收藏\n暂无星标精华段落";
  }
  return [
    "精华收藏",
    ...highlights.map((segment) => {
      const lines = [`${formatHhMmSs(segment.startMs)} - ${formatHhMmSs(segment.endMs)}`, segmentText(segment)];
      if (segment.reviewerNote?.trim()) {
        lines.push(`批注：${segment.reviewerNote.trim()}`);
      }
      return lines.join("\n");
    }),
  ].join("\n\n");
}

function buildSrtExport(segments: ExportSegment[], options: Required<TranscriptExportOptions>) {
  return segments
    .map((segment, index) => {
      const endMs = segment.endMs > segment.startMs ? segment.endMs : segment.startMs + 1000;
      return [
        String(index + 1),
        `${formatSubtitleTime(segment.startMs, ",")} --> ${formatSubtitleTime(endMs, ",")}`,
        `${options.includeSpeakerLabels ? speakerLabel(segment) : ""}${segmentText(segment)}`,
      ].join("\n");
    })
    .join("\n\n");
}

function buildVttExport(segments: ExportSegment[], options: Required<TranscriptExportOptions>) {
  const cues = segments
    .map((segment) => {
      const endMs = segment.endMs > segment.startMs ? segment.endMs : segment.startMs + 1000;
      return [
        `${formatSubtitleTime(segment.startMs, ".")} --> ${formatSubtitleTime(endMs, ".")}`,
        `${options.includeSpeakerLabels ? speakerLabel(segment) : ""}${segmentText(segment)}`,
      ].join("\n");
    })
    .join("\n\n");
  return `WEBVTT\n\n${cues}`;
}

function segmentText(segment: ExportSegment) {
  return segment.editedText ?? segment.originalText;
}

function speakerLabel(segment: ExportSegment) {
  return segment.speakerId ? `[说话人 ${formatSpeakerId(segment.speakerId)}] ` : "";
}

function formatSegmentPrefix(segment: ExportSegment, options: Required<TranscriptExportOptions>, format: "md" | "txt") {
  const pieces: string[] = [];
  if (options.includeTimestamps) {
    pieces.push(format === "md" ? `**[${formatHhMmSs(segment.startMs)}]**` : `[${formatHhMmSs(segment.startMs)}]`);
  }
  if (options.includeSpeakerLabels) {
    pieces.push(speakerLabel(segment).trim());
  }
  return pieces.length > 0 ? `${pieces.filter(Boolean).join(" ")} ` : "";
}

function buildMarkdownSummary(summary: SummaryExport | null) {
  if (!summary) {
    return "## 全文总结\n\n暂无全文总结";
  }
  const lines = ["## 全文总结", "", summary.overview?.trim() || "暂无全文总结"];
  if (summary.keyPoints?.length) {
    lines.push("", "### 重点", ...summary.keyPoints.map((point) => `- ${point}`));
  }
  if (summary.actionItems?.length) {
    lines.push("", "### 待办", ...summary.actionItems.map((item) => `- ${item}`));
  }
  if (summary.terms?.length) {
    lines.push("", "### 术语", ...summary.terms.map((item) => `- ${item.term ?? ""}${item.explanation ? `：${item.explanation}` : ""}`));
  }
  return lines.join("\n");
}

function buildTextSummary(summary: SummaryExport | null) {
  if (!summary) {
    return "全文总结\n暂无全文总结";
  }
  const lines = ["全文总结", summary.overview?.trim() || "暂无全文总结"];
  if (summary.keyPoints?.length) {
    lines.push("", "重点", ...summary.keyPoints.map((point) => `- ${point}`));
  }
  if (summary.actionItems?.length) {
    lines.push("", "待办", ...summary.actionItems.map((item) => `- ${item}`));
  }
  if (summary.terms?.length) {
    lines.push("", "术语", ...summary.terms.map((item) => `- ${item.term ?? ""}${item.explanation ? `：${item.explanation}` : ""}`));
  }
  return lines.join("\n");
}

function getLatestSummaryExport(jobId: string) {
  const revision = db
    .select()
    .from(transcriptRevisions)
    .where(and(eq(transcriptRevisions.jobId, jobId), eq(transcriptRevisions.scope, "full"), eq(transcriptRevisions.mode, "summary"), eq(transcriptRevisions.status, "succeeded")))
    .orderBy(desc(transcriptRevisions.finishedAt), desc(transcriptRevisions.createdAt))
    .get();
  return parseSummaryExport(revision?.resultJson ?? revision?.contentJson ?? null);
}

function getLatestAiDraftExport(jobId: string) {
  const revisions = db
    .select()
    .from(transcriptRevisions)
    .where(and(eq(transcriptRevisions.jobId, jobId), eq(transcriptRevisions.scope, "full"), eq(transcriptRevisions.status, "succeeded")))
    .orderBy(desc(transcriptRevisions.finishedAt), desc(transcriptRevisions.createdAt))
    .all();
  const revision = revisions.find((item) => {
    const mode = item.mode as string;
    return mode === "verbatim" || mode === "polished" || mode === "fluent";
  });
  return parseAiDraftExport(revision?.diff ?? null);
}

function parseSummaryExport(value: string | null): SummaryExport | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as SummaryExport;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseAiDraftExport(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as Array<{ revisedText?: unknown }>;
    if (!Array.isArray(parsed)) {
      return null;
    }
    return parsed
      .map((item) => (typeof item.revisedText === "string" ? item.revisedText.trim() : ""))
      .filter(Boolean)
      .join("\n\n");
  } catch {
    return null;
  }
}

const frequentTermStopwords = new Set([
  "我们",
  "你们",
  "他们",
  "这个",
  "那个",
  "然后",
  "就是",
  "如果",
  "因为",
  "所以",
  "可以",
  "一个",
  "一下",
  "这样",
  "这种",
  "没有",
  "不是",
  "还有",
  "进行",
  "时候",
  "大家",
  "今天",
]);

void frequentTermStopwords;

function extractNgrams(text: string) {
  const terms: string[] = [];
  const chunks = text.match(/[\p{Script=Han}A-Za-z0-9]+/gu) ?? [];
  for (const chunk of chunks) {
    const chars = Array.from(chunk);
    for (const size of [2, 3, 4]) {
      if (chars.length < size) {
        continue;
      }
      for (let index = 0; index <= chars.length - size; index += 1) {
        const term = chars.slice(index, index + size).join("");
        if (shouldKeepFrequentTerm(term)) {
          terms.push(term);
        }
      }
    }
  }
  return terms;
}

function extractNgramsWithPositions(text: string) {
  const terms: Array<{ term: string; start: number; end: number }> = [];
  const matches = text.matchAll(/[\p{Script=Han}A-Za-z0-9]+/gu);
  for (const match of matches) {
    const chunk = match[0];
    const chunkStart = match.index ?? 0;
    const chars = Array.from(chunk);
    const offsets = buildCodeUnitOffsets(chars);
    for (const size of [2, 3, 4]) {
      if (chars.length < size) {
        continue;
      }
      for (let index = 0; index <= chars.length - size; index += 1) {
        const term = chars.slice(index, index + size).join("");
        if (!shouldKeepFrequentTerm(term)) {
          continue;
        }
        const start = chunkStart + offsets[index];
        const end = chunkStart + offsets[index + size];
        terms.push({ term, start, end });
      }
    }
  }
  return terms;
}

function buildCodeUnitOffsets(chars: string[]) {
  const offsets = [0];
  for (const char of chars) {
    offsets.push(offsets[offsets.length - 1]! + char.length);
  }
  return offsets;
}

function buildTermContext(text: string, start: number, end: number) {
  const left = Math.max(0, start - 14);
  const right = Math.min(text.length, end + 14);
  return `${left > 0 ? "..." : ""}${text.slice(left, start)}[${text.slice(start, end)}]${text.slice(end, right)}${
    right < text.length ? "..." : ""
  }`;
}

function shouldKeepFrequentTerm(term: string) {
  return shouldKeepFrequentTermShared(term);
}

function stripExtension(fileName: string) {
  const extension = extname(fileName);
  return basename(fileName, extension);
}

function sanitizeDownloadName(value: string) {
  return (value || "未命名").replace(/[\\/:*?"<>|]+/g, "_").trim() || "未命名";
}

function formatDatePart(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}

function formatLocalDateTime(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(
    date.getMinutes()
  )}:${pad2(date.getSeconds())}`;
}

function formatHhMmSs(valueMs: number) {
  const totalSeconds = Math.max(0, Math.floor(valueMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

function formatSubtitleTime(valueMs: number, separator: "," | ".") {
  const totalMs = Math.max(0, Math.floor(valueMs));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1000);
  const milliseconds = totalMs % 1000;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}${separator}${milliseconds.toString().padStart(3, "0")}`;
}

function formatDurationSec(value: number) {
  const totalSeconds = Math.max(0, Math.round(value));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${minutes}:${pad2(seconds)}`;
}

function pad2(value: number) {
  return value.toString().padStart(2, "0");
}

function formatSpeakerId(value: string) {
  const match = value.match(/\d+/);
  if (!match) {
    return value;
  }
  const index = Number(match[0]);
  if (!Number.isFinite(index)) {
    return value;
  }
  return String.fromCharCode(65 + Math.max(0, index % 26));
}

function parseChapters(value: string | null) {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map((chapter) => {
        if (!chapter || typeof chapter !== "object") {
          return null;
        }
        const record = chapter as Record<string, unknown>;
        return {
          title: typeof record.title === "string" ? record.title : "未命名章节",
          startMs: typeof record.startMs === "number" ? Math.max(0, Math.floor(record.startMs)) : 0,
          endMs: typeof record.endMs === "number" ? Math.max(0, Math.floor(record.endMs)) : 0,
          points: Array.isArray(record.points) ? record.points.filter((point): point is string => typeof point === "string") : [],
        };
      })
      .filter((chapter): chapter is { title: string; startMs: number; endMs: number; points: string[] } => Boolean(chapter));
  } catch {
    return [];
  }
}

export function getLatestJobForMedia(mediaId: string) {
  return db
    .select()
    .from(transcriptJobs)
    .where(and(eq(transcriptJobs.mediaFileId, mediaId), isNull(transcriptJobs.deletedAt)))
    .orderBy(desc(transcriptJobs.createdAt))
    .get();
}

function requireJobExists(jobId: string) {
  const job = db.select({ id: transcriptJobs.id }).from(transcriptJobs).where(and(eq(transcriptJobs.id, jobId), isNull(transcriptJobs.deletedAt))).get();
  if (!job) {
    throw notFound("转写任务不存在");
  }
}

function requireActiveSegment(segmentId: string) {
  const segment = db.select().from(transcriptSegments).where(eq(transcriptSegments.id, segmentId)).get();
  if (!segment) {
    throw notFound("转写分段不存在");
  }

  const job = db
    .select({ mediaFileId: transcriptJobs.mediaFileId })
    .from(transcriptJobs)
    .where(and(eq(transcriptJobs.id, segment.transcriptJobId), isNull(transcriptJobs.deletedAt)))
    .get();
  if (!job) {
    throw notFound("转写分段不存在");
  }

  const media = db
    .select({ projectId: mediaFiles.projectId })
    .from(mediaFiles)
    .where(and(eq(mediaFiles.id, job.mediaFileId), isNull(mediaFiles.deletedAt)))
    .get();
  if (!media) {
    throw notFound("转写分段不存在");
  }

  const project = db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, media.projectId), isNull(projects.deletedAt)))
    .get();
  if (!project) {
    throw notFound("转写分段不存在");
  }

  return segment;
}

export function startTranscriptJobPoller(logger: Logger) {
  const poll = () => {
    try {
      const runningJobs = db
        .select()
        .from(transcriptJobs)
        .where(and(eq(transcriptJobs.transport, "standard"), eq(transcriptJobs.status, "running"), isNull(transcriptJobs.deletedAt)))
        .all();

      for (const job of runningJobs) {
        if (pollingJobs.has(job.id)) {
          continue;
        }
        pollingJobs.add(job.id);
        void pollStandardJob(job, logger).finally(() => pollingJobs.delete(job.id));
      }
    } catch (error) {
      logger.error(error, "转写轮询失败");
    }
  };

  poll();
  const timer = setInterval(poll, 10_000);
  timer.unref();
  return timer;
}

async function pollStandardJob(job: TranscriptJobRow, logger: Logger) {
  if (!job.providerTaskId) {
    markJobFailed(job.id, "转写任务缺少 providerTaskId");
    return;
  }

  try {
    const settings = readEffectiveSettings();
    const provider = getActiveTranscriptProvider(job.provider);
    const creds = buildTranscriptCredentials(settings);
    logger.info({ jobId: job.id, providerTaskId: job.providerTaskId }, "standard transcription poll started");
    const result = await provider.query(creds, job.providerTaskId, "standard", logger);

    if (result.status === "running") {
      const hotwordCount = readHotwordCount(job.rawResultJson);
      db.update(transcriptJobs)
        .set({
          rawResultJson: buildRawResultJson(result.rawResult ?? null, hotwordCount),
          progressPercent: Math.max(job.progressPercent ?? 5, 15),
          progressMessage: "正在识别音频，请稍等",
          updatedAt: nowIso(),
        })
        .where(eq(transcriptJobs.id, job.id))
        .run();
      logger.info({ jobId: job.id, providerTaskId: job.providerTaskId }, "standard transcription still running");
      return;
    }

    if (result.status === "succeeded") {
      writeSegments(job.id, result.segments ?? []);
    }

    const hotwordCount = readHotwordCount(job.rawResultJson);
    db.update(transcriptJobs)
      .set({
        status: result.status,
        errorMessage: result.status === "failed" ? result.errorMessage ?? "转写失败" : null,
        rawResultJson: buildRawResultJson(result.rawResult ?? null, hotwordCount),
        progressPercent: 100,
        progressMessage: result.status === "failed" ? "转写失败" : "转写完成",
        finishedAt: nowIso(),
        updatedAt: nowIso(),
      })
      .where(eq(transcriptJobs.id, job.id))
      .run();
    logger.info({ jobId: job.id, status: result.status }, "standard transcription poll finished");
    if (result.status === "succeeded") {
      enqueueAutoSummary(job.id, logger);
      enqueueAutoObsidianSync(job.id, logger);
    }
  } catch (error) {
    logger.warn({ jobId: job.id, message: normalizeTranscriptionError(error) }, "standard transcription poll failed");
  }
}

export function collectGlobalHotwords(): string[] {
  return collectCommonDictionaryHotwords();
}

export function collectHotwords(dictionaryIds?: string[]): string[] {
  if (dictionaryIds && dictionaryIds.length > 0) {
    return collectHotwordsByDictionaryIds(dictionaryIds);
  }

  return collectCommonDictionaryHotwords();
}

export function collectCommonDictionaryHotwords(): string[] {
  const rows = db
    .select({
      word: dictEntries.pattern,
      createdAt: dictEntries.createdAt,
    })
    .from(dictEntries)
    .innerJoin(dictionaries, eq(dictEntries.dictId, dictionaries.id))
    .where(
      and(
        eq(dictionaries.scope, "global"),
        eq(dictionaries.kind, "common"),
        eq(dictionaries.enabled, true),
        eq(dictEntries.enabled, true)
      )
    )
    .orderBy(desc(dictEntries.createdAt))
    .all();

  const uniqueWords: string[] = [];
  const seen = new Set<string>();
  let filtered = 0;
  for (const row of rows) {
    const word = row.word.trim();
    if (!isValidHotword(word)) {
      filtered += 1;
      continue;
    }
    if (seen.has(word)) {
      continue;
    }
    seen.add(word);
    uniqueWords.push(word);
  }

  const clipped = Math.max(0, uniqueWords.length - maxHotwordCount);
  if (filtered > 0 || clipped > 0) {
    console.warn(
      `ASR 热词已过滤 ${filtered} 个不合规词，${clipped} 个超过 5000 上限的词未传入`
    );
  }

  return uniqueWords.slice(0, maxHotwordCount);
}

function collectHotwordsByDictionaryIds(dictionaryIds: string[]): string[] {
  const uniqueDictionaryIds = Array.from(new Set(dictionaryIds));
  if (uniqueDictionaryIds.length === 0) {
    return collectGlobalHotwords();
  }

  const rows = db
    .select({
      word: dictEntries.pattern,
      createdAt: dictEntries.createdAt,
    })
    .from(dictEntries)
    .innerJoin(dictionaries, eq(dictEntries.dictId, dictionaries.id))
    .where(and(inArray(dictionaries.id, uniqueDictionaryIds), eq(dictionaries.enabled, true), eq(dictEntries.enabled, true)))
    .orderBy(desc(dictEntries.createdAt))
    .all();

  return normalizeHotwordRows(rows);
}

function normalizeHotwordRows(rows: Array<{ word: string; createdAt: string }>) {
  const uniqueWords: string[] = [];
  const seen = new Set<string>();
  let filtered = 0;
  for (const row of rows) {
    const word = row.word.trim();
    if (!isValidHotword(word)) {
      filtered += 1;
      continue;
    }
    if (seen.has(word)) {
      continue;
    }
    seen.add(word);
    uniqueWords.push(word);
  }

  const clipped = Math.max(0, uniqueWords.length - maxHotwordCount);
  if (filtered > 0 || clipped > 0) {
    console.warn(`ASR 热词已过滤 ${filtered} 个不合规词，${clipped} 个超过 5000 上限的词未传入`);
  }

  return uniqueWords.slice(0, maxHotwordCount);
}

function isValidHotword(word: string) {
  const length = Array.from(word).length;
  return length > 0 && length <= maxHotwordLength && !hotwordPunctuationPattern.test(word);
}

function buildRawResultJson(providerResult: unknown, hotwordCount: number) {
  return JSON.stringify({
    metadata: { hotwordCount },
    providerResult,
  });
}

function readHotwordCount(rawResultJson: string | null) {
  if (!rawResultJson) {
    return 0;
  }
  try {
    const parsed = JSON.parse(rawResultJson) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return 0;
    }
    const metadata = (parsed as Record<string, unknown>).metadata;
    if (!metadata || typeof metadata !== "object") {
      return 0;
    }
    const value = (metadata as Record<string, unknown>).hotwordCount;
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeSegments(jobId: string, segments: TranscriptSegment[]) {
  db.delete(transcriptSegments).where(eq(transcriptSegments.transcriptJobId, jobId)).run();

  if (segments.length === 0) {
    return;
  }

  const timestamp = nowIso();
  db.insert(transcriptSegments)
    .values(
      segments.map((segment) => ({
        id: randomUUID(),
        transcriptJobId: jobId,
        idx: segment.idx,
        startMs: segment.startMs,
        endMs: segment.endMs,
        speakerId: segment.speakerId ?? null,
        originalText: segment.text,
        editedText: null,
        edited: false,
        updatedAt: timestamp,
      }))
    )
    .run();

  const job = db.select().from(transcriptJobs).where(eq(transcriptJobs.id, jobId)).get();
  if (job) {
    db.update(mediaFiles)
      .set({
        speakerSegmentsJson: JSON.stringify(
          segments.map((segment) => ({
            idx: segment.idx,
            startMs: segment.startMs,
            endMs: segment.endMs,
            speakerId: segment.speakerId ?? null,
          }))
        ),
        updatedAt: timestamp,
      })
      .where(eq(mediaFiles.id, job.mediaFileId))
      .run();
  }
}

function validateFlashInput(durationSec: number, sizeBytes: number) {
  const reasons = [];
  if (durationSec > flashMaxDurationSec) {
    reasons.push("极速转写仅支持 ≤90分钟 的 MP3");
  }
  if (sizeBytes > flashMaxBytes) {
    reasons.push("极速转写仅支持 ≤80MB 的 MP3");
  }

  if (reasons.length > 0) {
    throw badRequest(reasons.join("；"));
  }
}

function validateStandardInput(durationSec: number, sizeBytes: number) {
  if (durationSec >= standardMaxDurationSec) {
    throw badRequest("标准转写仅支持小于 5 小时的音频");
  }
  if (sizeBytes >= standardMaxBytes) {
    throw badRequest("标准转写仅支持小于 512MB 的音频");
  }
}

function markJobFailed(jobId: string, errorMessage: string) {
  db.update(transcriptJobs)
    .set({
      status: "failed",
      errorMessage,
      progressPercent: 100,
      progressMessage: "转写失败",
      finishedAt: nowIso(),
      updatedAt: nowIso(),
    })
    .where(eq(transcriptJobs.id, jobId))
    .run();
}

function normalizeTranscriptionError(error: unknown) {
  if (!(error instanceof Error)) {
    return "转写失败";
  }

  if (error.message.includes("401") || error.message.includes("403") || error.message.includes("凭证")) {
    return "凭证错误，请检查 ASR 设置";
  }

  if (error.message.includes("TOS") || error.message.includes("bucket") || error.message.includes("Bucket")) {
    return "音频上传 TOS 失败，请检查 TOS 桶配置";
  }

  return error.message;
}

export const __transcriptionTestInternals = {
  buildRawResultJson,
  extractNgramsWithPositions,
  filterContainedFrequentTermSubstrings,
  findReplaceRanges,
  formatSpeakerId,
  normalizeTranscriptionError,
  isAutoSummaryEnabled,
  parseChapters,
  reportAutoObsidianSyncFailure,
  readHotwordCount,
  shouldUseFrequentTermsAiFilter,
  validateFlashInput,
  validateStandardInput,
};
