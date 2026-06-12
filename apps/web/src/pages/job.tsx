import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  lazy,
  useMemo,
  useRef,
  useState,
  Suspense,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import type {
  Dictionary,
  FrequentTerm,
  PromptTemplate,
  RevisionErrorCategory,
  TranscriptJob,
  TranscriptChapter,
  TranscriptRevisionArticle,
  TranscriptRevisionDiffItem,
  ProjectTerm,
  TranscriptRevision,
  TranscriptSegment,
  TranscriptRevisionMode,
  TranscriptSummaryResult,
  LlmProfile,
  ReferenceMaterial,
} from "@local-stt/shared";
import WaveSurfer from "wavesurfer.js";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  ChevronDown,
  Copy,
  FileDown,
  Info,
  Keyboard,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  Star,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ExternalServiceDisclosure } from "@/components/external-service-disclosure";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { QueryErrorState } from "@/components/query-error-state";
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
  formatDuration,
  formatTransportName,
  formatJobStatusName,
  useDocumentTitle,
} from "./_shared";
import {
  buildPrecheckGuidance,
  cleanChapterTitle,
  deriveWorkbenchProgress,
  findArticleChapterForSummaryChapter,
  formatOverviewParagraphs,
  getOverviewVisibleSlice,
  getWorkbenchSummarySections,
  normalizeEditableText,
  OVERVIEW_VISIBLE_THRESHOLD,
  SUMMARY_CHAPTER_INITIAL_LIMIT,
  shouldScrollToRevisionResult,
  type PrecheckGuidance,
  type RevisionStatusSnapshot,
  type WorkbenchSummarySection,
  type WorkbenchSummarySectionId,
  type WorkbenchProgressStep,
} from "./job-helpers";
import { JobStatusBadge } from "@/components/job-status-badge";
import { TextToolbar, TextToolbarFrame, TextToolbarProvider, stripMarkdownFormatting, useTextToolbar } from "@/components/text-toolbar";
import { triggerBrowserDownload } from "@/lib/download";
import { notifyRevisionDone } from "@/lib/notification";
import { IfMode } from "@/lib/display-mode";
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
import { toErrorToast, toUserErrorMessage } from "@/lib/error-messages";
import { SimpleConfirmDialog } from "@/components/shared-dialogs";

const RevisionEstimateDialog = lazy(() =>
  import("@/components/revision-ui").then((module) => ({ default: module.RevisionEstimateDialog }))
);







const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
type JumpToSegmentHandler = (
  segmentId: string,
  startMs?: number,
  source?: "frequent_term" | "doubt",
  term?: string
) => void;

