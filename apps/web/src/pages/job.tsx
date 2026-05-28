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
} from "@local-stt/shared";
import WaveSurfer from "wavesurfer.js";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  FileDown,
  Keyboard,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Star,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { useToast } from "@/lib/toast";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";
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
import { JobStatusBadge } from "@/components/job-status-badge";
import { TextToolbar, TextToolbarFrame, TextToolbarProvider, stripMarkdownFormatting, useTextToolbar } from "@/components/text-toolbar";
import { triggerBrowserDownload } from "@/lib/download";
import { notifyRevisionDone } from "@/lib/notification";
import { IfMode } from "@/lib/display-mode";
import { useDisplayMode } from "@/lib/display-mode-core";
import {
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
  listProjectTerms,
  listJobRevisions,
  listLlmProfiles,
  updateSegmentMark,
  updateSegment,
  updateRevisionDiff,
  createDictionaryEntry,
  listDictionaries,
  recordPendingAction,
  listPromptTemplates,
  acceptHallucinationSegment,
  rejectHallucinationSegment,
  regenerateHallucinationSegment,
  retryFailedRevisionBatches,
  syncJobToObsidian,
  type TranscriptExportOptions,
  type TranscriptExportFormat,
} from "@/lib/api";
import { toErrorToast, toUserErrorMessage } from "@/lib/error-messages";

const RevisionEstimateDialog = lazy(() =>
  import("@/components/revision-ui").then((module) => ({ default: module.RevisionEstimateDialog }))
);







const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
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

type FrequentTermEditPrompt = {
  term: FrequentTerm;
  occurrence: FrequentTermOccurrence;
  replacement: string;
} | null;

type EstimateRequest = {
  mode: TranscriptRevisionMode;
  confirm: boolean;
  templateId?: string;
  profileId?: string | null;
};

function isRevisionArticleDiff(diff: TranscriptRevision["diff"]): diff is TranscriptRevisionArticle {
  return !Array.isArray(diff) && typeof diff.article === "string" && Array.isArray(diff.chapters);
}

function getRevisionDiffItems(revision: TranscriptRevision): TranscriptRevisionDiffItem[] {
  return Array.isArray(revision.diff) ? revision.diff : [];
}

