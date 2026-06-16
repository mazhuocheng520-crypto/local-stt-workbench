import {
  useCallback,
  useDeferredValue,
  useEffect,
  lazy,
  useMemo,
  useRef,
  useState,
  Suspense,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import type {
  FrequentTerm,
  PromptTemplate,
  TranscriptChapter,
  TranscriptRevisionDiffItem,
  TranscriptRevision,
  TranscriptSegment,
  TranscriptRevisionMode,
  TranscriptSummaryResult,
  LlmProfile,
} from "@local-stt/shared";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  FileDown,
  Info,
  Keyboard,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ExternalServiceDisclosure } from "@/components/external-service-disclosure";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { QueryErrorState } from "@/components/query-error-state";
import { SimpleConfirmDialog } from "@/components/shared-dialogs";
import { useToast } from "@/lib/toast";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";
import { useStoredState } from "@/lib/use-stored-state";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  appTitle,
  formatRelativeTime,
  formatTransportName,
  formatJobStatusName,
  useDocumentTitle,
} from "./_shared";
import {
  buildPrecheckGuidance,
  chunkPendingTermInputs,
  deriveWorkbenchProgress,
  emptyPendingTermConfirmResult,
  findArticleChapterForSummaryChapter,
  getWorkbenchExportAvailability,
  mergePendingTermConfirmResults,
  shouldScrollToRevisionResult,
  type PendingTermConfirmResult,
  type RevisionStatusSnapshot,
} from "./job-helpers";
import { JobStatusBadge } from "@/components/job-status-badge";
import { TextToolbar, TextToolbarFrame, TextToolbarProvider } from "@/components/text-toolbar";
import { triggerBrowserDownload } from "@/lib/download";
import { notifyRevisionDone } from "@/lib/notification";
import { useDisplayMode } from "@/lib/display-mode-core";
import {
  apiUrl,
  applyRevision,
  batchReplaceJobTerm,
  cancelRevision,
  createFullRevision,
  createSegmentRevision,
  exportJobFile,
  estimateJobRevision,
  getJob,
  getJobSegments,
  getFrequentTerms,
  getObsidianConfig,
  listJobPendingActions,
  listProjectTerms,
  listJobRevisions,
  listLlmProfiles,
  updateSegmentMark,
  updateSegment,
  updateRevisionDiff,
  confirmPendingTermsToDictionary,
  createDictionaryEntry,
  listDictionaries,
  listProjectDictionaries,
  listProjectReferences,
  listReferenceMaterials,
  recordPendingAction,
  listPromptTemplates,
  acceptHallucinationSegment,
  rejectHallucinationSegment,
  regenerateHallucinationSegment,
  retryFailedRevisionBatches,
  setProjectDictionaries,
  setProjectReferences,
  syncJobToObsidian,
  type TranscriptExportOptions,
  type TranscriptExportFormat,
} from "@/lib/api";
import { toErrorToast } from "@/lib/error-messages";
import {
  formatProviderName,
  formatRevisionModeName,
  formatTimestamp,
  getDoubtSuggestedTerm,
  getDoubtTerm,
  getRevisionDiffItems,
  isRevisionArticleDiff,
  revisionToMarkdown,
  revisionToPlainText,
  segmentText,
  getVisibleDoubtItems,
  type PendingIgnoreInput,
  type PendingTermInput,
  buildInlineEditContext,
  fullRevisionModes,
} from "./job/shared";
import {
  JobFailureRecoveryPanel,
  PrecheckGuidanceDialog,
  TranscriptionProgressCard,
  WorkbenchProgressBar,
} from "./job/progress-cards";
import { ContinuousRevisionArticle } from "./job/article-view";
import { SegmentRevisionModeDialog, ShortcutsDialog } from "./job/dialogs";
import { ContinuousTranscriptView, SegmentRow } from "./job/segment-views";
import { WorkbenchSummaryCard } from "./job/summary-card";
import { ChapterStrip } from "./job/chapter-strip";
import {
  BatchReplaceDialog,
  FrequentTermEditDialog,
  FrequentTermsPanel,
  type BatchReplacePrompt,
  type FrequentTermEditPrompt,
  type FrequentTermOccurrence,
} from "./job/frequent-terms";
import { JobHotwordSnapshotPanel } from "./job/hotword-snapshot-panel";
import { RevisionContextSelector, type RevisionContextSelection } from "./job/revision-context-selector";
import { WaveformView } from "./job/waveform-view";

const RevisionEstimateDialog = lazy(() =>
  import("@/components/revision-ui").then((module) => ({ default: module.RevisionEstimateDialog }))
);







const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const fallbackPromptTemplates: PromptTemplate[] = fullRevisionModes.map((mode, index) => ({
  id:
    index === 0
      ? "11111111-1111-4111-8111-111111111111"
      : index === 1
        ? "22222222-2222-4222-8222-222222222222"
        : "33333333-3333-4333-8333-333333333333",
  name: mode.label,
  description: mode.description,
  content: "",
  isBuiltIn: true,
  createdAt: "",
  updatedAt: "",
}));

const parseStoredString = (raw: string) => raw;
const parseStoredBoolean = (raw: string) => raw === "true";
const parseStoredBooleanDefaultTrue = (raw: string) => raw !== "false";
const serializeStoredBoolean = (value: boolean) => (value ? "true" : "false");
const parseTranscriptViewMode = (raw: string): "segments" | "continuous" =>
  raw === "continuous" ? "continuous" : "segments";

type ContextMenuState = {
  x: number;
  y: number;
  segment: TranscriptSegment;
} | null;

type PendingActionKeyInput = {
  term: string;
  segmentId?: string;
  source: "frequent_term" | "doubt";
};

type CorrectionLearningPrompt = {
  from: string;
  to: string;
  remainingCount: number;
  sampleSegmentId: string;
};

type CorrectionLearningStat = {
  count: number;
  prompted: boolean;
};

const segmentBatchSize = 500;

function pendingItemKey(item: PendingActionKeyInput) {
  return `${item.source}:${item.term}:${item.segmentId ?? ""}`;
}

async function getJobSegmentsInBatches(jobId: string, onProgress: (loadedCount: number) => void) {
  const loaded: TranscriptSegment[] = [];
  let cursor: number | undefined;

  for (;;) {
    const batch = await getJobSegments(jobId, { cursor, limit: segmentBatchSize });
    loaded.push(...batch);
    onProgress(loaded.length);

    if (batch.length < segmentBatchSize) {
      return loaded;
    }

    const lastSegment = batch[batch.length - 1];
    if (!lastSegment || lastSegment.idx === cursor) {
      return loaded;
    }
    cursor = lastSegment.idx;
  }
}