const fullRevisionModes: Array<{ mode: TranscriptRevisionMode; label: string; description: string }> = [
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

type BatchReplacePrompt = {
  from: string;
  to: string;
  remainingCount: number;
} | null;

type FrequentTermOccurrence = FrequentTerm["occurrences"][number];

type FrequentTermEditPrompt =
  | {
      source: "frequent_term";
      term: FrequentTerm;
      occurrence: FrequentTermOccurrence;
      scope: "current" | "all";
      replacement: string;
    }
  | {
      source: "doubt";
      term: string;
      segmentId: string;
      termStart: number;
      termEnd: number;
      context: string;
      replacement: string;
    }
  | null;

type PendingTermInput = {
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

type PendingActionKeyInput = {
  term: string;
  segmentId?: string;
  source: "frequent_term" | "doubt";
};

type PendingTermConfirmResult = {
  items: PendingTermInput[];
  created: number;
  updated: number;
  skipped: number;
  updatedSegments?: TranscriptSegment[];
  replacementMisses?: Array<{ segmentId: string; from: string; to: string }>;
};

type DoubtRevisionDiffItem = TranscriptRevisionDiffItem & {
  term?: string | null;
  suggestedTerm?: string | null;
};

function pendingItemKey(item: PendingActionKeyInput) {
  return `${item.source}:${item.term}:${item.segmentId ?? ""}`;
}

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

function getDoubtTerm(item: DoubtRevisionDiffItem) {
  return extractDoubtTermFromText(item.term) || extractDoubtTermFromText(item.revisedText) || extractDoubtTermFromText(item.note);
}

function getDoubtSuggestedTerm(item: DoubtRevisionDiffItem) {
  const originalTerm = getDoubtTerm(item);
  const suggestedTerm = extractDoubtTermFromText(item.suggestedTerm);
  return suggestedTerm && suggestedTerm !== originalTerm ? suggestedTerm : "";
}

function getDoubtContext(item: DoubtRevisionDiffItem, term = getDoubtTerm(item)) {
  const revisedText = item.revisedText.trim();
  if (revisedText && revisedText !== term) {
    return revisedText;
  }
  return item.originalText.trim();
}

function doubtItemKey(item: DoubtRevisionDiffItem) {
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

function getVisibleDoubtItems(items: TranscriptRevisionDiffItem[], processedKeys: Set<string>) {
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

type PendingIgnoreInput = {
  key: string;
  input: {
    term?: string;
    segmentId?: string;
    source: "frequent_term" | "doubt";
  };
};

type PendingBulkAction =
  | {
      kind: "ignore";
      label: string;
      items: PendingIgnoreInput[];
    }
  | {
      kind: "add";
      label: string;
      items: PendingTermInput[];
    }
  | {
      kind: "postcheck-ignore";
      label: string;
      items: Array<{ revisionId: string; segmentId: string }>;
    };

type EstimateRequest = {
  mode: TranscriptRevisionMode;
  confirm: boolean;
  templateId?: string;
  profileId?: string | null;
  context?: RevisionContextSelection;
};

type RevisionContextSelection = {
  dictionaryIds?: string[];
  referenceIds?: string[];
};

function isRevisionArticleDiff(diff: TranscriptRevision["diff"]): diff is TranscriptRevisionArticle {
  return !Array.isArray(diff) && typeof diff.article === "string" && Array.isArray(diff.chapters);
}

function getRevisionDiffItems(revision: TranscriptRevision): TranscriptRevisionDiffItem[] {
  return Array.isArray(revision.diff) ? revision.diff : [];
}

function getRevisionCreatedAtValue(revision: TranscriptRevision) {
  const value = Date.parse(revision.createdAt);
  return Number.isFinite(value) ? value : 0;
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
  const autoOpenedPrecheckJobIdRef = useRef<string | null>(null);
  const jobNameRef = useRef("AI 整理任务");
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
  const [activeFrequentTerm, setActiveFrequentTerm] = useState<FrequentTerm | null>(null);
  const [batchReplacePrompt, setBatchReplacePrompt] = useState<BatchReplacePrompt>(null);
  const [frequentTermEditPrompt, setFrequentTermEditPrompt] = useState<FrequentTermEditPrompt>(null);
  const [precheckGuidanceRequest, setPrecheckGuidanceRequest] = useState<PrecheckGuidanceRequest | null>(null);
  const [frequentPanelHighlightSeq, setFrequentPanelHighlightSeq] = useState(0);
  const [mobilePane, setMobilePane] = useState<"player" | "text" | "pending">("text");
  const [playerDetailsOpen, setPlayerDetailsOpen] = useStoredState(
    "workbench.playerDetailsOpen",
    false,
    parseStoredBoolean,
    serializeStoredBoolean
  );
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

  const jobQuery = useQuery({
    queryKey: ["job", id],
    queryFn: () => getJob(id!),
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data?.status === "running" ? 3000 : false),
  });
  useDocumentTitle(jobQuery.data?.mediaName ? `${jobQuery.data.mediaName} · ${appTitle}` : `工作台 · ${appTitle}`);
  const segmentsQuery = useQuery({
    queryKey: ["job", id, "segments"],
    queryFn: () => getJobSegments(id!),
    enabled: Boolean(id),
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
    queryKey: ["job", id, "frequent-terms", frequentThreshold],
    queryFn: () => getFrequentTerms(id!, frequentThreshold),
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
  const projectTermMarks = useMemo(() => projectTermsQuery.data?.items ?? [], [projectTermsQuery.data]);
  const llmProfiles = useMemo(() => llmProfilesQuery.data ?? [], [llmProfilesQuery.data]);
  const revisions = useMemo(() => revisionsQuery.data ?? [], [revisionsQuery.data]);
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
  const selectedRevision = revisionsByMode.get(selectedAiMode) ?? null;
  const selectedRevisionId = selectedRevision?.id ?? null;
  const selectedRevisionStatus = selectedRevision?.status ?? null;
  const summaryRevision = revisionsByMode.get("summary") ?? null;
  const doubtRevision = revisionsByMode.get("doubts") ?? null;
  const summaryResult = (summaryRevision?.contentJson ?? summaryRevision?.resultJson ?? null) as TranscriptSummaryResult | null;
  const frequentTermsResult = frequentTermsQuery.data ?? null;
  const frequentTerms = useMemo(() => frequentTermsResult?.items ?? [], [frequentTermsResult]);
  useEffect(() => {
    setIgnoredPendingKeys([]);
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
    if (!id || !selectedRevisionId || (selectedRevisionStatus !== "pending" && selectedRevisionStatus !== "running")) {
      return;
    }

    let cancelled = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const revisionId = selectedRevisionId;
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
  }, [id, queryClient, selectedRevisionId, selectedRevisionStatus]);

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
      const result: PendingTermConfirmResult = { items, created: 0, updated: 0, skipped: 0, updatedSegments: [], replacementMisses: [] };
      if (items.length === 0) {
        return result;
      }
      if (!id) {
        throw new Error("找不到当前任务");
      }

      return confirmPendingTermsToDictionary(id, items);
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

  const handleSegmentSaved = useCallback(
    (updated: TranscriptSegment, beforeText?: string, afterText?: string) => {
      updateSegmentCache(updated);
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
      if (remainingCount > 1) {
        setBatchReplacePrompt({
          from: activeFrequentTerm.term,
          to: replacement,
          remainingCount: remainingCount - 1,
        });
      }
    },
    [activeFrequentTerm, frequentTerms, updateSegmentCache]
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["job", id, "segments"] });
    },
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
    setFrequentPanelOpen(true);
  }, [id, jobQuery.data?.status, precheckStatus, segmentsQuery.data, segmentsQuery.isLoading, setFrequentPanelOpen]);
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
  const beginFullRevision = useCallback(
    (mode: TranscriptRevisionMode, confirm = true, templateId?: string, options: { bypassPrecheck?: boolean } = {}) => {
      if (!options.bypassPrecheck && mode !== "doubts" && precheckGateActive) {
        setPrecheckGuidanceRequest({ mode, confirm, templateId });
        return;
      }
      setSelectedAiMode(mode);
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
      const index = deferredSegments.findIndex((segment) => segment.id === segmentId);
      if (index >= 0) {
        rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
        const segment = deferredSegments[index];
        seekToMs(startMs ?? segment?.startMs ?? 0);
        window.setTimeout(() => textareaRefs.current.get(segmentId)?.focus(), 80);
      } else if (typeof startMs === "number") {
        seekToMs(startMs);
      }
      if (id) {
        void recordPendingAction(id, { action: "jump", segmentId, term, source });
      }
    },
    [deferredSegments, id, rowVirtualizer, seekToMs]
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
      const target = event.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement;

      if (event.key === " " && !isTyping) {
        event.preventDefault();
        togglePlayback();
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
  }, [changePlaybackRate, togglePlayback]);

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
  const handleAiModeSelected = (mode: TranscriptRevisionMode) => {
    setSelectedAiMode(mode);
    if (revisionsByMode.has(mode) || job.status !== "succeeded" || segments.length === 0 || revisionBusy || estimateMutation.isPending) {
      return;
    }
    beginFullRevision(mode);
  };

  return (
    <div
      className={cn(
        "min-h-[calc(100dvh-3.5rem)] space-y-4 px-3 py-3 animate-fade-in sm:px-4 xl:min-h-screen",
        playerDetailsOpen ? "pb-[34rem] md:pb-[28rem]" : "pb-36 md:pb-28"
      )}
    >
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
            <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto] lg:col-span-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <JobStatusBadge status={job.status} />
                <Badge variant="outline" className="hidden sm:inline-flex">{formatProviderName(job.provider)}</Badge>
                <Badge variant={job.transport === "flash" ? "info" : "secondary"} className="hidden sm:inline-flex">{formatTransportName(job.transport)}</Badge>
                <Badge variant="outline" className="hidden font-normal md:inline-flex">
                  已应用 {job.hotwordCount ?? 0} 个热词
                </Badge>
                <span className="text-xs text-muted-foreground">
                  已编辑 {editedCount} / {segments.length}
                </span>
                <Badge variant="outline" className="font-normal">自动保存</Badge>
                <Badge variant={markedSegments.length > 0 ? "warning" : "outline"} className="font-normal">
                  精华 {markedSegments.length}
                </Badge>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                {workbenchProgress.visible && (
                  <WorkbenchProgressBar
                    steps={workbenchProgress.steps}
                    pendingPrecheckCount={workbenchProgress.pendingPrecheckCount}
                    precheckBusy={precheckBusy}
                    onRunPrecheck={() => precheckRevisionMutation.mutate()}
                    onOpenPending={revealFrequentPanel}
                    onStartRevision={() => beginFullRevision(selectedAiMode)}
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
                      <Button type="button" variant="outline" size="sm" disabled={exportSelectedMutation.isPending || segments.length === 0}>
                        {exportSelectedMutation.isPending ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <FileDown className="mr-2 h-4 w-4" />
                        )}
                        导出
                        <ChevronDown className="ml-2 h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-64">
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
                          disabled={exportPreference.formats.length === 0 || exportSelectedMutation.isPending}
                          onClick={() => exportSelectedMutation.mutate(exportPreference)}
                        >
                          {exportSelectedMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
                          开始导出
                        </Button>
                      </div>
                      {canSyncToObsidian && (
                        <div className="px-2 pb-2">
                          <Button
                            type="button"
                            variant="outline"
                            className="w-full"
                            disabled={obsidianSyncMutation.isPending}
                            onClick={() => obsidianSyncMutation.mutate()}
                          >
                            {obsidianSyncMutation.isPending ? "正在同步到 Obsidian..." : "同步到 Obsidian"}
                          </Button>
                        </div>
                      )}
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
        <div className="grid grid-cols-3 rounded-md border bg-card p-1">
          {[
            ["player", "播放"],
            ["text", "文本"],
            ["pending", "待确认"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={cn(
                "rounded px-3 py-2 text-sm",
                mobilePane === key ? "bg-primary text-primary-foreground" : "text-muted-foreground"
              )}
              onClick={() => setMobilePane(key as typeof mobilePane)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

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

      <section className={cn("rounded-lg border bg-card p-4", mobilePane !== "text" && "hidden md:block")}>
        <ChapterStrip chapters={chapters} currentTimeMs={currentTimeMs} segments={deferredSegments} onJumpToSegment={jumpToSegment} />
      </section>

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

      <div id="workbench-editor-grid" className={cn("grid w-full scroll-mt-72 gap-4 xl:grid-cols-[minmax(420px,42fr)_minmax(0,58fr)]", mobilePane !== "text" && "hidden md:grid")}>
        <TextToolbarProvider>
          <TextToolbarFrame>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="text-base font-medium">原始转写分段</h2>
              <p className="text-xs text-muted-foreground">
                {segmentsQuery.isLoading ? "正在加载分段..." : `${segments.length} 段`}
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
                      onClick={() => applyRevisionMutation.mutate(selectedRevision)}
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

      <section className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-3 py-2 shadow-[0_-10px_30px_rgba(15,23,42,0.12)] backdrop-blur md:left-14 sm:px-4">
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
        <div className="mx-auto max-w-[1440px]">
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <div className="min-w-0 md:w-64">
              <p className="truncate text-sm font-medium">播放器与上下文</p>
              <p className="truncate text-xs text-muted-foreground">
                {activeSegment ? `当前第 ${activeSegment.idx + 1} 段 · ${formatTimestamp(activeSegment.startMs)}` : "未开始播放"}
              </p>
            </div>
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
              <span className="w-[7.5rem] shrink-0 text-right text-xs text-muted-foreground">
                {formatTimestamp(currentTimeMs)} / {formatTimestamp(audioDuration * 1000)}
              </span>
            </div>
            <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => setPlayerDetailsOpen((current) => !current)}>
              {playerDetailsOpen ? "收起上下文" : "展开上下文"}
              <ChevronDown className={cn("ml-2 h-4 w-4 transition-transform", playerDetailsOpen && "rotate-180")} />
            </Button>
          </div>
          {playerDetailsOpen && (
            <div className="mt-3 grid max-h-[70dvh] gap-4 overflow-y-auto border-t pt-3 xl:grid-cols-[minmax(0,1fr)_360px]">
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

function JobHotwordSnapshotPanel({ job }: { job: TranscriptJob }) {
  const snapshot = job.hotwordSnapshot;
  if (!snapshot) {
    return (
      <section className="rounded-lg border bg-card/95 px-4 py-3 text-sm shadow-sm backdrop-blur">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <div>
            <p className="font-medium">本次热词快照</p>
            <p className="mt-1 text-muted-foreground">
              这个任务只记录到热词数量 {job.hotwordCount ?? 0}，没有完整快照。新创建的任务会保存“本次实际使用了哪些已确认热词”。
            </p>
          </div>
        </div>
      </section>
    );
  }

  const groups = snapshot.items.reduce((result, item) => {
    const key = item.sourceLabel || formatJobHotwordSource(item.source);
    const current = result.get(key) ?? [];
    current.push(item);
    result.set(key, current);
    return result;
  }, new Map<string, typeof snapshot.items>());
  const visibleItems = snapshot.items.slice(0, 80);

  return (
    <section className="rounded-lg border bg-card/95 px-4 py-3 shadow-sm backdrop-blur">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-sm font-medium">本次热词快照</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            创建任务时已固定快照，只把已确认热词传给识别引擎。后续词库变化不会改写这次任务的记录。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="success">已传入 {snapshot.includedCount}</Badge>
          {snapshot.filteredCount > 0 ? <Badge variant="warning">格式拦截 {snapshot.filteredCount}</Badge> : null}
          {snapshot.clippedCount > 0 ? <Badge variant="warning">超上限 {snapshot.clippedCount}</Badge> : null}
          <Badge variant="outline">{formatHotwordSnapshotTime(snapshot.generatedAt)}</Badge>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
        {Array.from(groups.entries()).map(([label, items]) => (
          <span key={label} className="rounded-full border bg-background px-2.5 py-1">
            {label} {items.length}
          </span>
        ))}
      </div>
      {visibleItems.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">本次没有可传入的已确认热词。</p>
      ) : (
        <div className="mt-3 max-h-28 overflow-auto rounded-md border bg-background p-2">
          <div className="flex flex-wrap gap-1.5">
            {visibleItems.map((item) => (
              <span key={`${item.source}:${item.word}`} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" title={item.sourceLabel}>
                {item.word}
              </span>
            ))}
            {snapshot.items.length > visibleItems.length ? (
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                还有 {snapshot.items.length - visibleItems.length} 个
              </span>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function formatJobHotwordSource(source: NonNullable<TranscriptJob["hotwordSnapshot"]>["items"][number]["source"]) {
  if (source === "common_dictionary") return "通用词汇";
  if (source === "selected_dictionary") return "本次选择词典";
  if (source === "reference_material") return "关联参考资料";
  return "项目术语";
}

function formatHotwordSnapshotTime(value: string) {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) {
    return "快照时间未知";
  }
  return time.toLocaleString("zh-CN", { hour12: false });
}

type SegmentRowProps = {
  segment: TranscriptSegment;
  virtualIndex: number;
  isCurrent: boolean;
  style: CSSProperties;
  measureElement: (node: HTMLDivElement | null) => void;
  registerTextarea: (segmentId: string, node: HTMLTextAreaElement | null) => void;
  onSaved: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
  onFocusSegment: (segmentId: string | null) => void;
  onFocusRelative: (segmentId: string, offset: number) => void;
  onJump: (ms: number) => void;
  onRevise: (segmentId: string) => void;
  onToggleMarked: (segment: TranscriptSegment) => void;
  revisingSegmentId: string | null;
  projectTerms: ProjectTerm[];
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>, segment: TranscriptSegment) => void;
};

function WaveformView({
  mediaFileId,
  currentTimeMs,
  durationSec,
  onSeek,
}: {
  mediaFileId: string;
  currentTimeMs: number;
  durationSec: number;
  onSeek: (ms: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const waveSurferRef = useRef<WaveSurfer | null>(null);
  const onSeekRef = useRef(onSeek);

  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }
    const abortController = new AbortController();
    const waveSurfer = WaveSurfer.create({
      container: containerRef.current,
      url: apiUrl(`/api/media/${mediaFileId}/file`),
      fetchParams: { signal: abortController.signal },
      height: 72,
      waveColor: "#93c5fd",
      progressColor: "#2563eb",
      cursorColor: "#0f172a",
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      interact: true,
    });
    waveSurferRef.current = waveSurfer;
    const unlisten = waveSurfer.on("click", (relativeX) => {
      const duration = waveSurfer.getDuration() || durationSec;
      onSeekRef.current(relativeX * duration * 1000);
    });
    const unlistenError = waveSurfer.on("error", (error) => {
      if (isAbortError(error)) {
        return;
      }
      console.warn("WaveSurfer 加载失败", error);
    });
    return () => {
      abortController.abort();
      unlistenError();
      unlisten();
      waveSurfer.unAll();
      waveSurfer.destroy();
      waveSurferRef.current = null;
    };
  }, [durationSec, mediaFileId]);

  useEffect(() => {
    const waveSurfer = waveSurferRef.current;
    if (!waveSurfer) {
      return;
    }
    const currentSec = currentTimeMs / 1000;
    if (Math.abs(waveSurfer.getCurrentTime() - currentSec) > 0.75) {
      waveSurfer.setTime(currentSec);
    }
  }, [currentTimeMs]);

  return <div ref={containerRef} className="min-h-[72px] rounded-md border bg-background px-2 py-2" />;
}

function isAbortError(error: unknown) {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error
      ? error.name === "AbortError"
      : false;
}

function WorkbenchProgressBar({
  steps,
  pendingPrecheckCount,
  precheckBusy,
  onRunPrecheck,
  onOpenPending,
  onStartRevision,
}: {
  steps: WorkbenchProgressStep[];
  pendingPrecheckCount: number;
  precheckBusy: boolean;
  onRunPrecheck: () => void;
  onOpenPending: () => void;
  onStartRevision: () => void;
}) {
  const precheckStep = steps.find((step) => step.id === "precheck");
  const revisionStep = steps.find((step) => step.id === "revision");

  return (
    <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5 text-sm">
        {steps.map((step, index) => (
          <div key={step.id} className="flex items-center gap-1.5">
            <div
              className={cn(
                "flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs",
                step.status === "done" && "border-emerald-200 bg-emerald-50 text-emerald-900",
                step.status === "current" && "border-primary/40 bg-primary/10 text-primary",
                step.status === "pending" && "bg-muted/40 text-muted-foreground"
              )}
            >
              <span className="font-medium">{step.status === "done" ? "✓" : index + 1}</span>
              <span>{step.label}</span>
              {step.status === "current" ? <Badge variant="outline">进行中</Badge> : null}
            </div>
            {index < steps.length - 1 ? <span className="text-xs text-muted-foreground">→</span> : null}
          </div>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {pendingPrecheckCount > 0 ? (
            <span className="text-xs text-muted-foreground">{pendingPrecheckCount} 项待处理</span>
          ) : null}
          {precheckStep?.status === "current" ? (
            <Button
              type="button"
              size="sm"
              variant={precheckStep.action === "open_pending" ? "outline" : "default"}
              disabled={precheckBusy && precheckStep.action === "run_precheck"}
              onClick={precheckStep.action === "open_pending" ? onOpenPending : onRunPrecheck}
            >
              {precheckBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {precheckStep.action === "open_pending" ? "处理疑点" : "开始词组核对"}
            </Button>
          ) : null}
          {revisionStep?.status === "current" ? (
            <Button type="button" size="sm" onClick={onStartRevision}>
              开始整理
            </Button>
          ) : null}
        </div>
    </div>
  );
}

function PrecheckGuidanceDialog({
  guidance,
  busy,
  onPrimary,
  onSkip,
  onCancel,
}: {
  guidance: PrecheckGuidance;
  busy: boolean;
  onPrimary: () => void;
  onSkip: () => void;
  onCancel: () => void;
}) {
  const primaryBusy = busy && guidance.primaryAction === "start_precheck";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{guidance.title}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{guidance.description}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button type="button" variant="outline" onClick={onSkip}>
            跳过核对直接整理
          </Button>
          <Button type="button" disabled={primaryBusy} onClick={onPrimary}>
            {primaryBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {guidance.primaryLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function WorkbenchSummaryCard({
  className,
  revision,
  result,
  segments,
  regenerateDisabled,
  regenerateTitle,
  onJumpToSegment,
  polishedRevisionReady,
  polishedRevisionHasArticle,
  onJumpToRevisionChapter,
  targetDictionaryId,
  addedTermSet,
  addingTermKey,
  addingTermBusy,
  onAddSummaryTerm,
  onRegenerate,
}: {
  className?: string;
  revision: TranscriptRevision | null;
  result: TranscriptSummaryResult | null;
  segments: TranscriptSegment[];
  regenerateDisabled: boolean;
  regenerateTitle?: string;
  onJumpToSegment: JumpToSegmentHandler;
  polishedRevisionReady: boolean;
  polishedRevisionHasArticle: boolean;
  onJumpToRevisionChapter: (chapter: TranscriptChapter) => void;
  targetDictionaryId: string;
  addedTermSet: Set<string>;
  addingTermKey: string | null;
  addingTermBusy: boolean;
  onAddSummaryTerm: (term: TranscriptSummaryResult["terms"][number]) => void;
  onRegenerate: () => void;
}) {
  const sections = useMemo(() => getWorkbenchSummarySections(result), [result]);
  const sectionStateKey = sections.map((section) => `${section.id}:${section.count}:${section.defaultOpen}`).join("|");
  const [openSections, setOpenSections] = useState<Record<WorkbenchSummarySectionId, boolean>>(() => createSummarySectionState(sections));
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [chaptersExpanded, setChaptersExpanded] = useState(false);
  const lastSectionStateKeyRef = useRef(sectionStateKey);

  useEffect(() => {
    if (lastSectionStateKeyRef.current === sectionStateKey) {
      return;
    }
    lastSectionStateKeyRef.current = sectionStateKey;
    setOpenSections(createSummarySectionState(sections));
    setChaptersExpanded(false);
  }, [sectionStateKey, sections]);

  const toggleSection = (sectionId: WorkbenchSummarySectionId) => {
    setOpenSections((current) => ({ ...current, [sectionId]: !current[sectionId] }));
  };

  const overviewParagraphs = result?.overview ? formatOverviewParagraphs(result.overview) : [];
  const overviewSlice = getOverviewVisibleSlice(overviewParagraphs, overviewExpanded);
  const visibleChapters = result ? (chaptersExpanded ? result.chapters : result.chapters.slice(0, SUMMARY_CHAPTER_INITIAL_LIMIT)) : [];
  const hasContent = sections.some((section) => section.visible);
  const isRunning = revision?.status === "pending" || revision?.status === "running";
  const revisionChapterButtonTitle = !polishedRevisionReady
    ? "先生成通顺流畅整理稿"
    : !polishedRevisionHasArticle
      ? "当前整理稿没有章节锚点"
      : undefined;
  const termAddDisabledTitle = !targetDictionaryId
    ? "请先到下方「待确认 → 参考词库」下拉里选一个目标词库"
    : undefined;

  useEffect(() => {
    setOverviewExpanded(false);
  }, [result?.overview]);

  return (
    <section className={cn("rounded-lg border bg-card p-4", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">全文总结归纳</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {revision ? `${formatJobStatusName(revision.status)} · ${formatRevisionModeName(revision.mode)}` : "还没有生成总结"}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={regenerateDisabled}
          title={regenerateTitle}
          onClick={onRegenerate}
        >
          {revision ? "重新生成总结" : "生成总结"}
        </Button>
      </div>

      {isRunning ? (
        <p className="mt-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-primary">
          正在生成总结，完成后会自动显示全文概要和章节。
        </p>
      ) : hasContent && result ? (
        <>
        <div className="mt-4 flex flex-wrap gap-2">
          {sections
            .filter((section) => section.visible)
            .map((section) => (
              <Badge key={section.id} variant={section.defaultOpen ? "secondary" : "outline"} className="font-normal">
                {section.label} {section.count}
              </Badge>
            ))}
        </div>
        <div className="mt-3 space-y-3">
          {sections.map((section) => {
            if (!section.visible) {
              return null;
            }
            const open = openSections[section.id];
            return (
              <SummaryFoldSection
                key={section.id}
                label={section.label}
                count={section.count}
                open={open}
                onToggle={() => toggleSection(section.id)}
              >
                {section.id === "overview" && (
                  <div className="space-y-3 text-sm leading-6">
                    <div className={cn("space-y-2 pr-1", overviewExpanded ? "max-h-[70dvh] overflow-auto" : "max-h-40 overflow-hidden")}>
                      {overviewSlice.items.map((paragraph, index) => (
                        <p key={`${paragraph}-${index}`}>{paragraph}</p>
                      ))}
                    </div>
                    {overviewSlice.total > OVERVIEW_VISIBLE_THRESHOLD && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setOverviewExpanded((current) => !current)}>
                        {overviewExpanded ? "收起概要 ▲" : `查看全部 ${overviewSlice.total} 段 ▼`}
                      </Button>
                    )}
                  </div>
                )}

                {section.id === "chapters" && (
                  <div className="space-y-3">
                    {visibleChapters.map((chapter, index) => {
                      const segment = findClosestSegmentByMs(segments, chapter.startMs);
                      return (
                        <article key={`${chapter.title}-${chapter.startMs}-${index}`} className="rounded-md border bg-background/70 p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="min-w-0 text-sm font-semibold">{index + 1}. {cleanChapterTitle(chapter.title)}</p>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!segment}
                                title={segment ? `跳到 ${formatTimestamp(segment.startMs, true)}` : "找不到对应原文段"}
                                onClick={() => {
                                  if (segment) {
                                    onJumpToSegment(segment.id, chapter.startMs);
                                  }
                                }}
                              >
                                在原文中查看 →
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!polishedRevisionReady || !polishedRevisionHasArticle}
                                title={revisionChapterButtonTitle}
                                onClick={() => onJumpToRevisionChapter(chapter)}
                              >
                                在整理稿中查看 →
                              </Button>
                            </div>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatTimestamp(chapter.startMs)} - {formatTimestamp(chapter.endMs)}
                          </p>
                          {chapter.points.length > 0 && (
                            <ul className="mt-2 space-y-1 text-sm leading-6 text-muted-foreground">
                              {chapter.points.map((point, pointIndex) => (
                                <li key={`${point}-${pointIndex}`}>- {stripSummaryListMarker(point)}</li>
                              ))}
                            </ul>
                          )}
                        </article>
                      );
                    })}
                    {result.chapters.length > SUMMARY_CHAPTER_INITIAL_LIMIT && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setChaptersExpanded((current) => !current)}>
                        {chaptersExpanded ? "收起章节 ▲" : `查看全部 ${result.chapters.length} 章 ▼`}
                      </Button>
                    )}
                  </div>
                )}

                {section.id === "terms" && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {result.terms.map((term, index) => {
                      const termKey = targetDictionaryId ? `${targetDictionaryId}:${term.term}` : "";
                      const added = Boolean(termKey && addedTermSet.has(termKey));
                      const addingThisTerm = Boolean(termKey && addingTermKey === termKey);
                      return (
                        <div key={`${term.term}-${index}`} className="rounded-md border bg-background/70 p-3 text-sm">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium">{term.term}</span>
                              <span className="text-muted-foreground">：{term.explanation}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {added && <Badge variant="success">已入库 ✓</Badge>}
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={!targetDictionaryId || added || addingTermBusy}
                                title={added ? "已加入当前词库" : termAddDisabledTitle}
                                onClick={() => onAddSummaryTerm(term)}
                              >
                                {addingThisTerm ? "入库中..." : "+ 入词库"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {section.id === "actionItems" && (
                  <div className="space-y-2">
                    <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                      行动建议会优先结合本次音频和已启用的 AI 记忆；建议正文中应标明「来源：本次音频 / 记忆 / 资料」。
                    </p>
                    <ul className="space-y-1 text-sm leading-6">
                      {result.actionItems.map((item, index) => (
                        <li key={`${item}-${index}`} className="flex gap-2">
                          <span className="text-primary">✓</span>
                          <span>{stripSummaryListMarker(item)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {section.id === "keyPoints" && (
                  <ul className="space-y-1 text-sm leading-6">
                    {result.keyPoints.map((item, index) => (
                      <li key={`${item}-${index}`}>• {stripSummaryListMarker(item)}</li>
                    ))}
                  </ul>
                )}
              </SummaryFoldSection>
            );
          })}
        </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">转写完成后会自动生成全文概要、重点和章节依据。</p>
      )}
    </section>
  );
}

function SummaryFoldSection({
  label,
  count,
  open,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-md border bg-background/50">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-medium"
        onClick={onToggle}
      >
        <span>
          {label} ({count})
        </span>
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="border-t px-3 py-3">{children}</div>}
    </section>
  );
}

function createSummarySectionState(sections: WorkbenchSummarySection[]) {
  return sections.reduce<Record<WorkbenchSummarySectionId, boolean>>(
    (acc, section) => {
      acc[section.id] = section.defaultOpen;
      return acc;
    },
    {
      overview: false,
      chapters: false,
      terms: false,
      actionItems: false,
      keyPoints: false,
    }
  );
}

function stripSummaryListMarker(value: string) {
  return value.replace(/^\s*[-•✓]\s*/, "").trim();
}

function RevisionContextSelector({
  dictionaries,
  commonDictionaries,
  references,
  selectedDictionaryIds,
  selectedReferenceIds,
  saving,
  onToggleDictionary,
  onToggleReference,
  onRefresh,
}: {
  dictionaries: Dictionary[];
  commonDictionaries: Dictionary[];
  references: ReferenceMaterial[];
  selectedDictionaryIds: string[];
  selectedReferenceIds: string[];
  saving: boolean;
  onToggleDictionary: (id: string) => void;
  onToggleReference: (id: string) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"dictionaries" | "references" | "common">("dictionaries");
  const selectedDictionaryCount = selectedDictionaryIds.length;
  const selectedReferenceCount = selectedReferenceIds.length;
  const availableDictionaryCount = dictionaries.length;
  const selectedDictionaryTerms = dictionaries
    .filter((dictionary) => selectedDictionaryIds.includes(dictionary.id))
    .reduce((sum, dictionary) => sum + dictionaryTermCount(dictionary), 0);
  const selectedReferenceTerms = references
    .filter((reference) => selectedReferenceIds.includes(reference.id))
    .reduce((sum, reference) => sum + referenceTermCount(reference), 0);
  const commonTermCount = commonDictionaries.reduce((sum, dictionary) => sum + dictionaryTermCount(dictionary), 0);
  const estimatedTerms = selectedDictionaryTerms + selectedReferenceTerms + commonTermCount;
  const tabs = [
    { key: "dictionaries" as const, label: "参考词库", count: dictionaries.length },
    { key: "references" as const, label: "参考资料", count: references.length },
    { key: "common" as const, label: "通用词汇", count: commonDictionaries.length },
  ];
  return (
    <div className="basis-full rounded-lg border bg-background/80">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          {saving ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <BookOpen className="h-4 w-4 text-muted-foreground" />}
          <span className="font-medium">本次参考</span>
          <Badge variant={selectedDictionaryCount > 0 ? "secondary" : "outline"}>
            已选词库 {selectedDictionaryCount}/{availableDictionaryCount}
          </Badge>
          <Badge variant="outline">资料 {selectedReferenceCount}</Badge>
          <Badge variant="outline">通用 {commonDictionaries.length}</Badge>
          <span className="truncate text-xs text-muted-foreground">约 {estimatedTerms} 个词</span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen((current) => !current)}>
          {open ? "收起" : "调整"}
          <ChevronDown className={cn("ml-2 h-4 w-4", open && "rotate-180")} />
        </Button>
      </div>
      {open && (
        <div className="grid border-t md:grid-cols-[180px_minmax(0,1fr)]">
          <div className="border-b p-2 md:border-b-0 md:border-r">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm",
                  tab === item.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
                onClick={() => setTab(item.key)}
              >
                <span>{item.label}</span>
                <span className="text-xs opacity-80">{item.count}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0 p-3">
            <div className="max-h-72 space-y-2 overflow-auto pr-1">
              {tab === "dictionaries" &&
                (dictionaries.length === 0 ? (
                  <ReferenceContextEmptyState label="词库" onRefresh={onRefresh} />
                ) : (
                  dictionaries.map((dictionary) => (
                    <ReferenceContextCard
                      key={dictionary.id}
                      name={dictionary.name}
                      count={dictionaryTermCount(dictionary)}
                      updatedAt={dictionary.updatedAt}
                      checked={selectedDictionaryIds.includes(dictionary.id)}
                      onToggle={() => onToggleDictionary(dictionary.id)}
                    />
                  ))
                ))}
              {tab === "references" &&
                (references.length === 0 ? (
                  <ReferenceContextEmptyState label="参考资料" onRefresh={onRefresh} />
                ) : (
                  references.map((reference) => (
                    <ReferenceContextCard
                      key={reference.id}
                      name={reference.name}
                      count={referenceTermCount(reference)}
                      updatedAt={reference.updatedAt}
                      checked={selectedReferenceIds.includes(reference.id)}
                      onToggle={() => onToggleReference(reference.id)}
                    />
                  ))
                ))}
              {tab === "common" &&
                (commonDictionaries.length === 0 ? (
                  <ReferenceContextEmptyState label="通用词汇" onRefresh={onRefresh} />
                ) : (
                  commonDictionaries.map((dictionary) => (
                    <ReferenceContextCard
                      key={dictionary.id}
                      name={dictionary.name}
                      count={dictionaryTermCount(dictionary)}
                      updatedAt={dictionary.updatedAt}
                      checked
                      readOnly
                    />
                  ))
                ))}
            </div>
            <p className="mt-3 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              本次整理将合并 {selectedDictionaryCount} 个已选词库 + {selectedReferenceCount} 个资料 + {commonDictionaries.length} 个通用词库的热词，约 {estimatedTerms} 个词。
              {availableDictionaryCount > 0 && selectedDictionaryCount === 0 ? " 当前没有选中项目/专业词库，可点“调整”加入。" : ""}
            </p>
          </div>
        </div>
      )}
    </div>
  );

}

function ReferenceContextEmptyState({ label, onRefresh }: { label: string; onRefresh: () => void }) {
  return (
    <div className="rounded-md border px-3 py-4 text-sm text-muted-foreground">
      <p>本工作区还没有可选{label}，先到记忆中心创建。</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" asChild>
          <Link to="/app/dictionaries">去记忆中心 →</Link>
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onRefresh}>
          刷新列表
        </Button>
      </div>
    </div>
  );
}

function ReferenceContextCard({
  name,
  count,
  updatedAt,
  checked,
  readOnly,
  onToggle,
}: {
  name: string;
  count: number;
  updatedAt: string;
  checked: boolean;
  readOnly?: boolean;
  onToggle?: () => void;
}) {
  return (
    <label className={cn("flex items-center gap-3 rounded-md border bg-card px-3 py-2 text-sm", readOnly ? "opacity-80" : "cursor-pointer hover:bg-accent")}>
      <input type="checkbox" className="h-4 w-4" checked={checked} disabled={readOnly} onChange={onToggle} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {count} 个词 · 更新于 {formatShortDate(updatedAt)}
        </span>
      </span>
    </label>
  );
}

function dictionaryTermCount(dictionary: Dictionary) {
  return dictionary.entryCount ?? 0;
}

function referenceTermCount(reference: ReferenceMaterial) {
  return reference.termCount ?? reference.terms?.length ?? 0;
}

function formatShortDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "-";
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function ChapterStrip({
  chapters,
  currentTimeMs,
  segments,
  onJumpToSegment,
}: {
  chapters: TranscriptChapter[];
  currentTimeMs: number;
  segments: TranscriptSegment[];
  onJumpToSegment: JumpToSegmentHandler;
}) {
  const [expanded, setExpanded] = useState(false);
  const compactChapters = chapters.slice(0, 12);
  const remainingCount = Math.max(0, chapters.length - compactChapters.length);
  if (chapters.length === 0) {
    return (
      <div>
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-sm font-medium">章节自动划分</p>
          <Badge variant="outline">0 段</Badge>
        </div>
        <p className="text-sm text-muted-foreground">生成全文总结后显示章节横条。</p>
      </div>
    );
  }
  if (!expanded) {
    return (
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-sm font-medium">章节自动划分</p>
          <Button type="button" size="sm" variant="outline" onClick={() => setExpanded(true)}>
            展开全部
            <ChevronDown className="ml-2 h-4 w-4" />
          </Button>
        </div>
        <div className="flex min-h-8 items-center gap-2 overflow-x-auto pb-1">
          {compactChapters.map((chapter, index) => {
            const active = currentTimeMs >= chapter.startMs && currentTimeMs < chapter.endMs;
            const segment = findClosestSegmentByMs(segments, chapter.startMs);
            return (
              <button
                key={`${chapter.title}-${chapter.startMs}-${index}`}
                type="button"
                className={cn(
                  "flex h-8 max-w-56 shrink-0 items-center gap-2 rounded-full border px-3 text-left text-xs transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
                )}
                onClick={() => segment ? onJumpToSegment(segment.id, chapter.startMs, undefined, cleanChapterTitle(chapter.title)) : undefined}
              >
                <span className="font-medium">{index + 1}</span>
                <span className="truncate">{truncateChapterTitle(cleanChapterTitle(chapter.title))}</span>
                <span className="opacity-75">{formatTimestamp(chapter.startMs)}</span>
              </button>
            );
          })}
          {remainingCount > 0 ? (
            <button
              type="button"
              className="h-8 shrink-0 rounded-full border bg-muted px-3 text-xs text-muted-foreground hover:bg-accent"
              onClick={() => setExpanded(true)}
            >
              还有 {remainingCount} 个
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-medium">章节自动划分</p>
        <Badge variant="outline">{chapters.length} 段</Badge>
      </div>
      {chapters.length === 0 ? (
        <p className="text-sm text-muted-foreground">生成全文总结后显示章节横条。</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {chapters.map((chapter, index) => {
            const active = currentTimeMs >= chapter.startMs && currentTimeMs < chapter.endMs;
            const segment = findClosestSegmentByMs(segments, chapter.startMs);
            return (
              <button
                key={`${chapter.title}-${chapter.startMs}-${index}`}
                type="button"
                className={cn(
                  "min-h-0 rounded-md border px-3 py-3 text-left text-sm transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
                )}
                onClick={() => segment ? onJumpToSegment(segment.id, chapter.startMs, "doubt", cleanChapterTitle(chapter.title)) : undefined}
              >
                <span className="block font-medium leading-5">{index + 1}. {cleanChapterTitle(chapter.title)}</span>
                <span className="mt-1 block text-xs opacity-80">{formatTimestamp(chapter.startMs)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RevisionProgressCard({
  revision,
  cancelBusy,
  onCancel,
}: {
  revision: TranscriptRevision;
  cancelBusy: boolean;
  onCancel: () => void;
}) {
  const detail = (revision.progressDetail ?? {}) as {
    totalBatches?: unknown;
    completedBatches?: unknown;
    currentBatch?: unknown;
    completedSteps?: unknown;
    pendingSteps?: unknown;
    streamContent?: unknown;
    streamContentTruncated?: unknown;
  };
  const completedSteps = Array.isArray(detail.completedSteps)
    ? detail.completedSteps.filter((item): item is string => typeof item === "string")
    : [];
  const pendingSteps = Array.isArray(detail.pendingSteps)
    ? detail.pendingSteps.filter((item): item is string => typeof item === "string")
    : [];
  const percent = Math.max(0, Math.min(100, revision.progressPercent ?? 0));
  const currentStep = revision.progressStep ?? "准备数据";
  const currentBatch = typeof detail.currentBatch === "number" ? detail.currentBatch : null;
  const totalBatches = typeof detail.totalBatches === "number" ? detail.totalBatches : null;
  const streamContent = typeof detail.streamContent === "string" ? detail.streamContent : "";
  const streamContentTruncated = detail.streamContentTruncated === true;

  return (
    <div className="p-4">
      <div className="rounded-lg border bg-muted/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <h3 className="font-semibold">AI 整理进行中</h3>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted-foreground">
              {revision.estimatedRemainingSeconds != null ? `预估剩余 ${formatRemainingSeconds(revision.estimatedRemainingSeconds)}` : "正在估时"}
            </span>
            <Button type="button" variant="outline" size="sm" disabled={cancelBusy} onClick={onCancel}>
              取消
            </Button>
          </div>
        </div>
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
        </div>
        <div className="mt-1 text-right text-sm text-muted-foreground">{percent}%</div>
        <div className="mt-3 space-y-2 text-sm">
          <p>
            当前步骤：{currentStep}
            {currentBatch && totalBatches ? `（第 ${currentBatch}/${totalBatches} 批）` : ""}
          </p>
          {completedSteps.length > 0 && <p className="text-muted-foreground">已完成：{completedSteps.map((step) => `✓ ${step}`).join("  ")}</p>}
          {currentStep && <p className="text-muted-foreground">进行中：⏳ {currentStep}</p>}
          {pendingSteps.length > 0 && <p className="text-muted-foreground">待处理：{pendingSteps.join(" / ")}</p>}
        </div>
        {streamContent && (
          <div className="mt-4 rounded-md border bg-background">
            <div className="flex items-center justify-between border-b px-3 py-2 text-xs text-muted-foreground">
              <span>LLM 实时输出</span>
              {streamContentTruncated && <span>仅显示最新部分</span>}
            </div>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-3 text-xs leading-relaxed text-foreground">
              {streamContent}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

const revisionErrorCategoryLabels: Record<RevisionErrorCategory, string> = {
  rate_limit: "限流",
  timeout: "超时",
  json_parse: "JSON 格式",
  context_length: "上下文过长",
  network: "网络/服务",
  unknown: "未知",
  model_refusal: "模型拒绝",
};

const revisionErrorCategoryClasses: Record<RevisionErrorCategory, string> = {
  rate_limit: "border-amber-300 bg-amber-100 text-amber-950",
  timeout: "border-sky-300 bg-sky-100 text-sky-950",
  json_parse: "border-fuchsia-300 bg-fuchsia-100 text-fuchsia-950",
  context_length: "border-orange-300 bg-orange-100 text-orange-950",
  network: "border-slate-300 bg-slate-100 text-slate-950",
  unknown: "border-zinc-300 bg-zinc-100 text-zinc-950",
  model_refusal: "border-rose-300 bg-rose-100 text-rose-950",
};

function RevisionErrorCategoryBadges({ revision }: { revision: TranscriptRevision }) {
  const stats = getFailedBatchCategoryStats(revision);
  if (stats.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {stats.map(({ category, count }) => (
        <Badge key={category} variant="outline" className={cn("rounded-md", revisionErrorCategoryClasses[category])}>
          {revisionErrorCategoryLabels[category]} × {count}
        </Badge>
      ))}
    </div>
  );
}

function getFailedBatchCategoryStats(revision: TranscriptRevision) {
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

function getRevisionFailureSummary(revision: TranscriptRevision, fallback: string) {
  const stats = getFailedBatchCategoryStats(revision);
  if (stats.length === 0) {
    return fallback;
  }
  const failedCount = stats.reduce((sum, item) => sum + item.count, 0);
  const reasons = stats.slice(0, 3).map((item) => `${revisionErrorCategoryLabels[item.category]} ${item.count} 批`).join("、");
  return `${failedCount} 批失败，主要原因：${reasons}。`;
}

function PartialRevisionPreview({
  revision,
  segments,
  onJumpToSegment,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  onJumpToSegment: JumpToSegmentHandler;
}) {
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const articleDiff = isRevisionArticleDiff(revision.diff) ? revision.diff : null;
  if (articleDiff) {
    return (
      <div className="rounded-md border bg-background">
        <div className="border-b px-3 py-2 text-sm font-medium">已完成批次结果预览</div>
        <div className="max-h-[520px] overflow-auto p-3">
          <article className="whitespace-pre-wrap text-sm leading-7">{articleDiff.article}</article>
          {articleDiff.chapters.length > 0 && (
            <aside className="mt-4 border-t pt-3">
              <h3 className="text-sm font-medium">章节</h3>
              <ul className="mt-2 space-y-1">
                {articleDiff.chapters.map((chapter) => {
                  const segment = segmentById.get(chapter.anchorSegmentId);
                  return (
                    <li key={`${chapter.anchorSegmentId}-${chapter.title}`}>
                      <button
                        type="button"
                        className="text-left text-sm text-primary hover:underline"
                        onClick={() => onJumpToSegment(chapter.anchorSegmentId, segment?.startMs, "doubt", chapter.title)}
                      >
                        {cleanChapterTitle(chapter.title)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>
          )}
        </div>
      </div>
    );
  }

  const items = getRevisionDiffItems(revision).filter((item) => item.kind !== "question");
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="rounded-md border bg-background">
      <div className="border-b px-3 py-2 text-sm font-medium">已完成批次结果预览</div>
      <div className="max-h-[520px] overflow-auto divide-y">
        {items.slice(0, 80).map((item) => {
          const segment = segmentById.get(item.segmentId);
          const changed = item.originalText !== item.revisedText;
          return (
            <button
              key={item.segmentId}
              type="button"
              className="block w-full px-3 py-3 text-left text-sm hover:bg-accent"
              onClick={() => onJumpToSegment(item.segmentId, segment?.startMs)}
            >
              <span className="mb-1 block text-xs text-muted-foreground">
                第 {segment?.idx ?? "-"} 段{changed ? " · 已改写" : " · 无变化"}
              </span>
              <span className="block whitespace-pre-wrap leading-relaxed">{item.revisedText}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ContinuousRevisionArticle({
  revision,
  segments,
  loading,
  cancelBusy,
  onCancel,
  regenerateBusy,
  onRegenerate,
  retryFailedBusy,
  onRetryFailed,
  onJumpToSegment,
  onHallucinationAction,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  loading: boolean;
  cancelBusy: boolean;
  onCancel: () => void;
  regenerateBusy: boolean;
  onRegenerate: () => void;
  retryFailedBusy: boolean;
  onRetryFailed: () => void;
  onJumpToSegment: JumpToSegmentHandler;
  onHallucinationAction: (segmentId: string, action: "accept" | "reject" | "regenerate") => void;
}) {
  const isMobile = useMediaQuery("(max-width: 768px)");
  const toolbar = useTextToolbar();

  if (loading || revision.status === "pending" || revision.status === "running") {
    return <RevisionProgressCard revision={revision} cancelBusy={cancelBusy} onCancel={onCancel} />;
  }
  if (revision.status === "cancelled") {
    return <p className="p-4 text-sm text-muted-foreground">AI 整理已取消。</p>;
  }
  if (revision.status === "failed") {
    return (
      <div className="p-4">
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">AI 整理失败</p>
          <p className="mt-2 break-words leading-6 text-muted-foreground">
            {getRevisionFailureSummary(revision, "AI 整理失败，错误详情已记录，可调整设置后重试。")}
          </p>
          <RevisionErrorCategoryBadges revision={revision} />
          <Button type="button" className="mt-3" size="sm" variant="outline" disabled={regenerateBusy} onClick={onRegenerate}>
            {regenerateBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
            重新生成
          </Button>
        </div>
      </div>
    );
  }
  if (revision.status === "partial_failure") {
    return (
      <div className="space-y-3 p-4">
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">AI 整理部分完成</p>
          <p className="mt-1">
            {getRevisionFailureSummary(revision, `${revision.partialFailureCount} 批失败，可重试失败批次。`)}
          </p>
          <RevisionErrorCategoryBadges revision={revision} />
          <Button type="button" className="mt-3" size="sm" disabled={retryFailedBusy} onClick={onRetryFailed}>
            {retryFailedBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
            重试失败批次
          </Button>
        </div>
        {revision.mode !== "summary" && (isRevisionArticleDiff(revision.diff) || getRevisionDiffItems(revision).length > 0) && (
          <PartialRevisionPreview revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
        )}
      </div>
    );
  }

  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const hallucinationBySegmentId = new Map((revision.hallucinationSegments ?? []).map((item) => [item.segmentId, item]));
  const articleDiff = isRevisionArticleDiff(revision.diff) ? revision.diff : null;
  const items = getRevisionDiffItems(revision).filter((item) => item.kind !== "question");
  const summaryText = revision.mode === "summary" ? revisionToPlainText(revision) : "";
  const articleStyle: CSSProperties = {
    fontSize: toolbar.fontSize,
    lineHeight: toolbar.lineHeight,
  };
  const articleClassName = cn(
    "overflow-auto p-4 text-base",
    toolbar.fullscreen ? "min-h-0 flex-1" : "h-[calc(100dvh-330px)] min-h-[460px]"
  );
  if (summaryText && items.length === 0) {
    const text = toolbar.plainText ? stripMarkdownFormatting(summaryText) : summaryText;
    return (
      <article className={cn(articleClassName, "whitespace-pre-wrap")} style={articleStyle}>
        <PostCheckNotice revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
        {renderHighlightedText(text, toolbar.searchQuery)}
      </article>
    );
  }
  if (articleDiff && revision.mode !== "doubts") {
    const text = toolbar.plainText ? stripMarkdownFormatting(articleDiff.article) : articleDiff.article;
    return (
      <div className={articleClassName} style={articleStyle}>
        <PostCheckNotice revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
        <article className="whitespace-pre-wrap leading-7">
          {renderClickableArticleChapters(text, articleDiff.chapters, segmentById, toolbar.searchQuery, onJumpToSegment)}
        </article>
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">暂无整理稿内容。</p>;
  }

  return (
    <article className={articleClassName} style={articleStyle}>
      <PostCheckNotice revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
      {items.map((item, index) => {
        const segment = segmentById.get(item.segmentId);
        const flagged = hallucinationBySegmentId.has(item.segmentId);
        const text = toolbar.plainText ? stripMarkdownFormatting(item.revisedText) : item.revisedText;
        return (
          <span
            key={`${item.segmentId}-${index}`}
            className={cn("group relative", flagged && isMobile ? "my-2 inline-flex max-w-full flex-col rounded-md" : "inline")}
          >
            <button
            type="button"
            className={cn(
              "mr-1 rounded px-1 text-left align-baseline hover:bg-accent focus:bg-accent focus:outline-none",
              flagged && "bg-yellow-200"
            )}
            title={segment ? `跳到 ${formatTimestamp(segment.startMs, true)}` : "跳到原文段"}
            onClick={() => onJumpToSegment(item.segmentId, segment?.startMs, "doubt", text)}
          >
            {renderHighlightedText(text, toolbar.searchQuery)}
            </button>
            {flagged && (
              <IfMode mode="standard">
                <span
                  className={cn(
                    isMobile
                      ? "mt-1 flex flex-wrap gap-2 rounded-md border bg-popover p-1 text-sm shadow-sm"
                      : "absolute -top-10 left-0 z-10 hidden whitespace-nowrap rounded-md border bg-popover p-1 text-xs shadow group-hover:inline-flex"
                  )}
                >
                  <button type="button" className="min-h-10 rounded px-3 py-2 hover:bg-accent" onClick={() => onHallucinationAction(item.segmentId, "accept")}>
                    ✓ 接受
                  </button>
                  <button type="button" className="min-h-10 rounded px-3 py-2 hover:bg-accent" onClick={() => onHallucinationAction(item.segmentId, "reject")}>
                    ✗ 拒绝
                  </button>
                  <button type="button" className="min-h-10 rounded px-3 py-2 hover:bg-accent" onClick={() => onHallucinationAction(item.segmentId, "regenerate")}>
                    重新生成
                  </button>
                </span>
              </IfMode>
            )}
          </span>
        );
      })}
    </article>
  );
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => (typeof window === "undefined" ? false : window.matchMedia(query).matches));

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);

  return matches;
}

function renderHighlightedText(text: string, query: string): ReactNode {
  const needle = query.trim();
  if (!needle) {
    return text;
  }
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, index) =>
    part.toLowerCase() === needle.toLowerCase() ? (
      <mark key={`${part}-${index}`} className="rounded bg-yellow-200 px-0.5 text-foreground">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function renderClickableArticleChapters(
  text: string,
  chapters: TranscriptRevisionArticle["chapters"],
  segmentById: Map<string, TranscriptSegment>,
  searchQuery: string,
  onJumpToSegment: JumpToSegmentHandler
) {
  const lines = text.split("\n");
  const sortedChapters = [...chapters].sort((a, b) => {
    const segmentA = segmentById.get(a.anchorSegmentId);
    const segmentB = segmentById.get(b.anchorSegmentId);
    return (segmentA?.startMs ?? 0) - (segmentB?.startMs ?? 0);
  });
  const chapterByTitle = new Map(sortedChapters.map((chapter) => [cleanChapterTitle(chapter.title), chapter]));
  const titleMatchedAnchors = new Set(
    lines
      .map((line) => chapterByTitle.get(cleanChapterTitle(line))?.anchorSegmentId)
      .filter((anchorSegmentId): anchorSegmentId is string => Boolean(anchorSegmentId))
  );
  const contentLineIndexes = lines
    .map((line, index) => (line.trim() ? index : -1))
    .filter((index) => index >= 0);
  const fallbackAnchorsByLine = new Map<number, TranscriptRevisionArticle["chapters"]>();
  sortedChapters
    .filter((chapter) => !titleMatchedAnchors.has(chapter.anchorSegmentId))
    .forEach((chapter, index) => {
      const lineIndex = contentLineIndexes[Math.min(index, Math.max(0, contentLineIndexes.length - 1))] ?? 0;
      fallbackAnchorsByLine.set(lineIndex, [...(fallbackAnchorsByLine.get(lineIndex) ?? []), chapter]);
    });

  return lines.map((line, index) => {
    const cleanLine = cleanChapterTitle(line);
    const chapter = chapterByTitle.get(cleanLine);
    const segment = chapter ? segmentById.get(chapter.anchorSegmentId) : null;
    const content = renderHighlightedText(line, searchQuery);
    const anchorChapters = [
      ...(chapter ? [chapter] : []),
      ...(fallbackAnchorsByLine.get(index) ?? []).filter((item) => item.anchorSegmentId !== chapter?.anchorSegmentId),
    ];
    const anchorMarkers = anchorChapters.map((item, markerIndex) => (
      <span
        key={`article-anchor-${item.anchorSegmentId}-${markerIndex}`}
        data-article-chapter-anchor={item.anchorSegmentId}
        className="inline-block h-px w-px scroll-mt-24 align-baseline"
        aria-hidden="true"
      />
    ));
    if (!chapter || !segment) {
      return (
        <span key={`${line}-${index}`}>
          {anchorMarkers}
          {content}
          {index < lines.length - 1 ? "\n" : null}
        </span>
      );
    }
    return (
      <span key={`${line}-${index}`}>
        {anchorMarkers}
        <button
          type="button"
          className="rounded px-1 text-left font-semibold text-primary hover:bg-accent"
          title={`跳到原文 ${formatTimestamp(segment.startMs, true)}`}
          onClick={() => onJumpToSegment(chapter.anchorSegmentId, segment.startMs, "doubt", cleanLine)}
        >
          {content}
        </button>
        {index < lines.length - 1 ? "\n" : null}
      </span>
    );
  });
}

function PostCheckNotice({
  revision,
  segments,
  onJumpToSegment,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  onJumpToSegment: JumpToSegmentHandler;
}) {
  const items = (revision.hallucinationSegments ?? []).filter((item) => item.segmentId);
  if (items.length === 0) {
    return null;
  }
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  return (
    <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-medium">后置 AI 自检发现 {items.length} 处需要人工确认</p>
      <div className="mt-2 space-y-2">
        {items.slice(0, 8).map((item, index) => {
          const segment = item.segmentId ? segmentById.get(item.segmentId) : null;
          return (
            <button
              key={`${item.segmentId}-${item.start}-${index}`}
              type="button"
              className="block w-full rounded border bg-background/70 px-3 py-2 text-left hover:bg-background"
              onClick={() => item.segmentId ? onJumpToSegment(item.segmentId, segment?.startMs, "doubt", item.text) : undefined}
            >
              <span className="block font-medium">{item.text || `疑点 ${index + 1}`}</span>
              {item.reason ? <span className="mt-1 block text-xs text-muted-foreground">{item.reason}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function formatRemainingSeconds(value: number) {
  const safe = Math.max(0, Math.round(value));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function SegmentRow({
  segment,
  virtualIndex,
  isCurrent,
  style,
  measureElement,
  registerTextarea,
  onSaved,
  onFocusSegment,
  onFocusRelative,
  onJump,
  onRevise,
  onToggleMarked,
  revisingSegmentId,
  projectTerms,
  onContextMenu,
}: SegmentRowProps) {
  const toolbar = useTextToolbar();
  const [draft, setDraft] = useState(segmentText(segment));
  const [saveError, setSaveError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const serverText = segmentText(segment);
  const lastServerTextRef = useRef(serverText);

  const saveMutation = useMutation({
    mutationFn: (input: { value: string; beforeText: string }) => updateSegment(segment.id, input.value),
    onSuccess: (updated, input) => {
      setSaveError(null);
      lastServerTextRef.current = input.value;
      onSaved(updated, input.beforeText, input.value);
    },
    onError: (error) => setSaveError(toUserErrorMessage(error, "保存失败")),
  });

  useEffect(() => {
    const previousServerText = lastServerTextRef.current;
    if (previousServerText === serverText) {
      return;
    }
    lastServerTextRef.current = serverText;
    if (draft !== previousServerText && draft !== serverText) {
      setSaveError("检测到另一窗口更新了这一段。请复制当前内容后刷新页面，避免覆盖别人刚保存的修改。");
      return;
    }
    setSaveError(null);
    setDraft(serverText);
  }, [draft, serverText]);

  useLayoutEffect(() => {
    resizeTextarea(textareaRef.current);
  }, [draft]);

  useEffect(() => {
    if (saveError || draft === serverText) {
      return;
    }
    const timer = window.setTimeout(() => {
      saveMutation.mutate({ value: draft, beforeText: serverText });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [draft, saveError, saveMutation, serverText]);

  const handleRowBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (!nextTarget || !event.currentTarget.contains(nextTarget as Node)) {
      onFocusSegment(null);
    }
  };

  return (
    <div
      ref={measureElement}
      data-index={virtualIndex}
      data-segment-id={segment.id}
      className="px-3 py-2"
      style={style}
      onFocusCapture={() => onFocusSegment(segment.id)}
      onBlurCapture={handleRowBlur}
      onContextMenu={(event) => onContextMenu(event, segment)}
    >
      <div
        role="group"
        tabIndex={0}
        aria-label={`第 ${segment.idx + 1} 段，按 R 可标记精华`}
        className={cn(
          "grid gap-3 rounded-md border bg-background px-3 py-3 transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40 sm:grid-cols-[84px_minmax(0,1fr)_104px]",
          isCurrent && "border-blue-200 bg-blue-50 dark:border-primary/50 dark:bg-primary/10",
          segment.isMarked && "border-yellow-300 bg-yellow-50"
        )}
      >
        <button
          type="button"
          className="relative pt-2 text-left text-sm font-medium text-primary hover:underline"
          title={formatTimestamp(segment.startMs, true)}
          onClick={() => onJump(segment.startMs)}
        >
          {isCurrent && <span className="absolute -left-3 top-0 h-full w-1 rounded-full bg-blue-600" />}
          [{formatTimestamp(segment.startMs)}]
          <span className="mt-1 block text-xs font-normal text-muted-foreground">
            {formatSpeakerLabel(segment.speakerId)}
          </span>
        </button>
        <div>
          {projectTerms.length > 0 && (
            <div className="mb-2 rounded-md border bg-muted/20 px-3 py-2 text-sm leading-6">
              {renderProjectTermMarks(draft, projectTerms)}
            </div>
          )}
          <textarea
            ref={(node) => {
              textareaRef.current = node;
              registerTextarea(segment.id, node);
            }}
            className="min-h-[54px] resize-none overflow-hidden rounded-md border bg-card px-3 py-2 text-sm leading-6 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            style={{ fontSize: toolbar.fontSize, lineHeight: toolbar.lineHeight }}
            value={draft}
            onChange={(event) => {
              setSaveError(null);
              setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Tab") {
                event.preventDefault();
                onFocusRelative(segment.id, event.shiftKey ? -1 : 1);
                return;
              }
              if (event.key === "Enter" && event.ctrlKey) {
                event.preventDefault();
                onJump(segment.startMs);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        </div>
        <div className="flex items-start justify-start gap-2 pt-1 sm:justify-center sm:pt-3">
          <button
            type="button"
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded hover:bg-accent",
              segment.isMarked ? "text-yellow-600" : "text-muted-foreground hover:text-foreground"
            )}
            title={segment.isMarked ? "取消精华标记" : "标记为精华"}
            aria-label={segment.isMarked ? "取消精华标记" : "标记为精华"}
            onClick={() => onToggleMarked(segment)}
          >
            <Star className={cn("h-4 w-4", segment.isMarked && "fill-current")} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-10 w-10 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                title="更多分段操作"
                aria-label={`第 ${segment.idx + 1} 段更多操作`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => onJump(segment.startMs)}>播放本段</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFocusRelative(segment.id, -1)}>跳到上一段</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFocusRelative(segment.id, 1)}>跳到下一段</DropdownMenuItem>
              <IfMode mode="standard">
                <DropdownMenuItem disabled={revisingSegmentId === segment.id} onSelect={() => onRevise(segment.id)}>
                  {revisingSegmentId === segment.id ? "AI 校对中..." : "AI 校对此段"}
                </DropdownMenuItem>
              </IfMode>
            </DropdownMenuContent>
          </DropdownMenu>
          {saveMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : saveError ? (
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded hover:bg-accent"
              title={saveError}
              aria-label="重试保存这一段"
              onClick={() => saveMutation.mutate({ value: draft, beforeText: serverText })}
            >
              <AlertCircle className="h-4 w-4 text-destructive" />
            </button>
          ) : (
            <span
              className={cn(
                "mt-0.5 h-3 w-3 rounded-full border",
                segment.edited ? "border-blue-600 bg-blue-600" : "border-muted-foreground bg-transparent"
              )}
              title={segment.edited ? "已编辑" : "未编辑"}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function ContinuousTranscriptView({
  segments,
  activeSegmentId,
  activeTerm,
  projectTerms,
  onJump,
  onSaved,
}: {
  segments: TranscriptSegment[];
  activeSegmentId: string | null;
  activeTerm: string | null;
  projectTerms: ProjectTerm[];
  onJump: (ms: number) => void;
  onSaved: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
}) {
  const toolbar = useTextToolbar();
  return (
    <div className="h-[calc(100dvh-178px)] min-h-[520px] overflow-auto p-4">
      <article className="rounded-lg border bg-background p-5 text-base leading-8" style={{ fontSize: toolbar.fontSize, lineHeight: toolbar.lineHeight }}>
        {segments.map((segment) => (
          <ContinuousSegmentChunk
            key={segment.id}
            segment={segment}
            active={segment.id === activeSegmentId}
            activeTerm={activeTerm}
            projectTerms={projectTerms}
            onJump={onJump}
            onSaved={onSaved}
          />
        ))}
      </article>
    </div>
  );
}

function ContinuousSegmentChunk({
  segment,
  active,
  activeTerm,
  projectTerms,
  onJump,
  onSaved,
}: {
  segment: TranscriptSegment;
  active: boolean;
  activeTerm: string | null;
  projectTerms: ProjectTerm[];
  onJump: (ms: number) => void;
  onSaved: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
}) {
  const text = segmentText(segment);
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const saveMutation = useMutation({
    mutationFn: (value: string) => updateSegment(segment.id, value),
    onSuccess: (updated, value) => onSaved(updated, text, value),
  });

  useEffect(() => {
    if (spanRef.current && spanRef.current.textContent !== text) {
      spanRef.current.textContent = text;
    }
  }, [text]);

  const save = () => {
    const value = normalizeEditableText(spanRef.current?.textContent ?? "").trim();
    if (value && value !== text) {
      saveMutation.mutate(value);
    }
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLSpanElement>) => {
    event.preventDefault();
    insertPlainTextAtSelection(normalizeEditableText(event.clipboardData.getData("text/plain")));
  };

  return (
    <span
      ref={spanRef}
      contentEditable
      suppressContentEditableWarning
      title={`第 ${segment.idx + 1} 段 · ${formatTimestamp(segment.startMs, true)}`}
      className={cn(
        "mx-0.5 rounded px-1 outline-none hover:bg-accent focus:bg-accent",
        active && "bg-blue-100",
        activeTerm && text.includes(activeTerm) && "ring-1 ring-yellow-300"
      )}
      onClick={() => onJump(segment.startMs)}
      onPaste={handlePaste}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.ctrlKey) {
          event.preventDefault();
          onJump(segment.startMs);
        }
      }}
    >
      {projectTerms.length > 0 ? renderProjectTermMarks(text, projectTerms) : text}
    </span>
  );
}

function renderProjectTermMarks(text: string, projectTerms: ProjectTerm[]) {
  const terms = projectTerms
    .filter((term) => term.enabled && term.term.trim())
    .sort((a, b) => Array.from(b.term).length - Array.from(a.term).length);
  if (terms.length === 0) {
    return text;
  }

  const ranges: Array<{ start: number; end: number; term: ProjectTerm }> = [];
  for (const term of terms) {
    let start = text.indexOf(term.term);
    while (start >= 0) {
      const end = start + term.term.length;
      if (!ranges.some((range) => start < range.end && end > range.start)) {
        ranges.push({ start, end, term });
      }
      start = text.indexOf(term.term, end);
    }
  }

  if (ranges.length === 0) {
    return text;
  }

  ranges.sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push(text.slice(cursor, range.start));
    }
    parts.push(
      <span
        key={`${range.start}-${range.end}-${range.term.id}`}
        className="project-term-mark"
        title={`项目术语：${range.term.term}（来自 ${range.term.assetName ?? "手工添加"}）`}
      >
        {text.slice(range.start, range.end)}
      </span>
    );
    cursor = range.end;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}


function renderTermContext(context: string) {
  const match = context.match(/^(.*)\[(.*)](.*)$/);
  if (!match) {
    return context;
  }
  return (
    <>
      {match[1]}
      <mark className="rounded bg-yellow-200 px-1 text-foreground">{match[2]}</mark>
      {match[3]}
    </>
  );
}

function buildInlineEditContext(text: string, start: number, end: number) {
  const safeStart = Math.max(0, Math.min(start, text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, text.length));
  const prefixStart = Math.max(0, safeStart - 36);
  const suffixEnd = Math.min(text.length, safeEnd + 36);
  const prefix = `${prefixStart > 0 ? "..." : ""}${text.slice(prefixStart, safeStart)}`;
  const target = text.slice(safeStart, safeEnd) || text;
  const suffix = `${text.slice(safeEnd, suffixEnd)}${suffixEnd < text.length ? "..." : ""}`;
  return `${prefix}[${target}]${suffix}`;
}

function FrequentTermsPanel({
  open,
  onToggle,
  threshold,
  onThresholdChange,
  terms,
  loading,
  highlightSeq,
  classifiedBy,
  precheckStatus,
  precheckFailureCount,
  precheckBusy,
  onRunPrecheck,
  retryFailedBusy,
  onRetryFailedPrecheck,
  onContinueWithoutPrecheck,
  activeTerm,
  onLocate,
  onLocateOccurrence,
  onEditOccurrence,
  onEditDoubt,
  doubtRevision,
  postCheckRevision,
  postCheckActionBusy,
  onPostCheckAction,
  dictionaries,
  targetDictionaryId,
  onTargetDictionaryChange,
  ignoredKeys,
  adding,
  hasSucceededRevision,
  onAddToDictionary,
  onAddManyToDictionary,
  onIgnore,
  onIgnoreMany,
  onJumpToSegment,
  onGoToRevision,
}: {
  open: boolean;
  onToggle: () => void;
  threshold: number;
  onThresholdChange: (value: number) => void;
  terms: FrequentTerm[];
  loading: boolean;
  highlightSeq?: number;
  classifiedBy: "ai" | "fallback" | null;
  precheckStatus: TranscriptRevision["status"] | null;
  precheckFailureCount: number;
  precheckBusy: boolean;
  onRunPrecheck: () => void;
  retryFailedBusy: boolean;
  onRetryFailedPrecheck: () => void;
  onContinueWithoutPrecheck: () => void;
  activeTerm: string | null;
  onLocate: (term: FrequentTerm) => void;
  onLocateOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence) => void;
  onEditOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence, scope: "current" | "all") => void;
  onEditDoubt: (item: TranscriptRevisionDiffItem) => void;
  doubtRevision: TranscriptRevision | null;
  postCheckRevision: TranscriptRevision | null;
  postCheckActionBusy: boolean;
  onPostCheckAction: (revisionId: string, segmentId: string, action: "accept" | "reject" | "regenerate") => Promise<void>;
  dictionaries: Dictionary[];
  targetDictionaryId: string;
  onTargetDictionaryChange: (value: string) => void;
  ignoredKeys: string[];
  adding: boolean;
  hasSucceededRevision: boolean;
  onAddToDictionary: (input: PendingTermInput) => Promise<void>;
  onAddManyToDictionary: (items: PendingTermInput[]) => Promise<void>;
  onIgnore: (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => void;
  onIgnoreMany: (items: PendingIgnoreInput[]) => Promise<void>;
  onJumpToSegment: JumpToSegmentHandler;
  onGoToRevision: () => void;
}) {
  const [expandedTerm, setExpandedTerm] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"doubts" | "terms" | "postcheck">("doubts");
  const [confirmAction, setConfirmAction] = useState<PendingBulkAction | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [highlightActive, setHighlightActive] = useState(false);
  const doubtItems = doubtRevision ? getRevisionDiffItems(doubtRevision).filter((item) => item.kind === "question") : [];
  const visibleTerms = terms.filter((term) => !ignoredKeys.includes(`frequent_term:${term.term}:${term.firstSegmentId}`));
  const ignoredKeySet = useMemo(() => new Set(ignoredKeys), [ignoredKeys]);
  const visibleDoubts = getVisibleDoubtItems(doubtItems, ignoredKeySet);
  const postCheckItems = postCheckRevision?.hallucinationSegments ?? [];
  const visibleTermIgnores: PendingIgnoreInput[] = visibleTerms.map((term) => ({
    key: `frequent_term:${term.term}:${term.firstSegmentId}`,
    input: { term: term.term, segmentId: term.firstSegmentId, source: "frequent_term" },
  }));
  const visibleDoubtIgnores: PendingIgnoreInput[] = visibleDoubts.map((item) => ({
    key: doubtItemKey(item),
    input: { term: getDoubtTerm(item) || item.revisedText, segmentId: item.segmentId, source: "doubt" },
  }));
  const visibleTermAdds: PendingTermInput[] = targetDictionaryId
    ? visibleTerms.map((term) => ({
        term: term.term,
        dictionaryId: targetDictionaryId,
        segmentId: term.firstSegmentId,
        source: "frequent_term",
      }))
    : [];
  const visibleDoubtAdds: PendingTermInput[] = targetDictionaryId
    ? visibleDoubts
        .flatMap((item): PendingTermInput[] => {
          const term = getDoubtTerm(item);
          const suggestedTerm = getDoubtSuggestedTerm(item);
          return term
            ? [
                {
                  term,
                  dictionaryTerm: suggestedTerm || term,
                  replacement: suggestedTerm ? { from: term, to: suggestedTerm } : undefined,
                  dictionaryId: targetDictionaryId,
                  segmentId: item.segmentId,
                  source: "doubt",
                },
              ]
            : [];
        })
    : [];
  const pendingReviewCount = visibleTerms.length + visibleDoubts.length + postCheckItems.length;
  const tabs = [
    { key: "doubts" as const, label: "词组疑点", count: visibleDoubts.length },
    { key: "terms" as const, label: "高频热词", count: visibleTerms.length },
    { key: "postcheck" as const, label: "整理自检", count: postCheckItems.length },
  ];
  const currentTabLabel = tabs.find((tab) => tab.key === activeTab)?.label ?? "当前分组";
  const postCheckIgnoreItems =
    postCheckRevision
      ? postCheckItems
          .filter((item) => Boolean(item.segmentId))
          .map((item) => ({ revisionId: postCheckRevision.id, segmentId: item.segmentId! }))
      : [];
  const currentIgnoreCount =
    activeTab === "doubts" ? visibleDoubtIgnores.length : activeTab === "terms" ? visibleTermIgnores.length : postCheckIgnoreItems.length;
  const currentAddItems = activeTab === "doubts" ? visibleDoubtAdds : activeTab === "terms" ? visibleTermAdds : [];
  const canAddCurrentTab = activeTab === "doubts" || activeTab === "terms";
  const confirmDisabledTitle = !targetDictionaryId
    ? "先到上方“参考词库”下拉选择一个目标词库"
    : adding || bulkBusy
      ? "正在确认..."
      : undefined;

  useEffect(() => {
    if (!highlightSeq) {
      return;
    }
    setHighlightActive(true);
    const timer = window.setTimeout(() => setHighlightActive(false), 2000);
    return () => window.clearTimeout(timer);
  }, [highlightSeq]);

  const requestIgnoreCurrentTab = () => {
    if (activeTab === "postcheck") {
      setConfirmAction({ kind: "postcheck-ignore", label: currentTabLabel, items: postCheckIgnoreItems });
      return;
    }
    setConfirmAction({
      kind: "ignore",
      label: currentTabLabel,
      items: activeTab === "doubts" ? visibleDoubtIgnores : visibleTermIgnores,
    });
  };

  const requestAddCurrentTab = () => {
    setConfirmAction({ kind: "add", label: currentTabLabel, items: currentAddItems });
  };

  const confirmBulkAction = async () => {
    if (!confirmAction) {
      return;
    }
    setBulkBusy(true);
    try {
      if (confirmAction.kind === "ignore") {
        await onIgnoreMany(confirmAction.items);
      } else if (confirmAction.kind === "add") {
        await onAddManyToDictionary(confirmAction.items);
      } else {
        for (const item of confirmAction.items) {
          await onPostCheckAction(item.revisionId, item.segmentId, "accept");
        }
      }
      setConfirmAction(null);
    } catch {
      // Individual mutations already surface their own toast errors.
    } finally {
      setBulkBusy(false);
    }
  };
  const bulkReplacementCount =
    confirmAction?.kind === "add" ? confirmAction.items.filter((item) => Boolean(item.replacement)).length : 0;
  return (
    <section
      className={cn(
        "rounded-lg border bg-card transition-shadow duration-300",
        highlightActive && "animate-pulse ring-2 ring-primary/60"
      )}
    >
      <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={onToggle}>
        <div>
          <p className="font-medium">热词/疑点待处理</p>
          <p className="mt-1 text-xs text-muted-foreground">确认正确词，替换错误词；处理完再开始 AI 整理。</p>
        </div>
        <Badge variant="outline">{pendingReviewCount} 项</Badge>
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={precheckBusy} onClick={onRunPrecheck}>
              {precheckBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
              {precheckStatus === "succeeded" ? "重新核对词组" : "开始词组核对"}
            </Button>
            {classifiedBy ? (
              <Badge variant={classifiedBy === "ai" ? "secondary" : "outline"}>
                {classifiedBy === "ai" ? "AI 已过滤" : "未过滤（AI 失败）"}
              </Badge>
            ) : null}
            <Button type="button" size="sm" variant="outline" onClick={onToggle}>
              收起
            </Button>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              参考词库
              <select
                className="h-9 min-w-40 rounded-md border bg-background px-2 text-sm text-foreground"
                value={targetDictionaryId}
                onChange={(event) => onTargetDictionaryChange(event.target.value)}
              >
                {dictionaries.length === 0 ? <option value="">暂无参考词库</option> : null}
                {dictionaries.map((dictionary) => (
                  <option key={dictionary.id} value={dictionary.id}>
                    {dictionary.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-sm text-muted-foreground">高频阈值</span>
            {[8, 10, 15].map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onThresholdChange(value)}
              >
                {value}
              </Button>
            ))}
            <Badge variant="secondary">当前 {threshold}</Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="sm" variant="outline">
                  更多
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {[3, 5, 7, 8, 10, 12, 15, 20].map((value) => (
                  <DropdownMenuItem key={value} onSelect={() => onThresholdChange(value)}>
                    {value}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {precheckStatus === "partial_failure" && (
            <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-medium">
                    <AlertCircle className="h-4 w-4" />
                    词组核对部分批次失败
                  </p>
                  <p className="mt-1 text-xs leading-5 text-amber-900">
                    LLM 在 {precheckFailureCount || "部分"} 个批次中没能成功识别。已识别到的疑点仍然有效，但完整性不能保证。
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={retryFailedBusy} onClick={onRetryFailedPrecheck}>
                    {retryFailedBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    重试失败批次
                  </Button>
                  <Button type="button" size="sm" onClick={onContinueWithoutPrecheck}>
                    跳过核对继续
                  </Button>
                </div>
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2 border-b pb-3">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={cn(
                  "inline-flex min-h-9 items-center gap-2 rounded-md border px-3 text-sm",
                  activeTab === tab.key ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent"
                )}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
                <Badge variant="outline" className={activeTab === tab.key ? "border-primary-foreground/40 text-primary-foreground" : undefined}>
                  {tab.count}
                </Badge>
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={currentIgnoreCount === 0 || bulkBusy || postCheckActionBusy}
              onClick={requestIgnoreCurrentTab}
            >
              忽略当前分组全部
            </Button>
            {canAddCurrentTab && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!targetDictionaryId || currentAddItems.length === 0 || adding || bulkBusy}
                title={confirmDisabledTitle}
                onClick={requestAddCurrentTab}
              >
                {adding || bulkBusy ? "正在确认..." : "全部确认入库"}
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              当前 {currentTabLabel} {currentIgnoreCount} 项
            </span>
          </div>
          <div className="mt-3 max-h-96 overflow-auto rounded-md border">
            {activeTab === "doubts" && (
              visibleDoubts.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {precheckBusy ? "AI 词组核对进行中..." : "当前没有 AI 词组核对疑点。"}
                </p>
              ) : (
                <div className="divide-y">
                  {visibleDoubts.map((item) => {
                    const term = getDoubtTerm(item);
                    const suggestedTerm = getDoubtSuggestedTerm(item);
                    const dictionaryTerm = suggestedTerm || term;
                    const context = getDoubtContext(item, term);
                    const key = doubtItemKey(item);
                    const addTitle = dictionaryTerm ? confirmDisabledTitle : "旧核对结果没有拆出可入库词组，请重新核对词组或跳到片段处理";
                    const replaceTitle = suggestedTerm ? `将「${term}」替换为「${suggestedTerm}」` : "手动填写替换词";
                    return (
                      <div key={key} className="grid gap-2 border-l-4 border-red-400 bg-red-50 px-3 py-3 text-sm md:grid-cols-[minmax(0,1fr)_auto]">
                        <div>
                          <Badge variant="destructive">AI 词组核对</Badge>
                          <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[72px_minmax(0,1fr)]">
                            <dt className="text-xs text-muted-foreground">原词</dt>
                            <dd className="break-words font-semibold">{term || "未拆出"}</dd>
                            <dt className="text-xs text-muted-foreground">建议改成</dt>
                            <dd className="break-words font-semibold text-red-700">{suggestedTerm || "待确认"}</dd>
                          </dl>
                          {context ? <p className="mt-1 text-xs leading-5 text-muted-foreground">上下文：{context}</p> : null}
                          {!term ? <p className="mt-1 text-xs leading-5 text-muted-foreground">旧核对结果没有可入库词组，建议重新核对词组或跳到片段手动处理。</p> : null}
                          {term && !suggestedTerm ? <p className="mt-1 text-xs leading-5 text-muted-foreground">旧核对结果没有建议词；重新核对词组后会显示“建议改成”。</p> : null}
                          {item.note ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.note}</p> : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 md:justify-end">
                           <Button
                             type="button"
                             size="sm"
                             disabled={!dictionaryTerm || !targetDictionaryId || adding}
                             title={addTitle}
                             onClick={() =>
                               dictionaryTerm &&
                               void onAddToDictionary({
                                 term: term || dictionaryTerm,
                                 dictionaryTerm,
                                 replacement: suggestedTerm && term ? { from: term, to: suggestedTerm } : undefined,
                                 dictionaryId: targetDictionaryId,
                                 segmentId: item.segmentId,
                                 source: "doubt",
                               })
                             }
                           >
                             {adding ? "正在确认..." : suggestedTerm ? "确认并改原文" : "确认入库"}
                           </Button>
                          <Button type="button" size="sm" variant="outline" disabled={!term} title={replaceTitle} onClick={() => onEditDoubt(item)}>
                            {suggestedTerm ? "手动调整" : "手动改原文"}
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => onJumpToSegment(item.segmentId, undefined, "doubt", term || item.revisedText)}>
                            跳到片段
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => onIgnore(key, { term: term || item.revisedText, segmentId: item.segmentId, source: "doubt" })}>
                            忽略
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
            {activeTab === "terms" && (
              loading ? (
                <p className="p-3 text-sm text-muted-foreground">正在统计高频热词并筛除常用词...</p>
              ) : visibleTerms.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">当前阈值下暂无高频热词。</p>
              ) : (
                <div className="divide-y">
                  {visibleTerms.map((term) => {
                    const firstOccurrence = term.occurrences[0];
                    return (
                      <div key={term.term} className={cn("border-l-4 border-yellow-400 bg-yellow-50", activeTerm === term.term && "bg-yellow-100")}>
                        <div className="grid gap-3 px-3 py-2 text-sm lg:grid-cols-[minmax(0,1fr)_80px_minmax(360px,auto)] lg:items-center">
                          <button type="button" className="truncate text-left font-medium hover:underline" onClick={() => setExpandedTerm(expandedTerm === term.term ? null : term.term)}>
                            <span className="mr-2 text-xs">高频热词</span>
                            {term.term}
                            {term.category === "uncertain" ? <Badge variant="outline" className="ml-2">不确定</Badge> : null}
                          </button>
                          <span className="text-muted-foreground">{term.count} 次</span>
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={!targetDictionaryId || adding}
                              title={confirmDisabledTitle}
                              onClick={() => void onAddToDictionary({ term: term.term, dictionaryId: targetDictionaryId, segmentId: term.firstSegmentId, source: "frequent_term" })}
                            >
                              {adding ? "正在确认..." : "确认入库"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!firstOccurrence}
                              onClick={() => firstOccurrence && onEditOccurrence(term, firstOccurrence, "current")}
                            >
                              替换当前
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!firstOccurrence}
                              onClick={() => firstOccurrence && onEditOccurrence(term, firstOccurrence, "all")}
                            >
                              全部替换
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => onLocate(term)}>跳到片段</Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => onIgnore(`frequent_term:${term.term}:${term.firstSegmentId}`, { term: term.term, segmentId: term.firstSegmentId, source: "frequent_term" })}>忽略</Button>
                          </div>
                        </div>
                        {expandedTerm === term.term && (
                          <div className="space-y-2 border-t bg-background/80 p-3">
                            {term.reason ? <p className="text-xs text-muted-foreground">AI 判断：{term.reason}</p> : null}
                            {term.occurrences.map((occurrence, index) => (
                              <div key={`${term.term}-${occurrence.segmentId}-${occurrence.termStart}-${index}`} className="rounded-md border p-3 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-medium">位置 {index + 1} · 第 {occurrence.segmentIdx + 1} 段</span>
                                  <div className="flex gap-2">
                                    <Button type="button" size="sm" variant="outline" onClick={() => onLocateOccurrence(term, occurrence)}>跳转音频</Button>
                                    <Button type="button" size="sm" onClick={() => onEditOccurrence(term, occurrence, "current")}>替换当前</Button>
                                  </div>
                                </div>
                                <p className="mt-2 text-xs leading-5 text-muted-foreground">{renderTermContext(occurrence.context)}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            )}
            {activeTab === "postcheck" && (
              !hasSucceededRevision ? (
                <div className="space-y-3 p-3 text-sm text-muted-foreground">
                  <p>
                    后置 AI 自检会在「逐句整理 / 通顺流畅 / 总结归纳」完成后自动运行，找出整理稿里可能瞎编、丢字或单位错乱的段落。先完成一次整理，再回来看这里。
                  </p>
                  <Button type="button" size="sm" variant="outline" onClick={onGoToRevision}>
                    去整理 ↓
                  </Button>
                </div>
              ) : !postCheckRevision ? (
                <p className="p-3 text-sm text-muted-foreground">整理完成后这里会显示 AI 自检结果。</p>
              ) : postCheckItems.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">最近一次整理的后置自检未发现需要处理的问题。</p>
              ) : (
                <div className="divide-y">
                  {postCheckItems.map((item, index) => (
                    <div key={`${item.segmentId ?? "none"}-${item.start}-${index}`} className="grid gap-2 border-l-4 border-amber-400 bg-amber-50 px-3 py-3 text-sm md:grid-cols-[minmax(0,1fr)_auto]">
                      <div>
                        <Badge variant="outline">后置自检</Badge>
                        <p className="mt-2 font-medium">{item.text || `疑点 ${index + 1}`}</p>
                        {item.reason ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.reason}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        {item.segmentId ? (
                          <Button type="button" size="sm" variant="outline" onClick={() => onJumpToSegment(item.segmentId!, undefined, undefined, item.text)}>
                            跳到片段
                          </Button>
                        ) : null}
                        {item.segmentId ? (
                          <>
                            <Button type="button" size="sm" variant="outline" disabled={postCheckActionBusy} onClick={() => void onPostCheckAction(postCheckRevision.id, item.segmentId!, "accept")}>接受</Button>
                            <Button type="button" size="sm" variant="outline" disabled={postCheckActionBusy} onClick={() => void onPostCheckAction(postCheckRevision.id, item.segmentId!, "reject")}>拒绝</Button>
                            <Button type="button" size="sm" variant="ghost" disabled={postCheckActionBusy} onClick={() => void onPostCheckAction(postCheckRevision.id, item.segmentId!, "regenerate")}>重新生成</Button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      )}
      {confirmAction && (
        <SimpleConfirmDialog
          title={confirmAction.kind === "add" ? (bulkReplacementCount > 0 ? `全部确认并改原文` : `全部确认入库`) : `忽略 ${confirmAction.label}`}
          description={
            confirmAction.kind === "add"
              ? bulkReplacementCount > 0
                ? `确认 ${confirmAction.items.length} 个${confirmAction.label}并写入当前目标词库，其中 ${bulkReplacementCount} 个会同步替换原文转写分段。已存在的词会跳过。`
                : `确认 ${confirmAction.items.length} 个${confirmAction.label}并写入当前目标词库？已存在的词会跳过，待确认项会从列表移除。`
              : `忽略 ${confirmAction.items.length} 个${confirmAction.label}？此操作不可恢复。`
          }
          busy={bulkBusy}
          busyLabel="处理中..."
          confirmLabel={confirmAction.kind === "add" ? (bulkReplacementCount > 0 ? "确认并改原文" : "全部确认入库") : "确认忽略"}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => void confirmBulkAction()}
        />
      )}
    </section>
  );
}

function BatchReplaceDialog({
  prompt,
  busy,
  onReplaceAll,
  onSkip,
  onCurrentOnly,
}: {
  prompt: NonNullable<BatchReplacePrompt>;
  busy: boolean;
  onReplaceAll: () => void;
  onSkip: () => void;
  onCurrentOnly: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">是否批量替换？</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          你刚把「{prompt.from}」改成「{prompt.to}」。这个词在稿子中还出现 {prompt.remainingCount} 次，是否一起替换？
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onSkip}>
            跳过
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onCurrentOnly}>
            仅处理当前
          </Button>
          <Button type="button" disabled={busy} onClick={onReplaceAll}>
            {busy ? "替换中..." : "全部替换"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function FrequentTermEditDialog({
  prompt,
  busy,
  onChange,
  onCancel,
  onSubmit,
}: {
  prompt: NonNullable<FrequentTermEditPrompt>;
  busy: boolean;
  onChange: (replacement: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const isDoubt = prompt.source === "doubt";
  const isReplaceAll = prompt.source === "frequent_term" && prompt.scope === "all";
  const term = prompt.source === "frequent_term" ? prompt.term.term : prompt.term;
  const context = prompt.source === "frequent_term" ? prompt.occurrence.context : prompt.context;
  const title = isDoubt ? "替换词组疑点" : isReplaceAll ? "全部替换高频热词" : "替换当前热词";
  const description = isReplaceAll
    ? `会把这个任务里所有「${term}」替换为下面的新词。`
    : "这里只替换当前片段里标出的这一处。";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {"当前要处理「"}
          {term}
          {"」。"}
          {description}
        </p>
        <div className="mt-4 rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">
          {renderTermContext(context)}
        </div>
        <label className="mt-4 block">
          <span className="text-sm font-medium">替换为</span>
          <textarea
            className="mt-2 min-h-24 w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring"
            value={prompt.replacement}
            onChange={(event) => onChange(event.target.value)}
            autoFocus
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button type="button" disabled={busy || !prompt.replacement.trim()} onClick={onSubmit}>
            {busy ? "替换中..." : isReplaceAll ? "全部替换" : "替换当前"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SegmentRevisionModeDialog({
  busy,
  onClose,
  onSelect,
}: {
  busy: boolean;
  onClose: () => void;
  onSelect: (mode: Exclude<TranscriptRevisionMode, "summary">) => void;
}) {
  const modes = fullRevisionModes.filter((mode) => mode.mode !== "summary") as Array<{
    mode: Exclude<TranscriptRevisionMode, "summary">;
    label: string;
    description: string;
  }>;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">选择单段整理方式</h2>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">单段整理适合处理当前这一句话。总结归纳只支持整篇整理。</p>
        <div className="mt-4 grid gap-2">
          {modes.map((mode) => (
            <button
              key={mode.mode}
              type="button"
              disabled={busy}
              className="rounded-md border bg-background p-3 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => onSelect(mode.mode)}
            >
              <span className="font-medium">{mode.label}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{mode.description}</span>
            </button>
          ))}
        </div>
        <div className="mt-5 flex justify-end">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
        </div>
      </div>
    </div>
  );
}

function JobFailureRecoveryPanel({ job, onCopyDetails }: { job: TranscriptJob; onCopyDetails: () => void }) {
  return (
    <section className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="destructive">转写失败</Badge>
            <span className="text-xs text-muted-foreground">
              {formatProviderName(job.provider)} / {formatTransportName(job.transport)}
            </span>
          </div>
          <h2 className="mt-3 font-semibold text-destructive">这次转写没有完成</h2>
          <p className="mt-2 break-words leading-6 text-muted-foreground">
            {job.errorMessage ?? "服务没有返回具体错误。请先检查设置，再回到项目重新发起转写。"}
          </p>
          {job.progressMessage && job.progressMessage !== job.errorMessage ? (
            <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">{job.progressMessage}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 lg:justify-end">
          <Button asChild variant="outline" size="sm">
            <Link to="/app/settings">
              <Settings className="mr-2 h-4 w-4" />
              检查设置
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={job.projectId ? `/app/projects/${job.projectId}` : "/app"}>
              <RotateCcw className="mr-2 h-4 w-4" />
              回项目重试
            </Link>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onCopyDetails}>
            <Copy className="mr-2 h-4 w-4" />
            复制诊断
          </Button>
        </div>
      </div>
    </section>
  );
}

function TranscriptionProgressCard({ job }: { job: TranscriptJob }) {
  const stageIndex = getTranscriptionStageIndex(job.status);
  const progress = getTranscriptionProgress(job);
  const elapsedBase = job.startedAt ?? job.createdAt;
  const elapsedSec = elapsedBase ? Math.max(0, Math.round((Date.now() - new Date(elapsedBase).getTime()) / 1000)) : 0;
  const steps = [
    "音频已转码",
    job.transport === "flash" ? "已提交极速转写" : "已提交标准转写",
    job.transport === "flash" ? "等待同步返回" : "云端识别中",
    "写入分段结果",
  ];

  const statusMessage = job.progressMessage ?? steps[stageIndex];
  const durationText = job.durationSec ? `音频总时长 ${formatDuration(job.durationSec)}；` : "";
  const estimateText = buildTranscriptionEstimate(job, elapsedSec);

  return (
    <section className="rounded-lg border bg-card px-4 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">{job.status === "failed" ? "转写失败" : "转写进度"}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {job.status === "failed"
              ? job.errorMessage ?? "任务失败，请检查设置或重新转写。"
              : `当前阶段：${steps[stageIndex]}；已用时 ${formatDuration(elapsedSec)}。云端识别没有精确百分比，长录音通常需要几分钟到十几分钟。`}
          </p>
          {job.status !== "failed" && (
            <p className="mt-1 text-xs text-muted-foreground">
              {statusMessage}；{durationText}已等待 {formatDuration(elapsedSec)}；{estimateText}
            </p>
          )}
        </div>
        <Badge variant={job.status === "failed" ? "destructive" : "info"}>{formatJobStatusName(job.status)}</Badge>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded bg-muted">
        <div
          className={cn("h-full transition-all", job.status === "failed" ? "bg-destructive" : "bg-primary")}
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-4">
        {steps.map((step, index) => {
          const done = index < stageIndex || job.status === "succeeded";
          const active = index === stageIndex && job.status !== "failed";
          return (
            <div
              key={step}
              className={cn(
                "rounded-md border px-3 py-2",
                done && "border-primary/30 bg-primary/5 text-foreground",
                active && "border-primary bg-primary/10 text-foreground",
                job.status === "failed" && index === stageIndex && "border-destructive/40 bg-destructive/5 text-destructive"
              )}
            >
              {step}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function getTranscriptionStageIndex(status: string) {
  if (status === "pending") {
    return 1;
  }
  if (status === "running") {
    return 2;
  }
  if (status === "failed") {
    return 2;
  }
  return 3;
}

function getTranscriptionProgress(job: TranscriptJob) {
  if (typeof job.progressPercent === "number") {
    return Math.max(0, Math.min(100, job.progressPercent));
  }
  if (job.status === "pending") {
    return 35;
  }
  if (job.status === "running") {
    return 70;
  }
  if (job.status === "failed") {
    return 70;
  }
  return 100;
}

function buildTranscriptionEstimate(job: TranscriptJob, elapsedSec: number) {
  if (job.status === "pending") {
    return "正在提交，通常 1 分钟内进入识别";
  }
  if (job.status === "running") {
    if (job.durationSec && job.durationSec <= 300) {
      return "短音频通常还需要 1-3 分钟";
    }
    if (job.durationSec && job.durationSec <= 3600) {
      return "一般还需要几分钟，请不要关闭后端服务";
    }
    return `长音频会更久，当前已等待 ${formatDuration(elapsedSec)}`;
  }
  return job.status === "succeeded" ? "已完成" : "失败后可回到项目页重新转写";
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const shortcuts = [
    ["Space", "播放 / 暂停（焦点不在文本框时）"],
    ["Tab / Shift+Tab", "切换上一段 / 下一段文本框"],
    ["Ctrl+Enter", "跳转音频到当前编辑段"],
    ["Ctrl+↑ / Ctrl+↓", "调整倍速"],
    ["Esc", "取消当前文本框焦点"],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">快捷键</h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="mt-4 divide-y rounded-md border">
          {shortcuts.map(([key, value]) => (
            <div key={key} className="grid grid-cols-[150px_minmax(0,1fr)] gap-3 px-3 py-2 text-sm">
              <kbd className="font-mono text-xs text-muted-foreground">{key}</kbd>
              <span>{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}



function segmentText(segment: TranscriptSegment) {
  return segment.editedText ?? segment.originalText;
}

function formatSpeakerLabel(speakerId?: string | null) {
  if (!speakerId) {
    return "单说话人";
  }
  const match = speakerId.match(/\d+/);
  if (!match) {
    return `说话人 ${speakerId}`;
  }
  const index = Number(match[0]);
  if (!Number.isFinite(index)) {
    return `说话人 ${speakerId}`;
  }
  return `说话人 ${String.fromCharCode(65 + Math.max(0, index % 26))}`;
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

function findClosestSegmentByMs(segments: TranscriptSegment[], targetMs: number) {
  if (segments.length === 0) {
    return null;
  }
  return segments.reduce((closest, segment) =>
    Math.abs(segment.startMs - targetMs) < Math.abs(closest.startMs - targetMs) ? segment : closest
  );
}

function truncateChapterTitle(title: string) {
  const chars = Array.from(title);
  return chars.length > 12 ? `${chars.slice(0, 12).join("")}...` : title;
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

function formatProviderName(provider: string) {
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

function formatLlmProfileOption(profile: LlmProfile) {
  return `${profile.name} (${profile.providerKind}/${profile.model || "未填模型"})`;
}

function truncateText(value: string, maxChars: number) {
  const chars = Array.from(value);
  return chars.length > maxChars ? `${chars.slice(0, Math.max(0, maxChars - 1)).join("")}…` : value;
}

function formatRevisionModeName(mode: string) {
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

function insertPlainTextAtSelection(text: string) {
  if (typeof document.execCommand === "function" && document.execCommand("insertText", false, text)) {
    return;
  }

  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return;
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  range.insertNode(document.createTextNode(text));
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function isEditableShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function resizeTextarea(node: HTMLTextAreaElement | null) {
  if (!node) {
    return;
  }
  node.style.height = "auto";
  node.style.height = `${node.scrollHeight}px`;
}

function sanitizeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "AI整理稿";
}

function revisionToPlainText(revision: TranscriptRevision) {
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

function revisionToMarkdown(revision: TranscriptRevision) {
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

function formatTimestamp(valueMs: number, withMillis = false) {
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