export function JobPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const displayMode = useDisplayMode();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const lastAutoScrollIndex = useRef(-1);
  const autoScrollPausedUntil = useRef(0);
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
  const [pendingRevisionMode, setPendingRevisionMode] = useState<TranscriptRevisionMode>("polished");
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  const [selectedAiMode, setSelectedAiMode] = useState<TranscriptRevisionMode>("polished");
  const [selectedLlmProfileId, setSelectedLlmProfileId] = useState(() => safeReadStorage("workbench.lastUsedProfileId") ?? "");
  const [segmentRevisionTarget, setSegmentRevisionTarget] = useState<string | null>(null);
  const [frequentPanelOpen, setFrequentPanelOpen] = useState(() => safeReadStorage("workbench.frequentPanelOpen") !== "false");
  const [frequentThreshold, setFrequentThreshold] = useState(5);
  const [activeFrequentTerm, setActiveFrequentTerm] = useState<FrequentTerm | null>(null);
  const [batchReplacePrompt, setBatchReplacePrompt] = useState<BatchReplacePrompt>(null);
  const [frequentTermEditPrompt, setFrequentTermEditPrompt] = useState<FrequentTermEditPrompt>(null);
  const [mobilePane, setMobilePane] = useState<"player" | "text" | "pending">("text");
  const [ignoredPendingKeys, setIgnoredPendingKeys] = useState<string[]>([]);
  const [targetDictionaryId, setTargetDictionaryId] = useState("");
  const [transcriptViewMode, setTranscriptViewMode] = useState<"segments" | "continuous">(
    () => (safeReadStorage("workbench.transcriptViewMode") === "continuous" ? "continuous" : "segments")
  );
  const [showProjectTermMarks, setShowProjectTermMarks] = useState(
    () => safeReadStorage("workbench.showProjectTermMarks") !== "false"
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
      query.state.data?.some((revision) => revision.status === "pending" || revision.status === "running") ? 2000 : false,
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
  const defaultLlmProfile = llmProfiles.find((profile) => profile.isDefault) ?? null;
  const revisionsByMode = useMemo(() => {
    const map = new Map<TranscriptRevisionMode, TranscriptRevision>();
    for (const revision of revisionsQuery.data ?? []) {
      if (!map.has(revision.mode)) {
        map.set(revision.mode, revision);
      }
    }
    return map;
  }, [revisionsQuery.data]);
  const selectedRevision = revisionsByMode.get(selectedAiMode) ?? null;
  const selectedRevisionId = selectedRevision?.id ?? null;
  const selectedRevisionStatus = selectedRevision?.status ?? null;
  const summaryRevision = revisionsByMode.get("summary") ?? null;
  const doubtRevision = revisionsByMode.get("doubts") ?? null;
  const summaryResult = (summaryRevision?.contentJson ?? summaryRevision?.resultJson ?? null) as TranscriptSummaryResult | null;

  useEffect(() => {
    if (!id || !selectedRevisionId || (selectedRevisionStatus !== "pending" && selectedRevisionStatus !== "running")) {
      return;
    }

    let source: EventSource | null = null;
    let retryCount = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const revisionId = selectedRevisionId;

    const upsertRevision = (revision: TranscriptRevision) => {
      queryClient.setQueryData<TranscriptRevision[]>(["job", id, "revisions"], (current) => {
        const rows = current ?? [];
        if (rows.some((item) => item.id === revision.id)) {
          return rows.map((item) => (item.id === revision.id ? revision : item));
        }
        return [revision, ...rows];
      });
    };

    const connect = () => {
      source?.close();
      source = new EventSource(`/api/revisions/${revisionId}/events`);
      source.addEventListener("revision", (event) => {
        retryCount = 0;
        upsertRevision(JSON.parse(event.data) as TranscriptRevision);
      });
      source.addEventListener("done", (event) => {
        const revision = JSON.parse(event.data) as TranscriptRevision;
        upsertRevision(revision);
        if (revision.status === "succeeded" || revision.status === "partial_failure" || revision.status === "failed") {
          notifyRevisionDone({
            jobName: jobQuery.data?.mediaName ?? "AI 整理任务",
            status: revision.status,
            jobUrl: window.location.href,
          });
        }
        source?.close();
        void queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
      });
      source.onerror = () => {
        source?.close();
        if (retryCount >= 1) {
          void queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
          return;
        }
        retryCount += 1;
        reconnectTimer = setTimeout(connect, 1_000);
      };
    };

    connect();

    return () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      source?.close();
    };
  }, [id, jobQuery.data?.mediaName, queryClient, selectedRevisionId, selectedRevisionStatus]);

  const deferredSegments = useDeferredValue(segments);
  const editedCount = useMemo(() => segments.filter((segment) => segment.edited).length, [segments]);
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
    () => normalizeChapters(jobQuery.data?.chapters ?? summaryResult?.chapters ?? [], deferredSegments),
    [deferredSegments, jobQuery.data?.chapters, summaryResult?.chapters]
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

  const singleTermReplaceMutation = useMutation({
    mutationFn: async (prompt: NonNullable<FrequentTermEditPrompt>) => {
      const segment = segments.find((item) => item.id === prompt.occurrence.segmentId);
      if (!segment) {
        throw new Error("找不到对应分段");
      }
      const current = segmentText(segment);
      const before = current.slice(0, prompt.occurrence.termStart);
      const after = current.slice(prompt.occurrence.termEnd);
      const nextText = `${before}${prompt.replacement}${after}`;
      return {
        updated: await updateSegment(segment.id, nextText),
        beforeText: current,
        afterText: nextText,
        term: prompt.term,
        replacement: prompt.replacement,
      };
    },
    onSuccess: async ({ updated, beforeText, term, replacement }) => {
      updateSegmentCache(updated);
      setFrequentTermEditPrompt(null);
      setActiveFrequentTerm(term);
      await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
      if (beforeText.includes(term.term) && replacement && replacement !== term.term) {
        const remainingCount = Math.max(0, term.count - 1);
        if (remainingCount > 0) {
          setBatchReplacePrompt({ from: term.term, to: replacement, remainingCount });
        }
      }
    },
    onError: (error) => toast(toErrorToast(error, "修改高频词失败")),
  });

  const addPendingTermMutation = useMutation({
    mutationFn: async (input: { term: string; dictionaryId: string; segmentId?: string; source: "frequent_term" | "doubt" }) => {
      await createDictionaryEntry(input.dictionaryId, {
        pattern: input.term,
        replacement: input.term,
        matchType: "exact",
        enabled: true,
        note: "来自工作台待确认",
      });
      await recordPendingAction(id!, {
        action: "add_to_dictionary",
        term: input.term,
        segmentId: input.segmentId,
        dictionaryId: input.dictionaryId,
        source: input.source,
      });
      return input;
    },
    onSuccess: (input) => {
      setIgnoredPendingKeys((current) => [...current, `${input.source}:${input.term}:${input.segmentId ?? ""}`]);
      toast({ tone: "success", message: "已加入参考词库" });
      void queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
    onError: (error) => toast(toErrorToast(error, "加入词典失败")),
  });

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
      const remainingCount = Math.max(0, (frequentTermsQuery.data ?? []).find((item) => item.term === activeFrequentTerm.term)?.count ?? 0);
      if (remainingCount > 1) {
        setBatchReplacePrompt({
          from: activeFrequentTerm.term,
          to: replacement,
          remainingCount: remainingCount - 1,
        });
      }
    },
    [activeFrequentTerm, frequentTermsQuery.data, updateSegmentCache]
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
    mutationFn: (request: EstimateRequest) => estimateJobRevision(id!, request.mode, request.profileId),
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
    mutationFn: (input: { mode: TranscriptRevisionMode; templateId?: string; profileId?: string | null }) =>
      createFullRevision(id!, input.mode, input.templateId, input.profileId),
    onMutate: () => toast({ tone: "info", message: "正在创建 AI 整理任务，完成后会自动刷新。" }),
    onSuccess: async () => {
      setEstimateOpen(false);
      toast({ tone: "info", message: "AI 整理中，通常约 30 秒，长音频会更久。完成后会自动显示对比。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 校对创建失败")),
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
  const selectedRevisionDiffItems = selectedRevision ? getRevisionDiffItems(selectedRevision) : [];
  const selectedRevisionCanApply =
    (selectedRevisionMode === "verbatim" || selectedRevisionMode === "polished" || selectedRevisionMode === "fluent") &&
    selectedRevisionDiffItems.length > 0;
  const selectedRevisionChangedCount =
    selectedRevisionDiffItems.filter((item) => item.originalText !== item.revisedText).length;
  const selectedRevisionAcceptedCount = selectedRevisionDiffItems.filter((item) => item.accepted === true).length;
  const selectedRevisionApplyLabel = selectedRevisionAcceptedCount > 0 ? "应用修订" : "应用全部修订";
  const selectedRevisionApplyTitle =
    selectedRevisionAcceptedCount > 0
      ? "应用已勾选的修订"
      : "未单独勾选时，会应用本次整理中所有发生变化的段落";
  const anyRevisionBusy = (revisionsQuery.data ?? []).some(
    (revision) => revision.status === "pending" || revision.status === "running"
  );
  const beginFullRevision = useCallback(
    (mode: TranscriptRevisionMode, confirm = true, templateId?: string) => {
      setSelectedAiMode(mode);
      setPendingRevisionMode(mode);
      setPendingTemplateId(templateId ?? null);
      estimateMutation.mutate({ mode, confirm, templateId, profileId: selectedLlmProfileId || null });
    },
    [estimateMutation, selectedLlmProfileId]
  );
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
      safeWriteStorage("workbench.transcriptViewMode", "segments");
      setActiveFrequentTerm(term);
      const index = deferredSegments.findIndex((segment) => segment.id === occurrence.segmentId);
      if (index >= 0) {
        rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
        seekToMs(occurrence.startMs);
        window.setTimeout(() => textareaRefs.current.get(occurrence.segmentId)?.focus(), 80);
      }
    },
    [deferredSegments, rowVirtualizer, seekToMs]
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

  const ignorePendingItem = useCallback(
    (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => {
      setIgnoredPendingKeys((current) => (current.includes(key) ? current : [...current, key]));
      if (id) {
        void recordPendingAction(id, { action: "ignore", ...input });
      }
    },
    [id]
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
    safeWriteStorage("workbench.frequentPanelOpen", frequentPanelOpen ? "true" : "false");
  }, [frequentPanelOpen]);

  useEffect(() => {
    safeWriteStorage("workbench.transcriptViewMode", transcriptViewMode);
  }, [transcriptViewMode]);

  useEffect(() => {
    safeWriteStorage("workbench.showProjectTermMarks", showProjectTermMarks ? "true" : "false");
  }, [showProjectTermMarks]);

  useEffect(() => {
    safeWriteStorage("workbench.lastUsedProfileId", selectedLlmProfileId);
  }, [selectedLlmProfileId]);

  useEffect(() => {
    if (!selectedLlmProfileId || llmProfiles.length === 0) {
      return;
    }
    if (!llmProfiles.some((profile) => profile.id === selectedLlmProfileId)) {
      setSelectedLlmProfileId("");
    }
  }, [llmProfiles, selectedLlmProfileId]);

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
    return <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive">任务加载失败</p>;
  }

  const job = jobQuery.data;
  const audioDuration = audioDurationSec || job.durationSec || 0;
  const progressValue = audioDuration > 0 ? Math.min(currentTimeMs / 1000, audioDuration) : 0;
  const revisionBusy =
    fullRevisionMutation.isPending ||
    anyRevisionBusy;
  const revisionTemplates = promptTemplatesQuery.data ?? [];
  const visibleRevisionTemplates =
    displayMode.mode === "simple" ? fallbackPromptTemplates : revisionTemplates.length > 0 ? revisionTemplates : fallbackPromptTemplates;
  const customRevisionTemplates = visibleRevisionTemplates.filter((template) => !template.isBuiltIn);
  const canSyncToObsidian = Boolean(obsidianConfigQuery.data?.vaultPath?.trim());
  const selectedRevisionText = selectedRevision ? revisionToPlainText(selectedRevision) : "";
  const handleAiModeSelected = (mode: TranscriptRevisionMode) => {
    setSelectedAiMode(mode);
    if (revisionsByMode.has(mode) || job.status !== "succeeded" || segments.length === 0 || revisionBusy || estimateMutation.isPending) {
      return;
    }
    beginFullRevision(mode);
  };

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] space-y-4 px-3 py-3 animate-fade-in sm:px-4 xl:min-h-screen">
      <div className="sticky top-16 z-30 space-y-3 xl:top-4">
        <header className="rounded-lg border bg-card/95 px-4 py-3 shadow-sm backdrop-blur">
          <div className="flex w-full flex-wrap items-center gap-3">
            <Button asChild variant="outline" size="icon" aria-label="返回项目">
              <Link to={job.projectId ? `/app/projects/${job.projectId}` : "/app"}>
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-semibold leading-7 text-foreground">{job.projectName ?? "未命名项目"}</h1>
              <p className="truncate text-base font-semibold text-muted-foreground">{job.mediaName ?? job.mediaFileId}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <JobStatusBadge status={job.status} />
                <Badge variant="outline">{formatProviderName(job.provider)}</Badge>
                <Badge variant={job.transport === "flash" ? "info" : "secondary"}>{formatTransportName(job.transport)}</Badge>
                <Badge variant="outline" className="font-normal">
                  已应用 {job.hotwordCount ?? 0} 个热词
                </Badge>
                <span className="text-xs text-muted-foreground">
                  已编辑 {editedCount} / {segments.length}
                </span>
                <Badge variant="outline" className="font-normal">自动保存</Badge>
              </div>
            </div>
            <Button asChild variant="outline">
              <Link to={`/app/jobs/${job.id}/highlights`}>
                <Star className="mr-2 h-4 w-4" />
                精华页
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={exportSelectedMutation.isPending || segments.length === 0}>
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
                        options: {
                          ...current.options,
                          [option.key]: !current.options[option.key],
                        },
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
            <Button variant="outline" size="icon" onClick={() => setShortcutsOpen(true)} aria-label="快捷键">
              <Keyboard className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <section className="rounded-lg border bg-card/95 px-3 py-2 shadow-sm backdrop-blur">
          <div className="flex items-center gap-3">
            <Button
              size="icon"
              className="h-9 w-9 shrink-0"
              onClick={togglePlayback}
              aria-label={isPlaying ? "暂停" : "播放"}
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
        </section>
      </div>

      <section className={cn("rounded-lg border bg-card/95 p-4 shadow-sm backdrop-blur", mobilePane !== "player" && "hidden md:block")}>
          <audio
            ref={audioRef}
            src={`/api/media/${job.mediaFileId}/file`}
            preload="metadata"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onTimeUpdate={(event) => setCurrentTimeMs(event.currentTarget.currentTime * 1000)}
            onLoadedMetadata={(event) => setAudioDurationSec(event.currentTarget.duration || 0)}
          />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium">音频播放器</p>
              </div>
              <WaveformView mediaFileId={job.mediaFileId} currentTimeMs={currentTimeMs} durationSec={audioDuration} onSeek={seekToMs} />
              <div className="mt-3 flex items-center gap-3">
                <Button size="icon" onClick={togglePlayback} aria-label={isPlaying ? "暂停" : "播放"}>
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => jumpAudioBySeconds(-15)}>
                  ⏮ -15s
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => jumpAudioBySeconds(15)}>
                  ⏭ +15s
                </Button>
                <div className="min-w-0 flex-1">
                  <input
                    aria-label="播放进度"
                    className="w-full accent-primary"
                    type="range"
                    min={0}
                    max={Math.max(audioDuration, 0)}
                    step={0.05}
                    value={progressValue}
                    onInput={(event) => seekToMs(Number(event.currentTarget.value) * 1000)}
                    onChange={(event) => seekToMs(Number(event.target.value) * 1000)}
                  />
                  <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                    <span>{formatTimestamp(currentTimeMs)}</span>
                    <span>{formatTimestamp(audioDuration * 1000)}</span>
                  </div>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
                <label className="text-xs text-muted-foreground">
                  倍速
                  <select
                    className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground"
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
                <label className="text-xs text-muted-foreground">
                  音量
                  <div className="mt-1 flex h-11 items-center gap-2 rounded-md border px-2">
                    <button
                      type="button"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => setVolume((current) => (current === 0 ? 1 : 0))}
                      aria-label={volume === 0 ? "取消静音" : "静音"}
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                    <input
                      aria-label="音量"
                      className="w-full accent-primary"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(volume * 100)}
                      onChange={(event) => setVolume(Number(event.target.value) / 100)}
                    />
                    <span className="w-12 text-right text-xs text-muted-foreground">{volume === 0 ? "静音" : `${Math.round(volume * 100)}%`}</span>
                  </div>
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
        </section>

      {job.errorMessage && (
        <div>
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {job.errorMessage}
          </p>
        </div>
      )}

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

      <section className={cn("rounded-lg border bg-card p-4", mobilePane !== "text" && "hidden md:block")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium">全文总结归纳</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {summaryRevision ? `${formatJobStatusName(summaryRevision.status)} · ${formatRevisionModeName(summaryRevision.mode)}` : "还没有生成总结"}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
            onClick={() => beginFullRevision("summary")}
          >
            {summaryRevision ? "重新生成总结" : "生成总结"}
          </Button>
        </div>
        {summaryRevision?.status === "pending" || summaryRevision?.status === "running" ? (
          <p className="mt-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-primary">
            正在生成总结，完成后会自动显示全文概要和章节。
          </p>
        ) : summaryResult?.overview ? (
          <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <p className="text-sm leading-6">{summaryResult.overview}</p>
            <div className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2 lg:grid-cols-1">
              {summaryResult.keyPoints.slice(0, 3).map((point) => (
                <p key={point} className="rounded-md bg-muted/40 px-3 py-2">
                  {point}
                </p>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">转写完成后会自动生成全文概要、重点和章节依据。</p>
        )}
      </section>

      <section className={cn("rounded-lg border bg-card p-4", mobilePane !== "text" && "hidden md:block")}>
        <ChapterStrip chapters={chapters} currentTimeMs={currentTimeMs} onJump={seekToMs} />
      </section>

      {job.status === "succeeded" && (
        <div className={cn(mobilePane !== "pending" && "hidden md:block")}>
          <FrequentTermsPanel
            open={frequentPanelOpen}
            onToggle={() => setFrequentPanelOpen((current) => !current)}
            threshold={frequentThreshold}
            onThresholdChange={setFrequentThreshold}
            terms={frequentTermsQuery.data ?? []}
            loading={frequentTermsQuery.isLoading}
            activeTerm={activeFrequentTerm?.term ?? null}
            onLocate={locateFrequentTerm}
            onLocateOccurrence={locateFrequentOccurrence}
            onEditOccurrence={(term, occurrence) =>
              setFrequentTermEditPrompt({ term, occurrence, replacement: term.term })
            }
            doubtRevision={doubtRevision}
            dictionaries={professionalDictionariesQuery.data ?? []}
            targetDictionaryId={targetDictionaryId}
            onTargetDictionaryChange={setTargetDictionaryId}
            ignoredKeys={ignoredPendingKeys}
            adding={addPendingTermMutation.isPending}
            onAddToDictionary={(input) => addPendingTermMutation.mutate(input)}
            onIgnore={ignorePendingItem}
            onJumpToSegment={jumpToSegment}
          />
        </div>
      )}

      <div className={cn("grid w-full gap-4 xl:grid-cols-2", mobilePane !== "text" && "hidden md:grid")}>
        <section className="min-w-0 rounded-lg border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="text-base font-medium">原始转写分段</h2>
              <p className="text-xs text-muted-foreground">
                {segmentsQuery.isLoading ? "正在加载分段..." : `${segments.length} 段`}
              </p>
            </div>
            <div className="flex rounded-md border bg-background p-1">
              <button
                className={cn(
                  "rounded px-3 py-1 text-sm",
                  transcriptViewMode === "segments" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                )}
                onClick={() => setTranscriptViewMode("segments")}
              >
                分段模式
              </button>
              <button
                className={cn(
                  "rounded px-3 py-1 text-sm",
                  transcriptViewMode === "continuous" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                )}
                onClick={() => setTranscriptViewMode("continuous")}
              >
                连续稿模式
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
          {segmentsQuery.isError && <p className="p-4 text-sm text-destructive">分段加载失败</p>}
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
        </section>

        <TextToolbarProvider>
          <TextToolbarFrame>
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
                      <span className="ml-1 text-xs opacity-80" title={mode.description}>
                        ?
                      </span>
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
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  模型：
                  <select
                    className="h-9 max-w-[260px] rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-primary/40"
                    value={selectedLlmProfileId}
                    disabled={llmProfilesQuery.isLoading || llmProfiles.length === 0}
                    onChange={(event) => setSelectedLlmProfileId(event.target.value)}
                  >
                    <option value="">
                      默认：{defaultLlmProfile ? formatLlmProfileOption(defaultLlmProfile) : "设置页默认服务"}
                    </option>
                    {llmProfiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.isDefault ? "★ " : ""}
                        {formatLlmProfileOption(profile)}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type="button"
                  size="sm"
                  disabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
                  onClick={() => beginFullRevision(selectedAiMode)}
                >
                  {estimateMutation.isPending || revisionBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
                  开始整理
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
                retryFailedBusy={retryFailedRevisionBatchesMutation.isPending}
                onRetryFailed={() => retryFailedRevisionBatchesMutation.mutate(selectedRevision.id)}
                onJumpToSegment={jumpToSegment}
                onHallucinationAction={(segmentId, action) =>
                  hallucinationActionMutation.mutate({ revisionId: selectedRevision.id, segmentId, action })
                }
              />
            )}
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
          busy={singleTermReplaceMutation.isPending}
          onChange={(replacement) => setFrequentTermEditPrompt({ ...frequentTermEditPrompt, replacement })}
          onCancel={() => setFrequentTermEditPrompt(null)}
          onSubmit={() => singleTermReplaceMutation.mutate(frequentTermEditPrompt)}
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
    const waveSurfer = WaveSurfer.create({
      container: containerRef.current,
      url: `/api/media/${mediaFileId}/file`,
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
    return () => {
      unlisten();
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

function ChapterStrip({
  chapters,
  currentTimeMs,
  onJump,
}: {
  chapters: TranscriptChapter[];
  currentTimeMs: number;
  onJump: (ms: number) => void;
}) {
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-medium">章节自动划分</p>
        <Badge variant="outline">{chapters.length} 段</Badge>
      </div>
      {chapters.length === 0 ? (
        <p className="text-sm text-muted-foreground">生成全文总结后显示章节横条。</p>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {chapters.map((chapter, index) => {
            const active = currentTimeMs >= chapter.startMs && currentTimeMs < chapter.endMs;
            return (
              <button
                key={`${chapter.title}-${chapter.startMs}-${index}`}
                type="button"
                className={cn(
                  "min-w-36 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
                )}
                onClick={() => onJump(chapter.startMs)}
              >
                <span className="block truncate font-medium">{chapter.title}</span>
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

function PartialRevisionPreview({
  revision,
  segments,
  onJumpToSegment,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  onJumpToSegment: (segmentId: string, startMs?: number, source?: "frequent_term" | "doubt", term?: string) => void;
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
                        {chapter.title}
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
  retryFailedBusy: boolean;
  onRetryFailed: () => void;
  onJumpToSegment: (segmentId: string, startMs?: number, source?: "frequent_term" | "doubt", term?: string) => void;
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
    return <p className="p-4 text-sm text-destructive">{revision.errorMessage ?? "AI 整理失败"}</p>;
  }
  if (revision.status === "partial_failure") {
    return (
      <div className="space-y-3 p-4">
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">AI 整理部分完成</p>
          <p className="mt-1">{revision.errorMessage ?? `${revision.partialFailureCount} 批失败，可重试失败批次。`}</p>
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
        {renderHighlightedText(text, toolbar.searchQuery)}
      </article>
    );
  }
  if (articleDiff && revision.mode !== "doubts") {
    const text = toolbar.plainText ? stripMarkdownFormatting(articleDiff.article) : articleDiff.article;
    return (
      <div
        className={cn(
          articleClassName,
          "grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]"
        )}
        style={articleStyle}
      >
        <article className="whitespace-pre-wrap leading-7">
          {renderHighlightedText(text, toolbar.searchQuery)}
        </article>
        {articleDiff.chapters.length > 0 && (
          <aside className="border-t pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
            <h3 className="text-sm font-medium">章节</h3>
            <ul className="mt-2 space-y-1">
              {articleDiff.chapters.map((chapter) => {
                const segment = segmentById.get(chapter.anchorSegmentId);
                return (
                  <li key={`${chapter.anchorSegmentId}-${chapter.title}`}>
                    <button
                      type="button"
                      className="w-full rounded px-2 py-1 text-left text-sm text-primary hover:bg-accent"
                      onClick={() => onJumpToSegment(chapter.anchorSegmentId, segment?.startMs, "doubt", chapter.title)}
                    >
                      {chapter.title}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">暂无整理稿内容。</p>;
  }

  return (
    <article className={articleClassName} style={articleStyle}>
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
          "grid gap-3 rounded-md border bg-background px-3 py-3 transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40 sm:grid-cols-[84px_minmax(0,1fr)_86px]",
          isCurrent && "border-blue-200 bg-blue-50 dark:border-primary/50 dark:bg-primary/10",
          segment.isMarked && "border-yellow-300 bg-yellow-50"
        )}
      >
        <button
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
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-10 rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              onClick={() => onFocusRelative(segment.id, -1)}
            >
              上一段
            </button>
            <button
              type="button"
              className="min-h-10 rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              onClick={() => onJump(segment.startMs)}
            >
              跳到开头
            </button>
            <button
              type="button"
              className="min-h-10 rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              onClick={() => onFocusRelative(segment.id, 1)}
            >
              下一段
            </button>
          </div>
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
          <IfMode mode="standard">
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              title="AI 校对此段"
              aria-label="AI 校对此段"
              onClick={() => onRevise(segment.id)}
              disabled={revisingSegmentId === segment.id}
            >
              {revisingSegmentId === segment.id ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
            </button>
          </IfMode>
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
  return (
    <div className="h-[calc(100dvh-178px)] min-h-[520px] overflow-auto p-4">
      <article className="rounded-lg border bg-background p-5 text-base leading-8">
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
    const value = spanRef.current?.textContent?.trim() ?? "";
    if (value && value !== text) {
      saveMutation.mutate(value);
    }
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

function FrequentTermsPanel({
  open,
  onToggle,
  threshold,
  onThresholdChange,
  terms,
  loading,
  activeTerm,
  onLocate,
  onLocateOccurrence,
  onEditOccurrence,
  doubtRevision,
  dictionaries,
  targetDictionaryId,
  onTargetDictionaryChange,
  ignoredKeys,
  adding,
  onAddToDictionary,
  onIgnore,
  onJumpToSegment,
}: {
  open: boolean;
  onToggle: () => void;
  threshold: number;
  onThresholdChange: (value: number) => void;
  terms: FrequentTerm[];
  loading: boolean;
  activeTerm: string | null;
  onLocate: (term: FrequentTerm) => void;
  onLocateOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence) => void;
  onEditOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence) => void;
  doubtRevision: TranscriptRevision | null;
  dictionaries: Dictionary[];
  targetDictionaryId: string;
  onTargetDictionaryChange: (value: string) => void;
  ignoredKeys: string[];
  adding: boolean;
  onAddToDictionary: (input: { term: string; dictionaryId: string; segmentId?: string; source: "frequent_term" | "doubt" }) => void;
  onIgnore: (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => void;
  onJumpToSegment: (segmentId: string, startMs?: number, source?: "frequent_term" | "doubt", term?: string) => void;
}) {
  const [expandedTerm, setExpandedTerm] = useState<string | null>(null);
  const doubtItems = doubtRevision ? getRevisionDiffItems(doubtRevision).filter((item) => item.kind === "question") : [];
  const visibleTerms = terms.filter((term) => !ignoredKeys.includes(`frequent_term:${term.term}:${term.firstSegmentId}`));
  const visibleDoubts = doubtItems.filter((item) => !ignoredKeys.includes(`doubt:${item.revisedText}:${item.segmentId}`));
  return (
    <section className="rounded-lg border bg-card">
      <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={onToggle}>
        <div>
          <p className="font-medium">待确认</p>
          <p className="mt-1 text-xs text-muted-foreground">疑点和高频词合并在这里处理。</p>
        </div>
        <Badge variant="outline">{visibleTerms.length + visibleDoubts.length} 项</Badge>
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" variant="outline" onClick={onToggle}>
              {open ? "收起" : "展开"}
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
            {[3, 5, 10].map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={threshold === value ? "default" : "outline"}
                onClick={() => onThresholdChange(value)}
              >
                {value}
              </Button>
            ))}
            <input
              className="h-9 w-20 rounded-md border px-2 text-sm"
              type="number"
              min={1}
              max={100}
              value={threshold}
              onChange={(event) => onThresholdChange(Math.max(1, Number(event.target.value) || 1))}
              aria-label="自定义阈值"
            />
          </div>
          <div className="mt-3 max-h-96 overflow-auto rounded-md border">
            {visibleDoubts.length > 0 && (
              <div className="divide-y border-b">
                {visibleDoubts.map((item) => {
                  const key = `doubt:${item.revisedText}:${item.segmentId}`;
                  return (
                    <div key={key} className="grid gap-2 border-l-4 border-red-400 bg-red-50 px-3 py-3 text-sm md:grid-cols-[minmax(0,1fr)_auto]">
                      <div>
                        <Badge variant="destructive">🔴 AI 不确定</Badge>
                        <p className="mt-2 font-medium">{item.revisedText}</p>
                        {item.note ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.note}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => onJumpToSegment(item.segmentId, undefined, "doubt", item.revisedText)}
                        >
                          跳到那段
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!targetDictionaryId || adding}
                          onClick={() =>
                            onAddToDictionary({
                              term: item.revisedText,
                              dictionaryId: targetDictionaryId,
                              segmentId: item.segmentId,
                              source: "doubt",
                            })
                          }
                        >
                          加入词典
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => onIgnore(key, { term: item.revisedText, segmentId: item.segmentId, source: "doubt" })}>
                          忽略
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {loading ? (
              <p className="p-3 text-sm text-muted-foreground">正在统计...</p>
            ) : visibleTerms.length === 0 && visibleDoubts.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">当前没有待确认项目。</p>
            ) : visibleTerms.length > 0 ? (
              <div className="divide-y">
                {visibleTerms.map((term) => (
                  <div
                    key={term.term}
                    className={cn(
                      "border-l-4 border-yellow-400 bg-yellow-50",
                      activeTerm === term.term && "bg-yellow-100"
                    )}
                  >
                    <div className="grid gap-3 px-3 py-2 text-sm md:grid-cols-[minmax(0,1fr)_80px_360px] md:items-center">
                      <button
                        type="button"
                        className="truncate text-left font-medium hover:underline"
                        onClick={() => setExpandedTerm(expandedTerm === term.term ? null : term.term)}
                      >
                        <span className="mr-2 text-xs">🟡 高频疑似</span>
                        {term.term}
                      </button>
                      <span className="text-muted-foreground">{term.count} 次</span>
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => onLocate(term)}>
                          跳到那段
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!targetDictionaryId || adding}
                          onClick={() =>
                            onAddToDictionary({
                              term: term.term,
                              dictionaryId: targetDictionaryId,
                              segmentId: term.firstSegmentId,
                              source: "frequent_term",
                            })
                          }
                        >
                          加入词典
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => onIgnore(`frequent_term:${term.term}:${term.firstSegmentId}`, { term: term.term, segmentId: term.firstSegmentId, source: "frequent_term" })}
                        >
                          忽略
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpandedTerm(expandedTerm === term.term ? null : term.term)}
                        >
                          {expandedTerm === term.term ? "收起" : "展开"}
                        </Button>
                      </div>
                    </div>
                    {expandedTerm === term.term && (
                      <div className="space-y-2 border-t bg-background/80 p-3">
                        {term.occurrences.map((occurrence, index) => (
                          <div key={`${term.term}-${occurrence.segmentId}-${occurrence.termStart}-${index}`} className="rounded-md border p-3 text-sm">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">位置 {index + 1} · 第 {occurrence.segmentIdx + 1} 段</span>
                              <div className="flex gap-2">
                                <Button type="button" size="sm" variant="outline" onClick={() => onLocateOccurrence(term, occurrence)}>
                                  跳转音频
                                </Button>
                                <Button type="button" size="sm" onClick={() => onEditOccurrence(term, occurrence)}>
                                  行内修改
                                </Button>
                              </div>
                            </div>
                            <p className="mt-2 text-xs leading-5 text-muted-foreground">{renderTermContext(occurrence.context)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="p-3 text-sm text-muted-foreground">当前阈值下暂无高频词。</p>
            )}
          </div>
        </div>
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
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">修改高频词</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          当前要处理「{prompt.term.term}」。先改这一处，保存后可选择是否批量替换剩余位置。
        </p>
        <div className="mt-4 rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">
          {renderTermContext(prompt.occurrence.context)}
        </div>
        <label className="mt-4 block">
          <span className="text-sm font-medium">改成</span>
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
            {busy ? "保存中..." : "保存当前这一处"}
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
          <Button variant="ghost" size="sm" onClick={onClose}>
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
    includeSpeakerLabels: false,
    includeTimestamps: false,
  },
};

const exportContentOptions: Array<{ key: keyof TranscriptExportOptions; label: string }> = [
  { key: "includeSummary", label: "全文总结" },
  { key: "includeAiDraft", label: "AI 整理稿" },
  { key: "includeOriginalSegments", label: "原始分段" },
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
  if (segments.length === 0 || currentTimeMs < segments[0].startMs) {
    return -1;
  }

  let low = 0;
  let high = segments.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const segment = segments[mid];
    const next = segments[mid + 1];
    const end = next ? next.startMs : segment.endMs;
    if (currentTimeMs < segment.startMs) {
      high = mid - 1;
    } else if (currentTimeMs >= end) {
      low = mid + 1;
    } else {
      return mid;
    }
  }
  return Math.max(0, Math.min(low - 1, segments.length - 1));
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
          `## ${chapter.title}\n\n时间：${formatTimestamp(chapter.startMs)} - ${formatTimestamp(chapter.endMs)}\n\n${chapter.points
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
      ? `\n\n## 章节\n\n${revision.diff.chapters.map((chapter) => `- ${chapter.title}`).join("\n")}`
      : "";
    return `${title}\n\n${revision.diff.article}${chapters}\n`;
  }
  const rows = getRevisionDiffItems(revision).map((item, index) => {
    if (revision.mode === "doubts") {
      return `## 疑点 ${index + 1}\n\n原文：${item.originalText}\n\n建议：${item.revisedText}\n\n说明：${item.note ?? "无"}\n`;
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