function inferManualCorrectionPair(beforeText: string, afterText: string) {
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

function isLearnableCorrectionTerm(value: string) {
  const length = Array.from(value).length;
  return length >= 1 && length <= 10 && !/[\r\n]/.test(value) && !/^[\p{P}\p{S}\s]+$/u.test(value);
}

function correctionPairKey(pair: { from: string; to: string }) {
  return JSON.stringify([pair.from, pair.to]);
}

function correctionStatsStorageKey(jobId: string) {
  return `workbench.correctionStats.${jobId}`;
}

function readCorrectionStats(jobId: string) {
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

function writeCorrectionStats(jobId: string, stats: Map<string, CorrectionLearningStat>) {
  const value: Record<string, CorrectionLearningStat> = {};
  for (const [key, stat] of stats) {
    value[key] = { count: stat.count, prompted: stat.prompted };
  }
  safeWriteStorage(correctionStatsStorageKey(jobId), JSON.stringify(value));
}

function getRemainingCorrectionOccurrences(segments: TranscriptSegment[], from: string, excludeSegmentId: string) {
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

function formatPendingTermConfirmMessage(result: PendingTermConfirmResult) {
  const total = result.items.length;
  const parts = [`已确认 ${total} 个`];
  if (result.created > 0) {
    parts.push(`新入库 ${result.created} 个`);
  }
  if (result.skipped > 0) {
    parts.push(`已存在 ${result.skipped} 个`);
  }
  if (result.updated > 0) {
    parts.push(`更新 ${result.updated} 个`);
  }
  if (result.replacementMisses?.length) {
    parts.push(`${result.replacementMisses.length} 个未自动改原文`);
  }
  return parts.join("，");
}

function resolveReplacementRange(current: string, term: string, start: number, end: number) {
  if (current.slice(start, end) === term) {
    return { start, end };
  }

  const relocatedStart = current.indexOf(term);
  if (relocatedStart < 0) {
    return null;
  }
  const nextStart = current.indexOf(term, relocatedStart + term.length);
  if (nextStart >= 0) {
    return null;
  }
  return { start: relocatedStart, end: relocatedStart + term.length };
}

type SummaryTermInput = {
  dictionaryId: string;
  term: string;
  explanation: string;
  key: string;
};

type PrecheckGuidanceRequest = {
  mode: TranscriptRevisionMode;
  confirm: boolean;
  templateId?: string;
};

type EstimateRequest = {
  mode: TranscriptRevisionMode;
  confirm: boolean;
  templateId?: string;
  profileId?: string | null;
  context?: RevisionContextSelection;
};

function getRevisionCreatedAtValue(revision: TranscriptRevision) {
  const value = Date.parse(revision.createdAt);
  return Number.isFinite(value) ? value : 0;
}

function formatRevisionCost(revision: TranscriptRevision) {
  const value = revision.finalCost ?? 0;
  const symbol = inferRevisionCostCurrency(revision) === "USD" ? "$" : "¥";
  return `${symbol}${value.toFixed(value >= 1 ? 2 : 4).replace(/\.?0+$/, "")}`;
}

function inferRevisionCostCurrency(revision: TranscriptRevision) {
  const provider = revision.provider.toLowerCase();
  const model = revision.model.toLowerCase();
  return provider === "volcengine" || model.includes("doubao") ? "CNY" : "USD";
}

function RevisionHistoryStatusBadge({ status }: { status: string }) {
  if (status === "succeeded" || status === "failed" || status === "running" || status === "pending") {
    return <JobStatusBadge status={status} />;
  }
  return <Badge variant="secondary">{formatJobStatusName(status)}</Badge>;
}

export function JobPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const displayMode = useDisplayMode();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const aiRevisionSectionRef = useRef<HTMLElement | null>(null);
  const frequentPanelContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const lastAutoScrollIndex = useRef(-1);
  const autoScrollPausedUntil = useRef(0);
  const autoConfirmedTermKeysRef = useRef(new Set<string>());
  const previousRevisionStatusesRef = useRef<RevisionStatusSnapshot[]>([]);
  const handledRevisionDoneIdRef = useRef<string | null>(null);
  const sseActiveRevisionIdRef = useRef<string | null>(null);
  const sseRetryCountRef = useRef(0);
  const jobNameRef = useRef("AI 整理任务");
  const autoOpenedPrecheckJobIdRef = useRef<string | null>(null);
  const correctionStatsRef = useRef(new Map<string, CorrectionLearningStat>());
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<(typeof playbackRates)[number]>(() => readPlaybackRatePreference());
  const [volume, setVolume] = useState(() => readVolumePreference());
  const [focusedSegmentId, setFocusedSegmentId] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const { toast } = useToast();
  const [estimateOpen, setEstimateOpen] = useState(false);
  const [hotwordSnapshotOpen, setHotwordSnapshotOpen] = useState(false);
  const [pendingRevisionMode, setPendingRevisionMode] = useState<TranscriptRevisionMode>("polished");
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  const [selectedAiMode, setSelectedAiMode] = useState<TranscriptRevisionMode>("polished");
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [selectedLlmProfileId, setSelectedLlmProfileId] = useStoredState(
    "workbench.lastUsedProfileId",
    "",
    parseStoredString
  );
  const [segmentRevisionTarget, setSegmentRevisionTarget] = useState<string | null>(null);
  const [frequentPanelOpen, setFrequentPanelOpen] = useStoredState(
    "workbench.reviewQueueOpen",
    false,
    parseStoredBoolean,
    serializeStoredBoolean
  );
  const [frequentThreshold, setFrequentThreshold] = useState(8);
  const [frequentAiFilterEnabled, setFrequentAiFilterEnabled] = useState(false);
  const [activeFrequentTerm, setActiveFrequentTerm] = useState<FrequentTerm | null>(null);
  const [batchReplacePrompt, setBatchReplacePrompt] = useState<BatchReplacePrompt>(null);
  const [correctionPrompt, setCorrectionPrompt] = useState<CorrectionLearningPrompt | null>(null);
  const [applyRevisionConfirm, setApplyRevisionConfirm] = useState<{ revision: TranscriptRevision; changedCount: number } | null>(null);
  const [frequentTermEditPrompt, setFrequentTermEditPrompt] = useState<FrequentTermEditPrompt>(null);
  const [precheckGuidanceRequest, setPrecheckGuidanceRequest] = useState<PrecheckGuidanceRequest | null>(null);
  const [frequentPanelHighlightSeq, setFrequentPanelHighlightSeq] = useState(0);
  const [mobilePane, setMobilePane] = useState<"text" | "pending">("text");
  const [playerDetailsOpen, setPlayerDetailsOpen] = useStoredState(
    "workbench.playerDetailsOpen",
    false,
    parseStoredBoolean,
    serializeStoredBoolean
  );
  const [playerAutoCompact, setPlayerAutoCompact] = useState(false);
  const [ignoredPendingKeys, setIgnoredPendingKeys] = useState<string[]>([]);
  const [addedTermSet, setAddedTermSet] = useState<Set<string>>(() => new Set());
  const [targetDictionaryId, setTargetDictionaryId] = useState("");
  const [selectedReferenceDictionaryIds, setSelectedReferenceDictionaryIds] = useState<string[]>([]);
  const [selectedReferenceMaterialIds, setSelectedReferenceMaterialIds] = useState<string[]>([]);
  const [transcriptViewMode, setTranscriptViewMode] = useStoredState<"segments" | "continuous">(
    "workbench.transcriptViewMode",
    "continuous",
    parseTranscriptViewMode
  );
  const [showProjectTermMarks, setShowProjectTermMarks] = useStoredState(
    "workbench.showProjectTermMarks",
    true,
    parseStoredBooleanDefaultTrue,
    serializeStoredBoolean
  );
  const [exportPreference, setExportPreference] = useState<ExportPreference>(() => readExportPreference());
  const [segmentsLoadedCount, setSegmentsLoadedCount] = useState(0);

  const jobQuery = useQuery({
    queryKey: ["job", id],
    queryFn: () => getJob(id!),
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data?.status === "running" ? 3000 : false),
  });
  useDocumentTitle(jobQuery.data?.mediaName ? `${jobQuery.data.mediaName} · ${appTitle}` : `工作台 · ${appTitle}`);
  const segmentsQuery = useQuery({
    queryKey: ["job", id, "segments"],
    queryFn: () => {
      setSegmentsLoadedCount(0);
      return jobQuery.data?.status === "succeeded"
        ? getJobSegmentsInBatches(id!, setSegmentsLoadedCount)
        : getJobSegments(id!);
    },
    enabled: Boolean(id) && Boolean(jobQuery.data),
  });
  const revisionsQuery = useQuery({
    queryKey: ["job", id, "revisions"],
    queryFn: () => listJobRevisions(id!),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      sseActiveRevisionIdRef.current
        ? false
        : query.state.data?.some((revision) => revision.status === "pending" || revision.status === "running")
          ? 2000
          : false,
  });
  const pendingActionsQuery = useQuery({
    queryKey: ["job", id, "pending-actions"],
    queryFn: () => listJobPendingActions(id!),
    enabled: Boolean(id),
  });
  const frequentTermsQuery = useQuery({
    queryKey: ["job", id, "frequent-terms", frequentThreshold, frequentAiFilterEnabled],
    queryFn: () => getFrequentTerms(id!, frequentThreshold, { aiFilter: frequentAiFilterEnabled }),
    enabled: Boolean(id) && jobQuery.data?.status === "succeeded" && frequentPanelOpen,
  });
  const projectTermsQuery = useQuery({
    queryKey: ["project", jobQuery.data?.projectId, "terms", "marks"],
    queryFn: () => listProjectTerms(jobQuery.data!.projectId!, { enabled: true, size: 1000 }),
    enabled: Boolean(jobQuery.data?.projectId) && jobQuery.data?.status === "succeeded",
  });
  const professionalDictionariesQuery = useQuery({
    queryKey: ["dictionaries", "professional", "job"],
    queryFn: () => listDictionaries({ scope: "global", kind: "professional" }),
    enabled: jobQuery.data?.status === "succeeded",
  });
  const commonDictionariesQuery = useQuery({
    queryKey: ["dictionaries", "common", "job"],
    queryFn: () => listDictionaries({ scope: "global", kind: "common" }),
    enabled: jobQuery.data?.status === "succeeded",
  });
  const projectDictionariesQuery = useQuery({
    queryKey: ["project", jobQuery.data?.projectId, "dictionaries"],
    queryFn: () => listProjectDictionaries(jobQuery.data!.projectId!),
    enabled: Boolean(jobQuery.data?.projectId) && jobQuery.data?.status === "succeeded",
  });
  const referenceMaterialsQuery = useQuery({
    queryKey: ["reference-materials", "job"],
    queryFn: () => listReferenceMaterials(),
    enabled: jobQuery.data?.status === "succeeded",
  });
  const projectReferencesQuery = useQuery({
    queryKey: ["project", jobQuery.data?.projectId, "references"],
    queryFn: () => listProjectReferences(jobQuery.data!.projectId!),
    enabled: Boolean(jobQuery.data?.projectId) && jobQuery.data?.status === "succeeded",
  });
  const promptTemplatesQuery = useQuery({
    queryKey: ["prompt-templates"],
    queryFn: listPromptTemplates,
    enabled: jobQuery.data?.status === "succeeded",
  });
  const llmProfilesQuery = useQuery({
    queryKey: ["llm-profiles"],
    queryFn: listLlmProfiles,
    enabled: jobQuery.data?.status === "succeeded",
  });
  const obsidianConfigQuery = useQuery({
    queryKey: ["obsidian-config"],
    queryFn: getObsidianConfig,
    enabled: jobQuery.data?.status === "succeeded",
  });

  const segments = useMemo(() => segmentsQuery.data ?? [], [segmentsQuery.data]);
  useEffect(() => {
    setSegmentsLoadedCount(0);
  }, [id]);
  const projectTermMarks = useMemo(() => projectTermsQuery.data?.items ?? [], [projectTermsQuery.data]);
  const llmProfiles = useMemo(() => llmProfilesQuery.data ?? [], [llmProfilesQuery.data]);
  const revisions = useMemo(() => revisionsQuery.data ?? [], [revisionsQuery.data]);
  useEffect(() => {
    setSelectedRevisionId(null);
  }, [id]);
  useEffect(() => {
    jobNameRef.current = jobQuery.data?.mediaName ?? "AI 整理任务";
  }, [jobQuery.data?.mediaName]);
  const defaultLlmProfile = llmProfiles.find((profile) => profile.isDefault) ?? null;
  const selectedLlmProfile = llmProfiles.find((profile) => profile.id === selectedLlmProfileId) ?? null;
  const selectedLlmProfileLabel = selectedLlmProfile
    ? formatLlmProfileOption(selectedLlmProfile)
    : `默认：${defaultLlmProfile ? formatLlmProfileOption(defaultLlmProfile) : "设置页默认服务"}`;
  const revisionsByMode = useMemo(() => {
    const map = new Map<TranscriptRevisionMode, TranscriptRevision>();
    for (const revision of revisions) {
      const current = map.get(revision.mode);
      if (!current || getRevisionCreatedAtValue(revision) > getRevisionCreatedAtValue(current)) {
        map.set(revision.mode, revision);
      }
    }
    return map;
  }, [revisions]);
  const currentModeRevisions = useMemo(
    () =>
      revisions
        .filter((revision) => revision.mode === selectedAiMode)
        .sort((a, b) => getRevisionCreatedAtValue(b) - getRevisionCreatedAtValue(a)),
    [revisions, selectedAiMode]
  );
  const runningModeRevision = currentModeRevisions.find((revision) => revision.status === "pending" || revision.status === "running") ?? null;
  const latestModeRevision = currentModeRevisions[0] ?? null;
  const manuallySelectedRevision =
    selectedRevisionId === null ? null : currentModeRevisions.find((revision) => revision.id === selectedRevisionId) ?? null;
  const selectedRevision = runningModeRevision ?? manuallySelectedRevision ?? latestModeRevision;
  const effectiveSelectedRevisionId = selectedRevision?.id ?? null;
  const selectedRevisionStatus = selectedRevision?.status ?? null;
  const revisionHistoryDisabled = Boolean(runningModeRevision);
  const hasManualHistoricalSelection =
    Boolean(selectedRevisionId) && Boolean(manuallySelectedRevision) && manuallySelectedRevision?.id !== latestModeRevision?.id;
  const hasNewerRevisionWhileViewingHistory =
    hasManualHistoricalSelection &&
    Boolean(latestModeRevision) &&
    getRevisionCreatedAtValue(latestModeRevision!) > getRevisionCreatedAtValue(manuallySelectedRevision!);
  const summaryRevision = revisionsByMode.get("summary") ?? null;
  const doubtRevision = revisionsByMode.get("doubts") ?? null;
  const summaryResult = (summaryRevision?.contentJson ?? summaryRevision?.resultJson ?? null) as TranscriptSummaryResult | null;
  const frequentTermsResult = frequentTermsQuery.data ?? null;
  const frequentTerms = useMemo(() => frequentTermsResult?.items ?? [], [frequentTermsResult]);
  useEffect(() => {
    setIgnoredPendingKeys([]);
    correctionStatsRef.current = id ? readCorrectionStats(id) : new Map<string, CorrectionLearningStat>();
    setCorrectionPrompt(null);
  }, [id]);
  const postCheckRevision = useMemo(
    () =>
      revisions.find(
        (revision) =>
          revision.mode !== "doubts" &&
          revision.status === "succeeded" &&
          (revision.hallucinationSegments?.length ?? 0) > 0
      ) ??
      revisions.find((revision) => revision.mode !== "doubts" && revision.status === "succeeded") ??
      null,
    [revisions]
  );
  const latestPolishedRevision = useMemo(
    () =>
      [...revisions]
        .filter((revision) => revision.mode === "polished" && revision.status === "succeeded")
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null,
    [revisions]
  );
  const latestPolishedArticleDiff =
    latestPolishedRevision && isRevisionArticleDiff(latestPolishedRevision.diff) ? latestPolishedRevision.diff : null;
  const hasSucceededContentRevision = revisions.some(
    (revision) => revision.mode !== "doubts" && revision.status === "succeeded"
  );

  useEffect(() => {
    if (!id || !effectiveSelectedRevisionId || (selectedRevisionStatus !== "pending" && selectedRevisionStatus !== "running")) {
      return;
    }

    let cancelled = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const revisionId = effectiveSelectedRevisionId;
    sseActiveRevisionIdRef.current = revisionId;
    sseRetryCountRef.current = 0;

    const upsertRevision = (revision: TranscriptRevision) => {
      if (cancelled) {
        return;
      }
      queryClient.setQueryData<TranscriptRevision[]>(["job", id, "revisions"], (current) => {
        const rows = current ?? [];
        if (rows.some((item) => item.id === revision.id)) {
          return rows.map((item) => (item.id === revision.id ? revision : item));
        }
        return [revision, ...rows];
      });
    };

    const connect = () => {
      if (cancelled) {
        return;
      }
      source?.close();
      source = new EventSource(apiUrl(`/api/revisions/${revisionId}/events`));
      source.addEventListener("revision", (event) => {
        if (cancelled) {
          return;
        }
        sseRetryCountRef.current = 0;
        upsertRevision(JSON.parse(event.data) as TranscriptRevision);
      });
      source.addEventListener("done", (event) => {
        if (cancelled) {
          return;
        }
        const revision = JSON.parse(event.data) as TranscriptRevision;
        upsertRevision(revision);
        if (revision.status === "succeeded" || revision.status === "partial_failure" || revision.status === "failed") {
          notifyRevisionDone({
            jobName: jobNameRef.current,
            status: revision.status,
            jobUrl: window.location.href,
          });
        }
        if (sseActiveRevisionIdRef.current === revisionId) {
          sseActiveRevisionIdRef.current = null;
        }
        source?.close();
        void queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
      });
      source.onerror = () => {
        if (cancelled) {
          return;
        }
        source?.close();
        if (sseRetryCountRef.current >= 1) {
          if (sseActiveRevisionIdRef.current === revisionId) {
            sseActiveRevisionIdRef.current = null;
          }
          void queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
          return;
        }
        sseRetryCountRef.current += 1;
        reconnectTimer = setTimeout(connect, 1_000);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (sseActiveRevisionIdRef.current === revisionId) {
        sseActiveRevisionIdRef.current = null;
      }
      source?.close();
    };
  }, [id, queryClient, effectiveSelectedRevisionId, selectedRevisionStatus]);

  useEffect(() => {
    const currentRevisions = revisionsQuery.data ?? [];
    const nextStatuses = currentRevisions.map((revision) => ({
      id: revision.id,
      mode: revision.mode,
      status: revision.status,
    }));
    const previousStatuses = previousRevisionStatusesRef.current;
    const completedRevision = currentRevisions.find(
      (revision) =>
        revision.mode === selectedAiMode &&
        revision.status === "succeeded" &&
        previousStatuses.some(
          (previous) =>
            previous.id === revision.id &&
            previous.mode === revision.mode &&
            (previous.status === "pending" || previous.status === "running")
        )
    );

    if (completedRevision && handledRevisionDoneIdRef.current !== completedRevision.id) {
      handledRevisionDoneIdRef.current = completedRevision.id;
      if (completedRevision.mode === "summary") {
        toast({ tone: "success", message: "全文总结已完成" });
      } else if (shouldScrollToRevisionResult(previousStatuses, nextStatuses, completedRevision.mode)) {
        aiRevisionSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        toast({ tone: "success", message: "AI 整理完成，已为您滚动到结果区" });
      }
    }

    previousRevisionStatusesRef.current = nextStatuses;
  }, [revisionsQuery.data, selectedAiMode, toast]);

  const deferredSegments = useDeferredValue(segments);
  const editedCount = useMemo(() => segments.filter((segment) => segment.edited).length, [segments]);
  const markedSegments = useMemo(() => deferredSegments.filter((segment) => segment.isMarked), [deferredSegments]);
  const hasExportableAiDraft = useMemo(
    () => revisions.some((revision) => revision.status === "succeeded" && revision.mode !== "summary" && revision.mode !== "doubts"),
    [revisions]
  );
  const exportAvailability = useMemo(
    () =>
      getWorkbenchExportAvailability({
        formatCount: exportPreference.formats.length,
        segmentCount: segments.length,
        markedCount: markedSegments.length,
        hasSummary: Boolean(summaryResult || summaryRevision?.status === "succeeded"),
        hasAiDraft: hasExportableAiDraft,
        includeSummary: exportPreference.options.includeSummary,
        includeAiDraft: exportPreference.options.includeAiDraft,
        includeOriginalSegments: exportPreference.options.includeOriginalSegments,
        includeHighlights: exportPreference.options.includeHighlights,
        highlightsOnly: exportPreference.options.highlightsOnly,
      }),
    [
      exportPreference.formats.length,
      exportPreference.options.highlightsOnly,
      exportPreference.options.includeAiDraft,
      exportPreference.options.includeHighlights,
      exportPreference.options.includeOriginalSegments,
      exportPreference.options.includeSummary,
      hasExportableAiDraft,
      markedSegments.length,
      segments.length,
      summaryResult,
      summaryRevision?.status,
    ]
  );
  const activeSegmentIndex = useMemo(
    () => findActiveSegmentIndex(deferredSegments, currentTimeMs),
    [deferredSegments, currentTimeMs]
  );
  const activeSegment = activeSegmentIndex >= 0 ? deferredSegments[activeSegmentIndex] : null;
  const previousSegment = activeSegmentIndex > 0 ? deferredSegments[activeSegmentIndex - 1] : null;
  const nextSegment =
    activeSegmentIndex >= 0 && activeSegmentIndex < deferredSegments.length - 1
      ? deferredSegments[activeSegmentIndex + 1]
      : null;
  const chapters = useMemo(
    () => normalizeChapters(summaryResult?.chapters ?? jobQuery.data?.chapters ?? [], deferredSegments),
    [deferredSegments, jobQuery.data?.chapters, summaryResult?.chapters]
  );
  const originalTranscriptText = useMemo(
    () => deferredSegments.map((segment) => segmentText(segment)).join("\n\n"),
    [deferredSegments]
  );

  const rowVirtualizer = useVirtualizer({
    count: deferredSegments.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 112,
    overscan: 10,
  });

  const updateSegmentCache = useCallback(
    (updated: TranscriptSegment) => {
      queryClient.setQueryData<TranscriptSegment[]>(["job", id, "segments"], (old) =>
        old?.map((segment) => (segment.id === updated.id ? updated : segment)) ?? old
      );
    },
    [id, queryClient]
  );

  const updateSegmentCaches = useCallback(
    (updatedSegments: TranscriptSegment[]) => {
      const map = new Map(updatedSegments.map((segment) => [segment.id, segment]));
      queryClient.setQueryData<TranscriptSegment[]>(["job", id, "segments"], (old) =>
        old?.map((segment) => map.get(segment.id) ?? segment) ?? old
      );
    },
    [id, queryClient]
  );

  const resetMutation = useMutation({
    mutationFn: (segment: TranscriptSegment) => updateSegment(segment.id, null),
    onSuccess: (updated) => updateSegmentCache(updated),
  });

  const batchReplaceMutation = useMutation({
    mutationFn: (input: { from: string; to: string }) => batchReplaceJobTerm(id!, input.from, input.to),
    onSuccess: async (result) => {
      updateSegmentCaches(result.segments);
      setBatchReplacePrompt(null);
      setActiveFrequentTerm(null);
      toast({ tone: "success", message: `已批量替换 ${result.updatedCount} 段` });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
    },
    onError: (error) => toast(toErrorToast(error, "批量替换失败")),
  });

  const termReplaceMutation = useMutation({
    mutationFn: async (prompt: NonNullable<FrequentTermEditPrompt>) => {
      if (prompt.source === "frequent_term" && prompt.scope === "all") {
        return {
          kind: "all" as const,
          result: await batchReplaceJobTerm(id!, prompt.term.term, prompt.replacement),
          prompt,
          replacement: prompt.replacement,
        };
      }

      const segmentId = prompt.source === "frequent_term" ? prompt.occurrence.segmentId : prompt.segmentId;
      const segment = segments.find((item) => item.id === segmentId);
      if (!segment) {
        throw new Error("找不到对应分段");
      }
      const current = segmentText(segment);
      const termStart = prompt.source === "frequent_term" ? prompt.occurrence.termStart : prompt.termStart;
      const termEnd = prompt.source === "frequent_term" ? prompt.occurrence.termEnd : prompt.termEnd;
      const targetTerm = prompt.source === "frequent_term" ? prompt.term.term : prompt.term;
      const range = resolveReplacementRange(current, targetTerm, termStart, termEnd);
      if (!range) {
        throw new Error("当前分段内容已变化，请重新定位后再替换");
      }
      const before = current.slice(0, range.start);
      const after = current.slice(range.end);
      const nextText = `${before}${prompt.replacement}${after}`;
      return {
        kind: "current" as const,
        updated: await updateSegment(segment.id, nextText),
        beforeText: current,
        afterText: nextText,
        prompt,
        replacement: prompt.replacement,
      };
    },
    onSuccess: async (payload) => {
      setFrequentTermEditPrompt(null);
      if (payload.kind === "all") {
        updateSegmentCaches(payload.result.segments);
        setActiveFrequentTerm(null);
        toast({ tone: "success", message: `已全部替换 ${payload.result.updatedCount} 段` });
        await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
        return;
      }

      const { updated, prompt } = payload;
      updateSegmentCache(updated);
      if (prompt.source === "frequent_term") {
        setActiveFrequentTerm(prompt.term);
      } else if (id) {
        const key = pendingItemKey({ source: "doubt", term: prompt.term, segmentId: prompt.segmentId });
        setIgnoredPendingKeys((current) => (current.includes(key) ? current : [...current, key]));
        await recordPendingAction(id, {
          action: "ignore",
          source: "doubt",
          term: prompt.term,
          segmentId: prompt.segmentId,
        });
      }
      toast({ tone: "success", message: prompt.source === "doubt" ? "已改写当前分段" : "已替换当前热词" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
      if (prompt.source === "doubt") {
        await queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] });
      }
    },
    onError: (error) => toast(toErrorToast(error, "替换待确认项失败")),
  });

  const confirmPendingTerms = useCallback(
    async (items: PendingTermInput[]): Promise<PendingTermConfirmResult> => {
      if (items.length === 0) {
        return emptyPendingTermConfirmResult(items);
      }
      if (!id) {
        throw new Error("找不到当前任务");
      }

      const results: PendingTermConfirmResult[] = [];
      for (const chunk of chunkPendingTermInputs(items)) {
        results.push(await confirmPendingTermsToDictionary(id, chunk));
      }
      return mergePendingTermConfirmResults(items, results);
    },
    [id]
  );

  const confirmPendingTermMutation = useMutation({
    mutationFn: async (input: PendingTermInput) => confirmPendingTerms([input]),
    onSuccess: (result) => {
      if (result.updatedSegments?.length) {
        updateSegmentCaches(result.updatedSegments);
      }
      setIgnoredPendingKeys((current) => {
        const next = new Set(current);
        for (const item of result.items) {
          next.add(pendingItemKey(item));
        }
        return Array.from(next);
      });
      toast({ tone: "success", message: formatPendingTermConfirmMessage(result) });
      void queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
      void queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] });
    },
    onError: (error) => toast(toErrorToast(error, "确认入库失败")),
  });

  const addSummaryTermMutation = useMutation({
    mutationFn: async (input: SummaryTermInput) => {
      await createDictionaryEntry(input.dictionaryId, {
        pattern: input.term,
        replacement: input.term,
        matchType: "exact",
        enabled: true,
        note: input.explanation,
      });
      return input;
    },
    onSuccess: async (input) => {
      setAddedTermSet((current) => {
        const next = new Set(current);
        next.add(input.key);
        return next;
      });
      toast({ tone: "success", message: "已入库" });
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
    onError: (error) => toast(toErrorToast(error, "术语入库失败")),
  });

  const confirmPendingTermsInBatch = useCallback(
    async (items: PendingTermInput[]) => {
      if (items.length === 0) {
        return;
      }
      const result = await confirmPendingTerms(items);
      if (result.updatedSegments?.length) {
        updateSegmentCaches(result.updatedSegments);
      }
      setIgnoredPendingKeys((current) => {
        const next = new Set(current);
        for (const item of result.items) {
          next.add(pendingItemKey(item));
        }
        return Array.from(next);
      });
      toast({ tone: "success", message: formatPendingTermConfirmMessage(result) });
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] });
    },
    [confirmPendingTerms, id, queryClient, toast, updateSegmentCaches]
  );

  const correctionLearningMutation = useMutation({
    mutationFn: async (prompt: CorrectionLearningPrompt) => {
      if (!id) {
        throw new Error("找不到当前任务");
      }

      let dictionaryResult: PendingTermConfirmResult | null = null;
      let dictionaryError: unknown = null;
      if (targetDictionaryId) {
        try {
          dictionaryResult = await confirmPendingTerms([
            {
              term: prompt.from,
              dictionaryTerm: prompt.to,
              replacement: { from: prompt.from, to: prompt.to },
              dictionaryId: targetDictionaryId,
              segmentId: prompt.sampleSegmentId,
              source: "frequent_term",
            },
          ]);
        } catch (error) {
          dictionaryError = error;
        }
      }

      const replaceResult = await batchReplaceJobTerm(id, prompt.from, prompt.to);
      return { dictionaryError, dictionaryResult, prompt, replaceResult };
    },
    onSuccess: async ({ dictionaryError, dictionaryResult, replaceResult }) => {
      if (dictionaryResult?.updatedSegments?.length) {
        updateSegmentCaches(dictionaryResult.updatedSegments);
      }
      updateSegmentCaches(replaceResult.segments);
      setCorrectionPrompt(null);

      const updatedCount = replaceResult.updatedCount + (dictionaryResult?.updatedSegments?.length ?? 0);
      toast({
        tone: "success",
        message: dictionaryResult ? `已全部替换 ${updatedCount} 段，并已确认入库` : `已全部替换 ${updatedCount} 段`,
      });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
      if (dictionaryResult) {
        await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
        await queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] });
      }
      if (dictionaryError) {
        toast(toErrorToast(dictionaryError, "替换已完成，入库失败"));
      }
    },
    onError: (error) => toast(toErrorToast(error, "全部替换失败")),
  });

  const handleSegmentSaved = useCallback(
    (updated: TranscriptSegment, beforeText?: string, afterText?: string) => {
      updateSegmentCache(updated);
      const shouldUseFrequentTermReplacement = Boolean(
        activeFrequentTerm && beforeText?.includes(activeFrequentTerm.term)
      );

      if (beforeText && afterText && !shouldUseFrequentTermReplacement && !batchReplacePrompt && !correctionPrompt) {
        const correctionPair = inferManualCorrectionPair(beforeText, afterText);
        if (correctionPair) {
          const key = correctionPairKey(correctionPair);
          const currentStat = correctionStatsRef.current.get(key) ?? { count: 0, prompted: false };
          const nextStat = { ...currentStat, count: currentStat.count + 1 };

          if (nextStat.count >= 2 && !nextStat.prompted && !correctionPrompt) {
            const remaining = getRemainingCorrectionOccurrences(segments, correctionPair.from, updated.id);
            if (remaining.remainingCount > 0 && remaining.sampleSegmentId) {
              nextStat.prompted = true;
              setCorrectionPrompt({
                from: correctionPair.from,
                to: correctionPair.to,
                remainingCount: remaining.remainingCount,
                sampleSegmentId: remaining.sampleSegmentId,
              });
            }
          }

          correctionStatsRef.current.set(key, nextStat);
          if (id) {
            writeCorrectionStats(id, correctionStatsRef.current);
          }
        }
      }

      if (!activeFrequentTerm || !beforeText || !afterText) {
        return;
      }
      if (!beforeText.includes(activeFrequentTerm.term)) {
        return;
      }
      const replacement = inferReplacement(beforeText, afterText, activeFrequentTerm.term);
      if (!replacement || replacement === activeFrequentTerm.term) {
        return;
      }
      const remainingCount = Math.max(0, frequentTerms.find((item) => item.term === activeFrequentTerm.term)?.count ?? 0);
      if (remainingCount > 1 && !batchReplacePrompt && !correctionPrompt) {
        setBatchReplacePrompt({
          from: activeFrequentTerm.term,
          to: replacement,
          remainingCount: remainingCount - 1,
        });
      }
    },
    [activeFrequentTerm, batchReplacePrompt, correctionPrompt, frequentTerms, id, segments, updateSegmentCache]
  );

  const exportSelectedMutation = useMutation({
    mutationFn: async (preference: ExportPreference) =>
      Promise.all(preference.formats.map((format) => exportJobFile(id!, format, preference.options))),
    onMutate: (preference) => {
      toast({ tone: "info", message: `正在导出 ${preference.formats.length} 个文件，通常 30 秒内开始下载。` });
    },
    onSuccess: (files) => {
      for (const file of files) {
        triggerBrowserDownload(file.blob, file.filename);
      }
      toast({ tone: "success", message: "已按偏好开始导出" });
    },
    onError: (error) => toast(toErrorToast(error, "导出失败")),
  });

  const obsidianSyncMutation = useMutation({
    mutationFn: () => syncJobToObsidian(id!),
    onMutate: () => {
      toast({ tone: "info", message: "正在同步到本地笔记软件，通常 30 秒内完成。" });
    },
    onSuccess: (result) => {
      toast({ tone: "success", message: `已同步到 Obsidian：${result.path}` });
    },
    onError: (error) => {
      toast(toErrorToast(error, "同步到 Obsidian 失败"));
    },
  });

  const estimateMutation = useMutation({
    mutationFn: (request: EstimateRequest) => estimateJobRevision(id!, request.mode, request.profileId, request.context),
    onMutate: () => toast({ tone: "info", message: "正在估算 AI 整理费用，通常几秒内完成。" }),
    onSuccess: (_estimate, request) => {
      if (request.confirm) {
        setPendingTemplateId(request.templateId ?? null);
        setEstimateOpen(true);
        toast({ tone: "success", message: "费用估算完成，请确认是否开始。" });
      }
    },
    onError: (error) => toast(toErrorToast(error, "AI 校对估算失败")),
  });

  const fullRevisionMutation = useMutation({
    mutationFn: (input: { mode: TranscriptRevisionMode; templateId?: string; profileId?: string | null; context?: RevisionContextSelection }) =>
      createFullRevision(id!, input.mode, input.templateId, input.profileId, input.context),
    onMutate: () => toast({ tone: "info", message: "正在创建 AI 整理任务，完成后会自动刷新。" }),
    onSuccess: async () => {
      setEstimateOpen(false);
      toast({ tone: "info", message: "AI 整理中，通常约 30 秒，长音频会更久。完成后会自动显示对比。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 校对创建失败")),
  });

  const precheckRevisionMutation = useMutation({
    mutationFn: () =>
      createFullRevision(id!, "doubts", undefined, selectedLlmProfileId || null, {
        dictionaryIds: selectedReferenceDictionaryIds,
        referenceIds: selectedReferenceMaterialIds,
      }),
    onMutate: () => toast({ tone: "info", message: "正在生成前置词组核对，请稍等。" }),
    onSuccess: async () => {
      setFrequentPanelOpen(true);
      toast({ tone: "info", message: "前置词组核对已开始，完成后请处理待确认项。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "前置词组核对失败")),
  });

  const projectDictionarySelectionMutation = useMutation({
    mutationFn: (dictionaryIds: string[]) => setProjectDictionaries(jobQuery.data!.projectId!, dictionaryIds),
    onSuccess: async (items) => {
      setSelectedReferenceDictionaryIds(items.map((item) => item.id));
      await queryClient.invalidateQueries({ queryKey: ["project", jobQuery.data?.projectId, "dictionaries"] });
    },
    onError: (error) => toast(toErrorToast(error, "保存参考词库失败")),
  });

  const projectReferenceSelectionMutation = useMutation({
    mutationFn: (referenceIds: string[]) => setProjectReferences(jobQuery.data!.projectId!, referenceIds),
    onSuccess: async (items) => {
      setSelectedReferenceMaterialIds(items.map((item) => item.id));
      await queryClient.invalidateQueries({ queryKey: ["project", jobQuery.data?.projectId, "references"] });
    },
    onError: (error) => toast(toErrorToast(error, "保存参考资料失败")),
  });

  const segmentRevisionMutation = useMutation({
    mutationFn: (input: { segmentId: string; mode: Exclude<TranscriptRevisionMode, "summary">; profileId?: string | null }) =>
      createSegmentRevision(input.segmentId, input.mode, input.profileId),
    onMutate: () => toast({ tone: "info", message: "正在整理这一段，通常 10 秒内完成。" }),
    onSuccess: async () => {
      setSegmentRevisionTarget(null);
      toast({ tone: "info", message: "单段整理中，请稍等。完成后会自动显示结果。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "单段校对失败")),
  });

  const applyRevisionMutation = useMutation({
    mutationFn: async (revision: TranscriptRevision) => {
      const diffItems = getRevisionDiffItems(revision);
      const changedItems = diffItems.filter((item) => item.originalText !== item.revisedText);
      const acceptedCount = changedItems.filter((item) => item.accepted === true).length;

      if (acceptedCount === 0 && changedItems.length > 0) {
        await updateRevisionDiff(
          revision.id,
          changedItems.map((item) => ({ segmentId: item.segmentId, accepted: true }))
        );
      }

      return applyRevision(revision.id);
    },
    onSuccess: async (result) => {
      setApplyRevisionConfirm(null);
      toast({ tone: "success", message: `已应用 ${result.applied} 条修订` });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["job", id, "segments"] }),
        queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] }),
      ]);
    },
    onError: (error) => toast(toErrorToast(error, "应用修订失败")),
  });

  const markSegmentMutation = useMutation({
    mutationFn: (input: { segmentId: string; isMarked?: boolean; reviewerNote?: string | null }) =>
      updateSegmentMark(input.segmentId, { isMarked: input.isMarked, reviewerNote: input.reviewerNote }),
    onSuccess: (updated) => updateSegmentCache(updated),
    onError: (error) => toast(toErrorToast(error, "标记保存失败")),
  });

  const hallucinationActionMutation = useMutation({
    mutationFn: (input: { revisionId: string; segmentId: string; action: "accept" | "reject" | "regenerate" }) => {
      if (input.action === "accept") {
        return acceptHallucinationSegment(input.revisionId, input.segmentId);
      }
      if (input.action === "reject") {
        return rejectHallucinationSegment(input.revisionId, input.segmentId);
      }
      return regenerateHallucinationSegment(input.revisionId, input.segmentId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 自检处理失败")),
  });

  const cancelRevisionMutation = useMutation({
    mutationFn: cancelRevision,
    onSuccess: async () => {
      toast({ tone: "info", message: "已取消 AI 整理" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "取消整理失败")),
  });

  const retryFailedRevisionBatchesMutation = useMutation({
    mutationFn: retryFailedRevisionBatches,
    onSuccess: async () => {
      toast({ tone: "info", message: "已开始重试失败批次" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "重试失败批次失败")),
  });

  const selectedRevisionMode = selectedRevision?.mode as string | undefined;
  const selectedRevisionDiffItems = useMemo(
    () => (selectedRevision ? getRevisionDiffItems(selectedRevision) : []),
    [selectedRevision]
  );
  const selectedRevisionCanApply =
    (selectedRevisionMode === "verbatim" || selectedRevisionMode === "polished" || selectedRevisionMode === "fluent") &&
    selectedRevisionDiffItems.length > 0;
  const selectedRevisionChangedCount = useMemo(
    () => selectedRevisionDiffItems.filter((item) => item.originalText !== item.revisedText).length,
    [selectedRevisionDiffItems]
  );
  const selectedRevisionAcceptedCount = useMemo(
    () => selectedRevisionDiffItems.filter((item) => item.accepted === true).length,
    [selectedRevisionDiffItems]
  );
  const selectedRevisionApplyLabel = selectedRevisionAcceptedCount > 0 ? "应用修订" : "应用全部修订";
  const selectedRevisionApplyTitle =
    selectedRevisionAcceptedCount > 0
      ? "应用已勾选的修订"
      : "未单独勾选时，会应用本次整理中所有发生变化的段落";
  const anyRevisionBusy = revisions.some(
    (revision) => revision.status === "pending" || revision.status === "running"
  );
  const persistedPendingKeys = useMemo(
    () => (pendingActionsQuery.data?.items ?? []).map((item) => pendingItemKey(item)),
    [pendingActionsQuery.data?.items]
  );
  const processedPendingKeySet = useMemo(() => new Set([...persistedPendingKeys, ...ignoredPendingKeys]), [ignoredPendingKeys, persistedPendingKeys]);
  const processedPendingKeys = useMemo(() => Array.from(processedPendingKeySet), [processedPendingKeySet]);
  const visiblePrecheckTerms = useMemo(
    () => frequentTerms.filter((term) => term.category !== "proper_noun" && !processedPendingKeySet.has(`frequent_term:${term.term}:${term.firstSegmentId}`)),
    [frequentTerms, processedPendingKeySet]
  );
  const autoConfirmableFrequentTerms = useMemo(
    () => frequentTerms.filter((term) => term.category === "proper_noun" && !processedPendingKeySet.has(`frequent_term:${term.term}:${term.firstSegmentId}`)),
    [frequentTerms, processedPendingKeySet]
  );
  const visiblePrecheckDoubts = useMemo(
    () =>
      doubtRevision
        ? getVisibleDoubtItems(
            getRevisionDiffItems(doubtRevision).filter((item) => item.kind === "question"),
            processedPendingKeySet
          )
        : [],
    [doubtRevision, processedPendingKeySet]
  );

  useEffect(() => {
    if (!targetDictionaryId || autoConfirmableFrequentTerms.length === 0) {
      return;
    }
    const items = autoConfirmableFrequentTerms
      .filter((term) => {
        const key = `frequent_term:${term.term}:${term.firstSegmentId}`;
        return !autoConfirmedTermKeysRef.current.has(key);
      })
      .map((term) => ({
        term: term.term,
        dictionaryId: targetDictionaryId,
        segmentId: term.firstSegmentId,
        source: "frequent_term" as const,
      }));
    if (items.length === 0) {
      return;
    }
    for (const item of items) {
      autoConfirmedTermKeysRef.current.add(pendingItemKey(item));
    }
    void confirmPendingTermsInBatch(items).catch((error) => {
      for (const item of items) {
        autoConfirmedTermKeysRef.current.delete(pendingItemKey(item));
      }
      toast(toErrorToast(error, "自动入库明确词组失败"));
    });
  }, [autoConfirmableFrequentTerms, confirmPendingTermsInBatch, targetDictionaryId, toast]);

  const pendingPrecheckCount = visiblePrecheckTerms.length + visiblePrecheckDoubts.length;
  const precheckStatus = doubtRevision?.status ?? null;
  const precheckSucceeded = doubtRevision?.status === "succeeded";
  const precheckBusy = doubtRevision?.status === "pending" || doubtRevision?.status === "running" || precheckRevisionMutation.isPending;
  const precheckCompleted = precheckStatus === "succeeded" || precheckStatus === "partial_failure";
  const precheckReady = precheckCompleted && !frequentTermsQuery.isLoading;
  const precheckGateActive = !precheckReady || pendingPrecheckCount > 0;
  const precheckGuidance = precheckGuidanceRequest
    ? buildPrecheckGuidance(precheckReady, pendingPrecheckCount)
    : null;
  const workbenchProgress = deriveWorkbenchProgress({
    jobStatus: jobQuery.data?.status ?? "pending",
    precheckStatus,
    precheckBusy,
    pendingDoubtCount: visiblePrecheckDoubts.length,
    pendingFrequentCount: visiblePrecheckTerms.length,
    hasSucceededRevision: hasSucceededContentRevision,
  });

  const revisionContext = useMemo<RevisionContextSelection>(
    () => ({
      dictionaryIds: selectedReferenceDictionaryIds,
      referenceIds: selectedReferenceMaterialIds,
    }),
    [selectedReferenceDictionaryIds, selectedReferenceMaterialIds]
  );
  const revealFrequentPanel = useCallback(() => {
    setFrequentPanelOpen(true);
    setMobilePane("pending");
    setFrequentPanelHighlightSeq((current) => current + 1);
    window.setTimeout(() => {
      frequentPanelContainerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }, [setFrequentPanelOpen]);

  useEffect(() => {
    if (
      !id ||
      autoOpenedPrecheckJobIdRef.current === id ||
      jobQuery.data?.status !== "succeeded" ||
      precheckStatus !== null ||
      segmentsQuery.isLoading ||
      !segmentsQuery.data
    ) {
      return;
    }

    const storageKey = `workbench.reviewQueueAutoOpened.${id}`;
    autoOpenedPrecheckJobIdRef.current = id;
    if (safeReadStorage(storageKey) === "true") {
      return;
    }

    safeWriteStorage(storageKey, "true");
    revealFrequentPanel();
  }, [id, jobQuery.data?.status, precheckStatus, revealFrequentPanel, segmentsQuery.data, segmentsQuery.isLoading]);
  const beginFullRevision = useCallback(
    (mode: TranscriptRevisionMode, confirm = true, templateId?: string, options: { bypassPrecheck?: boolean } = {}) => {
      if (!options.bypassPrecheck && mode !== "doubts" && precheckGateActive) {
        setPrecheckGuidanceRequest({ mode, confirm, templateId });
        return;
      }
      setSelectedAiMode(mode);
      setSelectedRevisionId(null);
      setPendingRevisionMode(mode);
      setPendingTemplateId(templateId ?? null);
      estimateMutation.mutate({ mode, confirm, templateId, profileId: selectedLlmProfileId || null, context: revisionContext });
    },
    [estimateMutation, precheckGateActive, revisionContext, selectedLlmProfileId]
  );
  const handlePrecheckGuidancePrimary = useCallback(() => {
    if (!precheckGuidance) {
      return;
    }
    const action = precheckGuidance.primaryAction;
    setPrecheckGuidanceRequest(null);
    revealFrequentPanel();
    if (action === "start_precheck" && !precheckBusy) {
      precheckRevisionMutation.mutate();
    }
  }, [precheckBusy, precheckGuidance, precheckRevisionMutation, revealFrequentPanel]);
  const handlePrecheckGuidanceSkip = useCallback(() => {
    if (!precheckGuidanceRequest) {
      return;
    }
    const request = precheckGuidanceRequest;
    setPrecheckGuidanceRequest(null);
    beginFullRevision(request.mode, request.confirm, request.templateId, { bypassPrecheck: true });
  }, [beginFullRevision, precheckGuidanceRequest]);
  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  }, []);

  const seekToMs = useCallback((ms: number) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.currentTime = Math.max(0, ms / 1000);
    setCurrentTimeMs(Math.max(0, ms));
  }, []);

  const jumpAudioBySeconds = useCallback(
    (seconds: number) => {
      const currentSec = audioRef.current?.currentTime ?? currentTimeMs / 1000;
      seekToMs((currentSec + seconds) * 1000);
    },
    [currentTimeMs, seekToMs]
  );

  const focusSegmentAt = useCallback(
    (index: number) => {
      const target = deferredSegments[index];
      if (!target) {
        return;
      }
      rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
      window.setTimeout(() => {
        textareaRefs.current.get(target.id)?.focus();
      }, 80);
    },
    [deferredSegments, rowVirtualizer]
  );

  const pauseAutoScroll = useCallback(() => {
    autoScrollPausedUntil.current = Date.now() + 3000;
  }, []);

  const focusRelativeSegment = useCallback(
    (segmentId: string, offset: number) => {
      const index = deferredSegments.findIndex((segment) => segment.id === segmentId);
      if (index < 0) {
        return;
      }
      focusSegmentAt(Math.min(Math.max(index + offset, 0), deferredSegments.length - 1));
    },
    [deferredSegments, focusSegmentAt]
  );

  const changePlaybackRate = useCallback((direction: 1 | -1) => {
    setPlaybackRate((current) => {
      const index = playbackRates.indexOf(current);
      const next = playbackRates[Math.min(Math.max(index + direction, 0), playbackRates.length - 1)];
      if (audioRef.current) {
        audioRef.current.playbackRate = next;
      }
      return next;
    });
  }, []);

  const locateFrequentTerm = useCallback(
    (term: FrequentTerm) => {
      setActiveFrequentTerm(term);
      const index = deferredSegments.findIndex((segment) => segment.id === term.firstSegmentId);
      if (index >= 0) {
        rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
        const segment = deferredSegments[index];
        if (segment) {
          seekToMs(segment.startMs);
          window.setTimeout(() => textareaRefs.current.get(segment.id)?.focus(), 80);
        }
      }
    },
    [deferredSegments, rowVirtualizer, seekToMs]
  );

  const locateFrequentOccurrence = useCallback(
    (term: FrequentTerm, occurrence: FrequentTermOccurrence) => {
      setTranscriptViewMode("segments");
      setActiveFrequentTerm(term);
      const index = deferredSegments.findIndex((segment) => segment.id === occurrence.segmentId);
      if (index >= 0) {
        rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
        seekToMs(occurrence.startMs);
        window.setTimeout(() => textareaRefs.current.get(occurrence.segmentId)?.focus(), 80);
      }
    },
    [deferredSegments, rowVirtualizer, seekToMs, setTranscriptViewMode]
  );

  const jumpToSegment = useCallback(
    (segmentId: string, startMs?: number, source: "frequent_term" | "doubt" = "doubt", term?: string) => {
      setTranscriptViewMode("segments");

      const scrollAndFocus = () => {
        const index = deferredSegments.findIndex((segment) => segment.id === segmentId);
        if (index >= 0) {
          rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
          const segment = deferredSegments[index];
          seekToMs(startMs ?? segment?.startMs ?? 0);
          window.setTimeout(() => textareaRefs.current.get(segmentId)?.focus(), 80);
        } else if (typeof startMs === "number") {
          seekToMs(startMs);
        }
      };

      if (transcriptViewMode === "continuous") {
        window.setTimeout(scrollAndFocus, 80);
      } else {
        scrollAndFocus();
      }
      if (id) {
        void recordPendingAction(id, { action: "jump", segmentId, term, source });
      }
    },
    [deferredSegments, id, rowVirtualizer, seekToMs, setTranscriptViewMode, transcriptViewMode]
  );

  const jumpToPolishedArticleChapter = useCallback(
    (chapter: TranscriptChapter) => {
      if (!latestPolishedRevision) {
        toast({ tone: "error", message: "先生成通顺流畅整理稿" });
        return;
      }
      const articleDiff = isRevisionArticleDiff(latestPolishedRevision.diff) ? latestPolishedRevision.diff : null;
      if (!articleDiff) {
        toast({ tone: "error", message: "当前整理稿没有章节锚点" });
        return;
      }
      const articleChapter = findArticleChapterForSummaryChapter(articleDiff.chapters, chapter, deferredSegments);
      if (!articleChapter) {
        toast({ tone: "error", message: "找不到整理稿对应章节" });
        return;
      }

      setSelectedAiMode("polished");
      const scrollToAnchor = () => {
        const anchor = aiRevisionSectionRef.current?.querySelector<HTMLElement>(
          `[data-article-chapter-anchor="${articleChapter.anchorSegmentId}"]`
        );
        if (!anchor) {
          toast({ tone: "error", message: "找不到整理稿对应章节" });
          return;
        }
        anchor.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      window.setTimeout(scrollToAnchor, selectedAiMode === "polished" ? 0 : 80);
    },
    [deferredSegments, latestPolishedRevision, selectedAiMode, toast]
  );

  const handleEditDoubt = useCallback(
    (item: TranscriptRevisionDiffItem) => {
      const segment = segments.find((candidate) => candidate.id === item.segmentId);
      if (!segment) {
        toast({ tone: "error", message: "找不到对应分段" });
        return;
      }
      const current = segmentText(segment);
      const term = getDoubtTerm(item);
      if (!term) {
        toast({ tone: "error", message: "这个疑点没有拆出单独词组，请重新核对或跳到片段手动处理" });
        return;
      }
      const suggestedTerm = getDoubtSuggestedTerm(item);
      const start = current.indexOf(term);
      if (start < 0) {
        toast({ tone: "error", message: "当前分段没有找到这个原词，请先跳到片段核对文本" });
        return;
      }
      const end = start + term.length;
      setFrequentTermEditPrompt({
        source: "doubt",
        term,
        segmentId: item.segmentId,
        termStart: start,
        termEnd: end,
        context: buildInlineEditContext(current, start, end),
        replacement: suggestedTerm || term,
      });
    },
    [segments, toast]
  );

  const ignorePendingItem = useCallback(
    (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => {
      setIgnoredPendingKeys((current) => (current.includes(key) ? current : [...current, key]));
      if (id) {
        void recordPendingAction(id, { action: "ignore", ...input })
          .then(() => queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] }))
          .catch((error) => toast(toErrorToast(error, "忽略待确认项失败")));
      }
    },
    [id, queryClient, toast]
  );

  const ignorePendingItemsInBatch = useCallback(
    async (items: PendingIgnoreInput[]) => {
      setIgnoredPendingKeys((current) => {
        const next = new Set(current);
        for (const item of items) {
          next.add(item.key);
        }
        return Array.from(next);
      });
      if (!id) {
        return;
      }
      for (const item of items) {
        await recordPendingAction(id, { action: "ignore", ...item.input });
      }
      await queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] });
      toast({ tone: "success", message: `已忽略 ${items.length} 个待确认项` });
    },
    [id, queryClient, toast]
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.playbackRate = playbackRate;
    audio.volume = volume;
  }, [playbackRate, volume]);

  useEffect(() => {
    if (
      activeSegmentIndex < 0 ||
      focusedSegmentId ||
      Date.now() < autoScrollPausedUntil.current ||
      activeSegmentIndex === lastAutoScrollIndex.current
    ) {
      return;
    }
    lastAutoScrollIndex.current = activeSegmentIndex;
    rowVirtualizer.scrollToIndex(activeSegmentIndex, { align: "center", behavior: "smooth" });
  }, [activeSegmentIndex, focusedSegmentId, rowVirtualizer]);

  useEffect(() => {
    safeWriteStorage("workbench.playbackRate", String(playbackRate));
  }, [playbackRate]);

  useEffect(() => {
    safeWriteStorage("workbench.volume", String(volume));
  }, [volume]);

  useEffect(() => {
    if (!selectedLlmProfileId || llmProfiles.length === 0) {
      return;
    }
    if (!llmProfiles.some((profile) => profile.id === selectedLlmProfileId)) {
      setSelectedLlmProfileId("");
    }
  }, [llmProfiles, selectedLlmProfileId, setSelectedLlmProfileId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "r" || !focusedSegmentId || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isEditableShortcutTarget(event.target)) {
        return;
      }
      const segment = deferredSegments.find((item) => item.id === focusedSegmentId);
      if (!segment) {
        return;
      }
      event.preventDefault();
      markSegmentMutation.mutate({ segmentId: segment.id, isMarked: !segment.isMarked });
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deferredSegments, focusedSegmentId, markSegmentMutation]);

  useEffect(() => {
    safeWriteStorage("workbench.exportPreference", JSON.stringify(exportPreference));
  }, [exportPreference]);

  useEffect(() => {
    const updatePlayerCompactState = () => setPlayerAutoCompact(window.scrollY > 240);
    updatePlayerCompactState();
    window.addEventListener("scroll", updatePlayerCompactState, { passive: true });
    return () => window.removeEventListener("scroll", updatePlayerCompactState);
  }, []);

  useEffect(() => {
    if (targetDictionaryId || !professionalDictionariesQuery.data?.length) {
      return;
    }
    setTargetDictionaryId(professionalDictionariesQuery.data[0]?.id ?? "");
  }, [professionalDictionariesQuery.data, targetDictionaryId]);

  useEffect(() => {
    if (!projectDictionariesQuery.data) {
      return;
    }
    setSelectedReferenceDictionaryIds(projectDictionariesQuery.data.map((dictionary) => dictionary.id));
  }, [projectDictionariesQuery.data]);

  useEffect(() => {
    if (!projectReferencesQuery.data) {
      return;
    }
    setSelectedReferenceMaterialIds(projectReferencesQuery.data.map((reference) => reference.id));
  }, [projectReferencesQuery.data]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isEditing = isEditableShortcutTarget(event.target);

      if (isEditing) {
        return;
      }

      if (event.key === " ") {
        event.preventDefault();
        togglePlayback();
        return;
      }

      const hasModifier = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
      if (!hasModifier && event.key === "ArrowLeft") {
        event.preventDefault();
        jumpAudioBySeconds(-15);
        return;
      }

      if (!hasModifier && event.key === "ArrowRight") {
        event.preventDefault();
        jumpAudioBySeconds(15);
        return;
      }

      if (event.ctrlKey && event.key === "ArrowUp") {
        event.preventDefault();
        changePlaybackRate(1);
        return;
      }

      if (event.ctrlKey && event.key === "ArrowDown") {
        event.preventDefault();
        changePlaybackRate(-1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [changePlaybackRate, jumpAudioBySeconds, togglePlayback]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [contextMenu]);

  if (jobQuery.isLoading) {
    return <LoadingSkeleton variant="detail" />;
  }

  if (jobQuery.isError || !jobQuery.data) {
    return (
      <QueryErrorState
        query={jobQuery}
        title="任务加载失败"
        description="请检查后端服务是否可用，或点击重试重新加载工作台。"
      />
    );
  }

  const job = jobQuery.data;
  const copyJobFailureDetails = async () => {
    const details = [
      `任务 ID：${job.id}`,
      `项目 ID：${job.projectId ?? "未知"}`,
      `媒体：${job.mediaName ?? job.mediaFileId}`,
      `状态：${formatJobStatusName(job.status)}`,
      `转写方式：${formatProviderName(job.provider)} / ${formatTransportName(job.transport)}`,
      `错误：${job.errorMessage ?? "未返回具体错误"}`,
      `进度：${job.progressMessage ?? "无"}`,
      `更新时间：${job.updatedAt}`,
    ].join("\n");
    try {
      await navigator.clipboard?.writeText(details);
      toast({ tone: "success", message: "已复制失败诊断信息" });
    } catch {
      toast({ tone: "error", message: "复制失败，请手动选择错误信息复制" });
    }
  };
  const audioDuration = audioDurationSec || job.durationSec || 0;
  const progressValue = audioDuration > 0 ? Math.min(currentTimeMs / 1000, audioDuration) : 0;
  const playerDetailsVisible = playerDetailsOpen && !playerAutoCompact;
  const togglePlayerDetails = () => {
    if (playerAutoCompact) {
      setPlayerDetailsOpen(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setPlayerDetailsOpen((current) => !current);
  };
  const revisionBusy =
    fullRevisionMutation.isPending ||
    anyRevisionBusy;
  const revisionTemplates = promptTemplatesQuery.data ?? [];
  const visibleRevisionTemplates =
    displayMode.mode === "simple" ? fallbackPromptTemplates : revisionTemplates.length > 0 ? revisionTemplates : fallbackPromptTemplates;
  const customRevisionTemplates = visibleRevisionTemplates.filter((template) => !template.isBuiltIn);
  const availableReferenceDictionaries = mergeById([
    ...(professionalDictionariesQuery.data ?? []),
    ...(projectDictionariesQuery.data ?? []),
  ]);
  const availableCommonDictionaries = commonDictionariesQuery.data ?? [];
  const availableReferenceMaterials = referenceMaterialsQuery.data ?? [];
  const canSyncToObsidian = Boolean(obsidianConfigQuery.data?.vaultPath?.trim());
  const selectedRevisionText = selectedRevision ? revisionToPlainText(selectedRevision) : "";
  const revisionStartBaseDisabled = job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy;
  const revisionStartNeedsPrecheck = precheckGateActive;
  const revisionStartDisabled = revisionStartBaseDisabled;
  const revisionStartTitle = revisionStartNeedsPrecheck
    ? !precheckReady
      ? "请先到下方「待确认」区点「开始词组核对」"
      : `还有 ${pendingPrecheckCount} 个待确认项，先到下方「待确认」区确认入库、替换或忽略`
    : undefined;
  const addingSummaryTermKey = addSummaryTermMutation.isPending ? addSummaryTermMutation.variables?.key ?? null : null;
  const addSummaryTermToDictionary = (term: TranscriptSummaryResult["terms"][number]) => {
    if (!targetDictionaryId) {
      toast({ tone: "error", message: "请先选择目标词库" });
      return;
    }
    const key = `${targetDictionaryId}:${term.term}`;
    if (addedTermSet.has(key) || addSummaryTermMutation.isPending) {
      return;
    }
    addSummaryTermMutation.mutate({
      dictionaryId: targetDictionaryId,
      term: term.term,
      explanation: term.explanation,
      key,
    });
  };
  const startPreferenceExport = () => {
    if (!exportAvailability.canExport) {
      toast({ tone: "warning", message: exportAvailability.reason ?? "当前没有可导出的内容。" });
      return;
    }
    exportSelectedMutation.mutate(exportPreference);
  };
  const handleAiModeSelected = (mode: TranscriptRevisionMode) => {
    setSelectedAiMode(mode);
    setSelectedRevisionId(null);
    if (revisionsByMode.has(mode) || job.status !== "succeeded" || segments.length === 0 || revisionBusy || estimateMutation.isPending) {
      return;
    }
    beginFullRevision(mode);
  };

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] space-y-4 px-3 py-3 pb-4 animate-fade-in sm:px-4 xl:min-h-screen">
      <div className="sticky top-14 z-30 space-y-2 pr-1 xl:top-4">
        <header className="rounded-lg border bg-card/95 px-4 py-2 shadow-sm backdrop-blur">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
            <div className="flex min-w-0 items-start gap-3">
              <Button asChild variant="outline" size="icon" className="shrink-0" aria-label="返回项目">
                <Link to={job.projectId ? `/app/projects/${job.projectId}` : "/app"}>
                  <ArrowLeft className="h-4 w-4" />
                </Link>
              </Button>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-semibold leading-6 text-foreground">{job.projectName ?? "未命名项目"}</h1>
                <p className="truncate text-sm font-semibold text-muted-foreground">{job.mediaName ?? job.mediaFileId}</p>
              </div>
            </div>
            <div className="grid grid-cols-1 items-center gap-3 lg:col-span-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="shrink-0 [&>*]:whitespace-nowrap">
                  <JobStatusBadge status={job.status} />
                </span>
                <Badge variant="outline" className="shrink-0 whitespace-nowrap font-normal">
                  已编辑 {editedCount} / {segments.length}
                </Badge>
                {markedSegments.length > 0 && id ? (
                  <Link to={`/app/jobs/${id}/highlights`} className="inline-flex shrink-0 whitespace-nowrap">
                    <Badge variant="warning" className="whitespace-nowrap font-normal transition hover:bg-yellow-200">
                      精华 {markedSegments.length}
                    </Badge>
                  </Link>
                ) : (
                  <Badge variant="outline" className="shrink-0 whitespace-nowrap font-normal" title="在分段上点星标记精华">
                    精华 {markedSegments.length}
                  </Badge>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                {workbenchProgress.visible && (
                  <WorkbenchProgressBar
                    steps={workbenchProgress.steps}
                    pendingPrecheckCount={workbenchProgress.pendingPrecheckCount}
                    precheckBusy={precheckBusy}
                    segmentCount={segments.length}
                    editedCount={editedCount}
                    markedCount={markedSegments.length}
                    revisionCount={revisions.length}
                    exportDisabled={!exportAvailability.canExport || exportSelectedMutation.isPending}
                    exportDisabledReason={exportAvailability.reason}
                    onRunPrecheck={() => precheckRevisionMutation.mutate()}
                    onOpenPending={revealFrequentPanel}
                    onStartRevision={() => beginFullRevision(selectedAiMode)}
                    onExport={startPreferenceExport}
                  />
                )}
                <div className="flex items-center gap-2 sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="hidden md:inline-flex"
                    onClick={() => document.getElementById("workbench-editor-grid")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  >
                    <BookOpen className="mr-2 h-4 w-4" />
                    校对区
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={exportSelectedMutation.isPending || segments.length === 0}
                        title={segments.length === 0 ? exportAvailability.reason ?? "当前任务还没有可导出的转写分段。" : undefined}
                      >
                        {exportSelectedMutation.isPending ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <FileDown className="mr-2 h-4 w-4" />
                        )}
                        导出
                        <ChevronDown className="ml-2 h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 overflow-y-auto">
                      <DropdownMenuLabel>格式</DropdownMenuLabel>
                      {(["md", "txt", "srt", "vtt"] as TranscriptExportFormat[]).map((format) => (
                        <DropdownMenuCheckboxItem
                          key={format}
                          checked={exportPreference.formats.includes(format)}
                          onCheckedChange={() =>
                            setExportPreference((current) => ({ ...current, formats: toggleExportFormat(current.formats, format) }))
                          }
                          onSelect={(event) => event.preventDefault()}
                        >
                          {formatExportName(format)}
                        </DropdownMenuCheckboxItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>内容</DropdownMenuLabel>
                      {exportContentOptions.map((option) => (
                        <DropdownMenuCheckboxItem
                          key={option.key}
                          checked={exportPreference.options[option.key]}
                          onCheckedChange={() =>
                            setExportPreference((current) => ({
                              ...current,
                              options: nextExportOptions(current.options, option.key),
                            }))
                          }
                          onSelect={(event) => event.preventDefault()}
                        >
                          {option.label}
                        </DropdownMenuCheckboxItem>
                      ))}
                      <DropdownMenuSeparator />
                      <div className="p-2">
                        <Button
                          type="button"
                          className="w-full"
                          disabled={!exportAvailability.canExport || exportSelectedMutation.isPending}
                          title={exportAvailability.reason ?? undefined}
                          onClick={startPreferenceExport}
                        >
                          {exportSelectedMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
                          开始导出
                        </Button>
                      </div>
                      <div className="px-2 pb-2">
                        {canSyncToObsidian ? (
                          <Button
                            type="button"
                            variant="outline"
                            className="w-full"
                            disabled={obsidianSyncMutation.isPending}
                            onClick={() => obsidianSyncMutation.mutate()}
                          >
                            {obsidianSyncMutation.isPending ? "正在同步到 Obsidian..." : "同步到 Obsidian"}
                          </Button>
                        ) : (
                          <Button asChild type="button" variant="outline" className="w-full">
                            <Link to="/app/obsidian">配置 Obsidian 后同步</Link>
                          </Button>
                        )}
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="outline" size="icon" className="h-10 w-10" aria-label="更多工作台操作">
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem onSelect={() => setHotwordSnapshotOpen((current) => !current)}>
                        <Info className="mr-2 h-4 w-4" />
                        {hotwordSnapshotOpen ? "隐藏热词快照" : "查看热词快照"}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => document.getElementById("workbench-editor-grid")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                        <BookOpen className="mr-2 h-4 w-4" />
                        回到校对区
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
                        <Keyboard className="mr-2 h-4 w-4" />
                        快捷键
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </div>
          </div>
        </header>

        {hotwordSnapshotOpen && <JobHotwordSnapshotPanel job={job} />}
      </div>

      {job.status === "failed" ? (
        <JobFailureRecoveryPanel job={job} onCopyDetails={copyJobFailureDetails} />
      ) : job.errorMessage ? (
        <div>
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {job.errorMessage}
          </p>
        </div>
      ) : null}

      {job.status !== "succeeded" && (
        <div>
          <TranscriptionProgressCard job={job} />
        </div>
      )}

      <div className="grid gap-2 md:hidden">
        <div className="grid grid-cols-2 rounded-md border bg-card p-1">
          {([
            ["text", "文本"],
            ["pending", "待确认"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={cn(
                "rounded px-3 py-2 text-sm",
                mobilePane === key ? "bg-primary text-primary-foreground" : "text-muted-foreground"
              )}
              onClick={() => setMobilePane(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {job.status === "succeeded" && (
        <div ref={frequentPanelContainerRef} className={cn("scroll-mt-72", mobilePane !== "pending" && "hidden md:block")}>
          <FrequentTermsPanel
            open={frequentPanelOpen}
            onToggle={() => setFrequentPanelOpen((current) => !current)}
            threshold={frequentThreshold}
            onThresholdChange={setFrequentThreshold}
            terms={visiblePrecheckTerms}
            loading={frequentTermsQuery.isLoading}
            highlightSeq={frequentPanelHighlightSeq}
            classifiedBy={frequentTermsResult?.classifiedBy ?? null}
            aiFilterEnabled={frequentAiFilterEnabled}
            onAiFilterChange={setFrequentAiFilterEnabled}
            precheckStatus={precheckStatus}
            precheckFailureCount={doubtRevision?.partialFailureCount ?? 0}
            precheckBusy={precheckBusy}
            onRunPrecheck={() => precheckRevisionMutation.mutate()}
            retryFailedBusy={retryFailedRevisionBatchesMutation.isPending}
            onRetryFailedPrecheck={() => {
              if (doubtRevision) {
                retryFailedRevisionBatchesMutation.mutate(doubtRevision.id);
              }
            }}
            onContinueWithoutPrecheck={() => beginFullRevision(selectedAiMode, true, undefined, { bypassPrecheck: true })}
            activeTerm={activeFrequentTerm?.term ?? null}
            onLocate={locateFrequentTerm}
            onLocateOccurrence={locateFrequentOccurrence}
            onEditOccurrence={(term, occurrence, scope) =>
              setFrequentTermEditPrompt({ source: "frequent_term", term, occurrence, scope, replacement: term.term })
            }
            onEditDoubt={handleEditDoubt}
            doubtRevision={doubtRevision}
            postCheckRevision={postCheckRevision}
            postCheckActionBusy={hallucinationActionMutation.isPending}
            onPostCheckAction={(revisionId, segmentId, action) =>
              hallucinationActionMutation.mutateAsync({ revisionId, segmentId, action }).then(() => undefined)
            }
            dictionaries={professionalDictionariesQuery.data ?? []}
            targetDictionaryId={targetDictionaryId}
            onTargetDictionaryChange={setTargetDictionaryId}
            ignoredKeys={processedPendingKeys}
            adding={confirmPendingTermMutation.isPending}
            hasSucceededRevision={hasSucceededContentRevision}
            onAddToDictionary={(input) => confirmPendingTermMutation.mutateAsync(input).then(() => undefined)}
            onAddManyToDictionary={confirmPendingTermsInBatch}
            onIgnore={ignorePendingItem}
            onIgnoreMany={ignorePendingItemsInBatch}
            onJumpToSegment={jumpToSegment}
            onGoToRevision={() => document.getElementById("ai-revision-workspace")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          />
        </div>
      )}

      <WorkbenchSummaryCard
        className={cn(mobilePane !== "text" && "hidden md:block")}
        revision={summaryRevision}
        result={summaryResult}
        segments={deferredSegments}
        regenerateDisabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
        regenerateTitle={
          !precheckSucceeded
            ? "请先到下方「待确认」区点「开始词组核对」"
            : pendingPrecheckCount > 0
              ? `还有 ${pendingPrecheckCount} 个待确认项，先到下方「待确认」区确认入库、替换或忽略`
              : undefined
        }
        onJumpToSegment={jumpToSegment}
        polishedRevisionReady={Boolean(latestPolishedRevision)}
        polishedRevisionHasArticle={Boolean(latestPolishedArticleDiff)}
        onJumpToRevisionChapter={jumpToPolishedArticleChapter}
        targetDictionaryId={targetDictionaryId}
        addedTermSet={addedTermSet}
        addingTermKey={addingSummaryTermKey}
        addingTermBusy={addSummaryTermMutation.isPending}
        onAddSummaryTerm={addSummaryTermToDictionary}
        onRegenerate={() => beginFullRevision("summary", true, undefined, { bypassPrecheck: true })}
      />

      {chapters.length > 0 && (
        <section className={cn("rounded-lg border bg-card p-4", mobilePane !== "text" && "hidden md:block")}>
          <ChapterStrip chapters={chapters} currentTimeMs={currentTimeMs} segments={deferredSegments} onJumpToSegment={jumpToSegment} />
        </section>
      )}

      {correctionPrompt && (
        <section
          className={cn(
            "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950",
            mobilePane !== "text" && "hidden md:block"
          )}
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p>
              检测到你把“{correctionPrompt.from}”改成“{correctionPrompt.to}”已 2 次，剩余 {correctionPrompt.remainingCount}{" "}
              处相同文本，是否全部替换？
            </p>
            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                size="sm"
                disabled={correctionLearningMutation.isPending}
                onClick={() => correctionLearningMutation.mutate(correctionPrompt)}
              >
                {correctionLearningMutation.isPending ? "正在替换..." : "全部替换"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={correctionLearningMutation.isPending}
                onClick={() => setCorrectionPrompt(null)}
              >
                忽略
              </Button>
            </div>
          </div>
        </section>
      )}

      <div id="workbench-editor-grid" className={cn("grid w-full scroll-mt-72 gap-4 xl:grid-cols-[minmax(420px,42fr)_minmax(0,58fr)]", mobilePane !== "text" && "hidden md:grid")}>
        <TextToolbarProvider>
          <TextToolbarFrame>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="text-base font-medium">原始转写分段</h2>
              <p className="text-xs text-muted-foreground">
                {segmentsQuery.isLoading ? `正在加载分段…(已加载 ${segmentsLoadedCount} 段)` : `${segments.length} 段`}
              </p>
            </div>
            <div className="flex rounded-md border bg-background p-1">
              <button
                type="button"
                className={cn(
                  "rounded px-3 py-1 text-sm",
                  transcriptViewMode === "continuous" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                )}
                onClick={() => setTranscriptViewMode("continuous")}
              >
                连续稿模式
              </button>
              <button
                type="button"
                className={cn(
                  "rounded px-3 py-1 text-sm",
                  transcriptViewMode === "segments" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                )}
                onClick={() => setTranscriptViewMode("segments")}
              >
                分段模式
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={showProjectTermMarks}
                onChange={(event) => setShowProjectTermMarks(event.target.checked)}
              />
              显示项目术语标记
            </label>
          </div>
          <TextToolbar text={originalTranscriptText} onMessage={(message, tone = "info") => toast({ tone, message })} />
          {segmentsQuery.isError && (
            <QueryErrorState
              query={segmentsQuery}
              title="分段加载失败"
              description="点击重试重新拉取原始转写分段。"
              className="m-4"
            />
          )}
          {!segmentsQuery.isLoading && deferredSegments.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">暂无分段</p>
          )}
          {deferredSegments.length > 0 && transcriptViewMode === "segments" && (
            <div
              ref={listRef}
              className="h-[calc(100dvh-330px)] min-h-[460px] overflow-auto"
              onWheel={pauseAutoScroll}
              onTouchStart={pauseAutoScroll}
            >
              <div className="relative w-full" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const segment = deferredSegments[virtualRow.index];
                  if (!segment) {
                    return null;
                  }
                  return (
                    <SegmentRow
                      key={segment.id}
                      segment={segment}
                      virtualIndex={virtualRow.index}
                      isCurrent={virtualRow.index === activeSegmentIndex}
                      style={{
                        position: "absolute",
                        left: 0,
                        top: 0,
                        width: "100%",
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                      measureElement={rowVirtualizer.measureElement}
                      registerTextarea={(segmentId, node) => {
                        if (node) {
                          textareaRefs.current.set(segmentId, node);
                        } else {
                          textareaRefs.current.delete(segmentId);
                        }
                      }}
                      onSaved={handleSegmentSaved}
                      onFocusSegment={setFocusedSegmentId}
                      onFocusRelative={focusRelativeSegment}
                      onJump={seekToMs}
                      onRevise={(segmentId) => setSegmentRevisionTarget(segmentId)}
                      onToggleMarked={(segment) =>
                        markSegmentMutation.mutate({ segmentId: segment.id, isMarked: !segment.isMarked })
                      }
                      revisingSegmentId={segmentRevisionMutation.isPending ? segmentRevisionMutation.variables?.segmentId ?? null : null}
                      projectTerms={showProjectTermMarks ? projectTermMarks : []}
                      onContextMenu={(event, selectedSegment) => {
                        event.preventDefault();
                        setContextMenu({ x: event.clientX, y: event.clientY, segment: selectedSegment });
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}
          {deferredSegments.length > 0 && transcriptViewMode === "continuous" && (
            <ContinuousTranscriptView
              segments={deferredSegments}
              activeSegmentId={activeSegment?.id ?? null}
              activeTerm={activeFrequentTerm?.term ?? null}
              projectTerms={showProjectTermMarks ? projectTermMarks : []}
              onJump={seekToMs}
              onSaved={handleSegmentSaved}
            />
          )}
          </TextToolbarFrame>
        </TextToolbarProvider>

        <TextToolbarProvider>
          <TextToolbarFrame>
            <section ref={aiRevisionSectionRef} id="ai-revision-workspace" className="min-h-0 scroll-mt-72">
            <div className="border-b px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-medium">AI 整理结果</h2>
                  <p className="text-xs text-muted-foreground">
                    {selectedRevision
                      ? `${formatRevisionModeName(selectedRevision.mode)} · ${formatJobStatusName(selectedRevision.status)}${selectedRevision.llmProfileLabel ? ` · 用 ${selectedRevision.llmProfileLabel}` : ""}`
                      : "还没有生成整理稿"}
                  </p>
                </div>
                {(currentModeRevisions.length >= 2 || runningModeRevision) && selectedRevision && (
                  <div className="flex max-w-full flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>版本：</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-auto min-h-8 max-w-full justify-start gap-2 px-2 py-1 text-left"
                          disabled={revisionHistoryDisabled}
                        >
                          <span className="truncate">{formatRelativeTime(selectedRevision.createdAt)}</span>
                          <RevisionHistoryStatusBadge status={selectedRevision.status} />
                          {selectedRevision.llmProfileLabel && <span className="max-w-36 truncate">{selectedRevision.llmProfileLabel}</span>}
                          {selectedRevision.finalCost !== null && <span>{formatRevisionCost(selectedRevision)}</span>}
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-80">
                        <DropdownMenuLabel>整理稿版本</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {currentModeRevisions.map((revision) => (
                          <DropdownMenuItem
                            key={revision.id}
                            className="gap-2"
                            onSelect={() => setSelectedRevisionId(revision.id === latestModeRevision?.id ? null : revision.id)}
                          >
                            <span className="min-w-16 text-xs text-muted-foreground">{formatRelativeTime(revision.createdAt)}</span>
                            <RevisionHistoryStatusBadge status={revision.status} />
                            {revision.llmProfileLabel && <span className="min-w-0 flex-1 truncate text-xs">{revision.llmProfileLabel}</span>}
                            {revision.finalCost !== null && <span className="text-xs text-muted-foreground">{formatRevisionCost(revision)}</span>}
                            {revision.id === selectedRevision.id && <span className="ml-auto text-xs text-primary">当前</span>}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    {revisionHistoryDisabled && <span>生成完成后可切换历史版本</span>}
                    {hasNewerRevisionWhileViewingHistory && (
                      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setSelectedRevisionId(null)}>
                        有新版本，可回到最新
                      </Button>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {selectedRevisionCanApply && selectedRevision && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        selectedRevision.status !== "succeeded" ||
                        applyRevisionMutation.isPending ||
                        selectedRevisionChangedCount === 0
                      }
                      title={selectedRevisionApplyTitle}
                      onClick={() => setApplyRevisionConfirm({ revision: selectedRevision, changedCount: selectedRevisionChangedCount })}
                    >
                      {selectedRevisionApplyLabel}
                    </Button>
                  )}
                  {selectedRevision?.status === "succeeded" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        triggerBrowserDownload(
                          new Blob([revisionToMarkdown(selectedRevision)], { type: "text/markdown;charset=utf-8" }),
                          `${sanitizeFilename(job.mediaName ?? "AI整理稿")}-${formatRevisionModeName(selectedRevision.mode)}.md`
                        )
                      }
                    >
                      导出此整理稿
                    </Button>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">模式：</span>
                <div className="flex overflow-hidden rounded-md border bg-background">
                  {fullRevisionModes.map((mode) => (
                    <button
                      key={mode.mode}
                      type="button"
                      title={mode.description}
                      className={cn(
                        "border-r px-3 py-1.5 text-sm transition-colors last:border-r-0",
                        selectedAiMode === mode.mode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      )}
                      onClick={() => handleAiModeSelected(mode.mode)}
                    >
                      {mode.label}
                      <Info className="ml-1 inline h-3.5 w-3.5 opacity-80" aria-label={mode.description} />
                      {revisionsByMode.has(mode.mode) && <span className="ml-1 text-xs opacity-80">●</span>}
                    </button>
                  ))}
                </div>
                {customRevisionTemplates.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="outline" size="sm">
                        我的模板
                        <ChevronDown className="ml-2 h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-72">
                      {customRevisionTemplates.map((template) => (
                        <DropdownMenuItem
                          key={template.id}
                          onSelect={() => {
                            const mode = modeFromTemplate(template);
                            setSelectedAiMode(mode.mode);
                            setSelectedRevisionId(null);
                            beginFullRevision(mode.mode, true, template.id);
                          }}
                        >
                          <div>
                            <p className="font-medium">{template.name}</p>
                            <p className="text-xs text-muted-foreground">{template.description ?? "自定义整理模板"}</p>
                          </div>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <label className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>模型：</span>
                  <span className="min-w-0 max-w-[320px]" title={selectedLlmProfileLabel}>
                    <select
                      className="h-9 w-full max-w-[320px] truncate rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary/40"
                      value={selectedLlmProfileId}
                      disabled={llmProfilesQuery.isLoading || llmProfiles.length === 0}
                      onChange={(event) => setSelectedLlmProfileId(event.target.value)}
                    >
                      <option value="">
                        默认：{truncateText(defaultLlmProfile ? formatLlmProfileOption(defaultLlmProfile) : "设置页默认服务", 64)}
                      </option>
                      {llmProfiles.map((profile) => {
                        const label = `${profile.isDefault ? "★ " : ""}${formatLlmProfileOption(profile)}`;
                        return (
                          <option key={profile.id} value={profile.id}>
                            {truncateText(label, 64)}
                          </option>
                        );
                      })}
                    </select>
                  </span>
                </label>
                <RevisionContextSelector
                  dictionaries={availableReferenceDictionaries}
                  commonDictionaries={availableCommonDictionaries}
                  references={availableReferenceMaterials}
                  selectedDictionaryIds={selectedReferenceDictionaryIds}
                  selectedReferenceIds={selectedReferenceMaterialIds}
                  saving={projectDictionarySelectionMutation.isPending || projectReferenceSelectionMutation.isPending}
                  onToggleDictionary={(dictionaryId) => {
                    const next = selectedReferenceDictionaryIds.includes(dictionaryId)
                      ? selectedReferenceDictionaryIds.filter((id) => id !== dictionaryId)
                      : [...selectedReferenceDictionaryIds, dictionaryId];
                    setSelectedReferenceDictionaryIds(next);
                    projectDictionarySelectionMutation.mutate(next);
                  }}
                  onToggleReference={(referenceId) => {
                    const next = selectedReferenceMaterialIds.includes(referenceId)
                      ? selectedReferenceMaterialIds.filter((id) => id !== referenceId)
                      : [...selectedReferenceMaterialIds, referenceId];
                    setSelectedReferenceMaterialIds(next);
                    projectReferenceSelectionMutation.mutate(next);
                  }}
                  onRefresh={() => {
                    void professionalDictionariesQuery.refetch();
                    void commonDictionariesQuery.refetch();
                    void referenceMaterialsQuery.refetch();
                    void projectDictionariesQuery.refetch();
                    void projectReferencesQuery.refetch();
                  }}
                />
                <ExternalServiceDisclosure kind="ai-revision" compact className="basis-full" />
                <Button
                  type="button"
                  size="sm"
                  variant={revisionStartNeedsPrecheck ? "ghost" : "default"}
                  className={cn(revisionStartNeedsPrecheck && "border border-dashed text-muted-foreground")}
                  title={revisionStartTitle}
                  disabled={revisionStartDisabled}
                  onClick={() => beginFullRevision(selectedAiMode)}
                >
                  {estimateMutation.isPending || revisionBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
                  {revisionStartNeedsPrecheck ? "开始整理 (需先核对)" : "开始整理"}
                </Button>
              </div>
            </div>
            <TextToolbar text={selectedRevisionText} onMessage={(message, tone = "info") => toast({ tone, message })} />
            {!selectedRevision ? (
              <p className="p-4 text-sm text-muted-foreground">请选择模式后开始整理。</p>
            ) : (
              <ContinuousRevisionArticle
                revision={selectedRevision}
                segments={deferredSegments}
                loading={revisionsQuery.isLoading}
                cancelBusy={cancelRevisionMutation.isPending}
                onCancel={() => cancelRevisionMutation.mutate(selectedRevision.id)}
                regenerateBusy={fullRevisionMutation.isPending || estimateMutation.isPending}
                onRegenerate={() => beginFullRevision(selectedRevision.mode, true, undefined, { bypassPrecheck: true })}
                retryFailedBusy={retryFailedRevisionBatchesMutation.isPending}
                onRetryFailed={() => retryFailedRevisionBatchesMutation.mutate(selectedRevision.id)}
                onJumpToSegment={jumpToSegment}
                onHallucinationAction={(segmentId, action) =>
                  hallucinationActionMutation.mutate({ revisionId: selectedRevision.id, segmentId, action })
                }
              />
            )}
            </section>
          </TextToolbarFrame>
        </TextToolbarProvider>
      </div>

      {contextMenu && (
        <div
          className="fixed z-50 w-40 rounded-md border bg-popover p-1 shadow-lg"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="flex w-full items-center rounded px-2 py-2 text-left text-sm hover:bg-accent"
            onClick={() => {
              resetMutation.mutate(contextMenu.segment);
              setContextMenu(null);
            }}
          >
            <RotateCcw className="mr-2 h-4 w-4" />
            重置为原文
          </button>
        </div>
      )}

      <section className="sticky bottom-0 z-20 border-t bg-card/95 px-3 py-2 shadow-[0_-10px_30px_rgba(15,23,42,0.12)] backdrop-blur sm:px-4">
        <audio
          ref={audioRef}
          src={apiUrl(`/api/media/${job.mediaFileId}/file`)}
          preload="metadata"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onTimeUpdate={(event) => setCurrentTimeMs(event.currentTarget.currentTime * 1000)}
          onLoadedMetadata={(event) => setAudioDurationSec(event.currentTarget.duration || 0)}
        />
        <div className="space-y-2">
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Button
                type="button"
                size="icon"
                className="h-9 w-9 shrink-0"
                onClick={togglePlayback}
                aria-label={isPlaying ? "暂停音频" : "播放音频"}
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </Button>
              <input
                aria-label="播放进度"
                className="min-w-0 flex-1 accent-primary"
                type="range"
                min={0}
                max={Math.max(audioDuration, 0)}
                step={0.05}
                value={progressValue}
                onInput={(event) => seekToMs(Number(event.currentTarget.value) * 1000)}
                onChange={(event) => seekToMs(Number(event.target.value) * 1000)}
              />
              <div className="w-[8.75rem] shrink-0 text-right text-xs text-muted-foreground">
                <p>{formatTimestamp(currentTimeMs)} / {formatTimestamp(audioDuration * 1000)}</p>
                <p className="truncate text-[11px]">
                  {activeSegment ? `第 ${activeSegment.idx + 1} 段 · ${formatTimestamp(activeSegment.startMs)}` : "未开始播放"}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              aria-expanded={playerDetailsVisible}
              title={playerAutoCompact ? "滚动后播放器保持紧凑，回到顶部可展开上下文" : undefined}
              onClick={togglePlayerDetails}
            >
              {playerAutoCompact ? "回到顶部看上下文" : playerDetailsVisible ? "收起上下文" : "展开上下文"}
              <ChevronDown className={cn("ml-2 h-4 w-4 transition-transform", playerDetailsVisible && "rotate-180")} />
            </Button>
          </div>
          {playerDetailsVisible && (
            <div className="grid max-h-[50dvh] gap-4 overflow-y-auto border-t pt-3 xl:grid-cols-[minmax(0,1fr)_360px]">
              <div className="min-w-0">
                <WaveformView mediaFileId={job.mediaFileId} currentTimeMs={currentTimeMs} durationSec={audioDuration} onSeek={seekToMs} />
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Button size="sm" variant="outline" onClick={() => jumpAudioBySeconds(-15)}>
                    -15s
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => jumpAudioBySeconds(15)}>
                    +15s
                  </Button>
                  <label className="flex min-w-[140px] items-center gap-2 text-xs text-muted-foreground">
                    倍速
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
                      value={playbackRate}
                      onChange={(event) => {
                        const next = Number(event.target.value) as (typeof playbackRates)[number];
                        setPlaybackRate(next);
                        if (audioRef.current) {
                          audioRef.current.playbackRate = next;
                        }
                      }}
                    >
                      {playbackRates.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}x
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex min-w-[220px] flex-1 items-center gap-2 text-xs text-muted-foreground">
                    音量
                    <button
                      type="button"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded border text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => setVolume((current) => (current === 0 ? 1 : 0))}
                      aria-label={volume === 0 ? "取消静音" : "静音"}
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                    <input
                      aria-label="音量"
                      className="min-w-0 flex-1 accent-primary"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(volume * 100)}
                      onChange={(event) => setVolume(Number(event.target.value) / 100)}
                    />
                    <span className="w-12 text-right">{volume === 0 ? "静音" : `${Math.round(volume * 100)}%`}</span>
                  </label>
                </div>
              </div>
              <div className="rounded-md border bg-muted/20 p-3">
                <p className="mb-3 text-sm font-medium">当前段上下文</p>
                {activeSegment ? (
                  <div className="space-y-3 text-sm leading-6">
                    <p className="text-xs text-muted-foreground">{previousSegment ? segmentText(previousSegment) : "前面没有分段"}</p>
                    <p className="font-semibold">{segmentText(activeSegment)}</p>
                    <p className="text-xs text-muted-foreground">{nextSegment ? segmentText(nextSegment) : "后面没有分段"}</p>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">未开始播放</p>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {applyRevisionConfirm && (
        <SimpleConfirmDialog
          title={`确认应用 ${applyRevisionConfirm.changedCount} 条修订?`}
          description="会把整理稿内容写入原文分段,覆盖这些分段的当前文本(包括手工修改),操作不可撤销。建议先用「导出此整理稿」或顶部「导出」备份当前内容。"
          busy={applyRevisionMutation.isPending}
          busyLabel="应用中..."
          confirmLabel="应用修订"
          onCancel={() => setApplyRevisionConfirm(null)}
          onConfirm={() => applyRevisionMutation.mutate(applyRevisionConfirm.revision)}
        />
      )}
      {batchReplacePrompt && (
        <BatchReplaceDialog
          prompt={batchReplacePrompt}
          busy={batchReplaceMutation.isPending}
          onReplaceAll={() => batchReplaceMutation.mutate({ from: batchReplacePrompt.from, to: batchReplacePrompt.to })}
          onSkip={() => {
            setBatchReplacePrompt(null);
            setActiveFrequentTerm(null);
          }}
          onCurrentOnly={() => {
            setBatchReplacePrompt(null);
            setActiveFrequentTerm(null);
          }}
        />
      )}
      {frequentTermEditPrompt && (
        <FrequentTermEditDialog
          prompt={frequentTermEditPrompt}
          busy={termReplaceMutation.isPending}
          onChange={(replacement) => setFrequentTermEditPrompt({ ...frequentTermEditPrompt, replacement })}
          onCancel={() => setFrequentTermEditPrompt(null)}
          onSubmit={() => termReplaceMutation.mutate(frequentTermEditPrompt)}
        />
      )}
      {precheckGuidance && (
        <PrecheckGuidanceDialog
          guidance={precheckGuidance}
          busy={precheckBusy}
          onPrimary={handlePrecheckGuidancePrimary}
          onSkip={handlePrecheckGuidanceSkip}
          onCancel={() => setPrecheckGuidanceRequest(null)}
        />
      )}
      {estimateOpen && estimateMutation.data && (
        <Suspense fallback={null}>
          <RevisionEstimateDialog
            estimate={estimateMutation.data}
            busy={fullRevisionMutation.isPending}
            onCancel={() => setEstimateOpen(false)}
            onConfirm={() =>
              fullRevisionMutation.mutate({
                mode: pendingRevisionMode,
                templateId: pendingTemplateId ?? undefined,
                profileId: selectedLlmProfileId || null,
                context: revisionContext,
              })
            }
          />
        </Suspense>
      )}
      {segmentRevisionTarget && (
        <SegmentRevisionModeDialog
          busy={segmentRevisionMutation.isPending}
          onClose={() => setSegmentRevisionTarget(null)}
          onSelect={(mode) => segmentRevisionMutation.mutate({ segmentId: segmentRevisionTarget, mode, profileId: selectedLlmProfileId || null })}
        />
      )}
    </div>
  );
}



function normalizeChapters(chapters: TranscriptChapter[], segments: TranscriptSegment[]) {
  return chapters
    .map((chapter) => {
      const startMs = clampChapterTime(chapter.startMs, segments);
      const endMs = clampChapterTime(chapter.endMs, segments);
      return {
        ...chapter,
        startMs,
        endMs: endMs > startMs ? endMs : startMs + 1000,
      };
    })
    .sort((a, b) => a.startMs - b.startMs);
}

function mergeById<T extends { id: string }>(items: T[]) {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}

function clampChapterTime(value: number, segments: TranscriptSegment[]) {
  if (Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return segments[0]?.startMs ?? 0;
}

function inferReplacement(beforeText: string, afterText: string, term: string) {
  const index = beforeText.indexOf(term);
  if (index < 0) {
    return null;
  }
  const prefix = beforeText.slice(0, index);
  const suffix = beforeText.slice(index + term.length);
  if (afterText.startsWith(prefix) && afterText.endsWith(suffix)) {
    return afterText.slice(prefix.length, afterText.length - suffix.length).trim();
  }
  return null;
}

function formatLlmProfileOption(profile: LlmProfile) {
  return `${profile.name} (${profile.providerKind}/${profile.model || "未填模型"})`;
}

function truncateText(value: string, maxChars: number) {
  const chars = Array.from(value);
  return chars.length > maxChars ? `${chars.slice(0, Math.max(0, maxChars - 1)).join("")}…` : value;
}

function modeFromTemplate(template: Pick<PromptTemplate, "name">) {
  if (template.name.includes("逐句")) {
    return fullRevisionModes[0]!;
  }
  if (template.name.includes("总结") || template.name.includes("归纳")) {
    return fullRevisionModes[2]!;
  }
  return fullRevisionModes[1]!;
}

type ExportPreference = {
  formats: TranscriptExportFormat[];
  options: TranscriptExportOptions;
};

const defaultExportPreference: ExportPreference = {
  formats: ["md", "txt"],
  options: {
    includeSummary: true,
    includeAiDraft: true,
    includeOriginalSegments: true,
    includeHighlights: false,
    highlightsOnly: false,
    includeSpeakerLabels: false,
    includeTimestamps: false,
  },
};

const exportContentOptions: Array<{ key: keyof TranscriptExportOptions; label: string }> = [
  { key: "includeSummary", label: "全文总结" },
  { key: "includeAiDraft", label: "AI 整理稿" },
  { key: "includeOriginalSegments", label: "原始分段" },
  { key: "includeHighlights", label: "包含精华收藏" },
  { key: "highlightsOnly", label: "只导出精华段落" },
  { key: "includeSpeakerLabels", label: "说话人标签" },
  { key: "includeTimestamps", label: "时间戳" },
];

function readExportPreference(): ExportPreference {
  const raw = safeReadStorage("workbench.exportPreference") ?? safeReadStorage("workbench.exportFormats");
  if (!raw) {
    return defaultExportPreference;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return {
        ...defaultExportPreference,
        formats: normalizeExportFormats(parsed),
      };
    }
    if (!parsed || typeof parsed !== "object") {
      return defaultExportPreference;
    }
    const value = parsed as Partial<ExportPreference>;
    return {
      formats: normalizeExportFormats(value.formats),
      options: {
        ...defaultExportPreference.options,
        ...(value.options ?? {}),
      },
    };
  } catch {
    return defaultExportPreference;
  }
}

function readPlaybackRatePreference(): (typeof playbackRates)[number] {
  const value = Number(safeReadStorage("workbench.playbackRate"));
  return playbackRates.includes(value as (typeof playbackRates)[number]) ? (value as (typeof playbackRates)[number]) : 1;
}

function readVolumePreference() {
  const value = Number(safeReadStorage("workbench.volume"));
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.min(Math.max(value, 0), 1);
}

function normalizeExportFormats(value: unknown): TranscriptExportFormat[] {
  if (!Array.isArray(value)) {
    return defaultExportPreference.formats;
  }
  const formats = value.filter((item): item is TranscriptExportFormat =>
    item === "md" || item === "txt" || item === "srt" || item === "vtt"
  );
  return formats.length > 0 ? formats : defaultExportPreference.formats;
}

function toggleExportFormat(current: TranscriptExportFormat[], format: TranscriptExportFormat) {
  return current.includes(format) ? current.filter((item) => item !== format) : [...current, format];
}

function nextExportOptions(current: TranscriptExportOptions, key: keyof TranscriptExportOptions): TranscriptExportOptions {
  const next = {
    ...current,
    [key]: !current[key],
  };
  if (key === "highlightsOnly" && next.highlightsOnly) {
    next.includeOriginalSegments = true;
    next.includeHighlights = false;
  }
  if (key === "includeHighlights" && next.includeHighlights) {
    next.highlightsOnly = false;
  }
  return next;
}

function formatExportName(format: TranscriptExportFormat) {
  if (format === "md") {
    return "笔记格式 (.md)";
  }
  if (format === "txt") {
    return "TXT";
  }
  if (format === "srt") {
    return "SRT 字幕";
  }
  return "VTT 字幕";
}

function findActiveSegmentIndex(segments: TranscriptSegment[], currentTimeMs: number) {
  if (segments.length === 0) {
    return -1;
  }
  const timeline = segments
    .map((segment, index) => ({ segment, index }))
    .sort((a, b) => a.segment.startMs - b.segment.startMs || a.index - b.index);

  if (currentTimeMs < timeline[0]!.segment.startMs) {
    return -1;
  }

  let low = 0;
  let high = timeline.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const item = timeline[mid]!;
    const next = timeline[mid + 1];
    const end = Math.max(item.segment.startMs + 1, next?.segment.startMs ?? item.segment.endMs);
    if (currentTimeMs < item.segment.startMs) {
      high = mid - 1;
    } else if (currentTimeMs >= end) {
      low = mid + 1;
    } else {
      return item.index;
    }
  }
  return timeline[Math.max(0, Math.min(low - 1, timeline.length - 1))]!.index;
}

function isEditableShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function sanitizeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "AI整理稿";
}
