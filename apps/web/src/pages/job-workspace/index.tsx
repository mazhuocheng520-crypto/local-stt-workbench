import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  Dictionary,
  FrequentTerm,
  ReferenceMaterial,
  TranscriptRevision,
  TranscriptRevisionDiffItem,
  TranscriptRevisionMode,
  TranscriptSegment,
  TranscriptSummaryResult,
} from "@local-stt/shared";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  ChevronRight,
  Clipboard,
  Download,
  FileCheck2,
  FileText,
  ListChecks,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ExternalServiceDisclosure } from "@/components/external-service-disclosure";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { QueryErrorState } from "@/components/query-error-state";
import { RevisionEstimateDialog } from "@/components/revision-ui";
import { SimpleConfirmDialog } from "@/components/shared-dialogs";
import { JobStatusBadge } from "@/components/job-status-badge";
import { TextToolbarFrame, TextToolbarProvider } from "@/components/text-toolbar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  apiUrl,
  applyRevision,
  batchReplaceJobTerm,
  cancelRevision,
  confirmPendingTermsToDictionary,
  createFullRevision,
  createSegmentRevision,
  estimateJobRevision,
  exportJobFile,
  recordPendingAction,
  retryFailedRevisionBatches,
  setProjectDictionaries,
  setProjectReferences,
  syncJobToObsidian,
  updateSegment,
  type TranscriptExportFormat,
  type TranscriptExportOptions,
} from "@/lib/api";
import { triggerBrowserDownload } from "@/lib/download";
import { toErrorToast, toUserErrorMessage } from "@/lib/error-messages";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { appTitle, formatRelativeTime, formatTransportName, useDocumentTitle } from "../_shared";
import {
  buildWorkbenchPrecheckQueue,
  chunkPendingTermInputs,
  deriveWorkbenchStageProgress,
  emptyPendingTermConfirmResult,
  getWorkbenchExportAvailability,
  mergePendingTermConfirmResults,
  type PendingTermConfirmResult,
} from "../job-helpers";
import { ContinuousRevisionArticle } from "../job/article-view";
import { ChapterStrip } from "../job/chapter-strip";
import { SegmentRevisionModeDialog, ShortcutsDialog } from "../job/dialogs";
import { FrequentTermEditDialog, FrequentTermsPanel, type FrequentTermEditPrompt, type FrequentTermOccurrence } from "../job/frequent-terms";
import { JobHotwordSnapshotPanel } from "../job/hotword-snapshot-panel";
import { RevisionContextSelector, type RevisionContextSelection } from "../job/revision-context-selector";
import { ContinuousTranscriptView } from "../job/segment-views";
import { WorkbenchSummaryCard } from "../job/summary-card";
import { WaveformView } from "../job/waveform-view";
import {
  buildInlineEditContext,
  getDoubtSuggestedTerm,
  getDoubtTerm,
  findClosestSegmentByMs,
  formatRevisionModeName,
  fullRevisionModes,
  getRevisionDiffItems,
  isRevisionArticleDiff,
  type PendingIgnoreInput,
  type PendingTermInput,
  revisionToMarkdown,
  revisionToPlainText,
  segmentText,
} from "../job/shared";
import { useJobWorkspaceData } from "./use-job-workspace-data";

type WorkspaceStageId = "proofread" | "precheck" | "revision" | "summary" | "export";

const workspaceStages: Array<{
  id: WorkspaceStageId;
  label: string;
  description: string;
  icon: typeof FileCheck2;
}> = [
  { id: "proofread", label: "转写校对", description: "修正文稿、标记精华", icon: FileCheck2 },
  { id: "precheck", label: "词组核对", description: "处理热词和疑点", icon: ListChecks },
  { id: "revision", label: "AI 整理", description: "整理稿与版本", icon: Sparkles },
  { id: "summary", label: "成品总结", description: "概要、章节、术语", icon: BookOpenCheck },
  { id: "export", label: "导出同步", description: "格式、内容、Obsidian", icon: Download },
];

const exportFormats: Array<{ value: TranscriptExportFormat; label: string }> = [
  { value: "md", label: "Markdown" },
  { value: "txt", label: "TXT" },
  { value: "srt", label: "SRT" },
  { value: "vtt", label: "VTT" },
];

const exportOptionLabels: Array<{ key: keyof TranscriptExportOptions; label: string }> = [
  { key: "includeOriginalSegments", label: "原文分段" },
  { key: "includeAiDraft", label: "AI 整理稿" },
  { key: "includeSummary", label: "总结" },
  { key: "includeHighlights", label: "精华片段" },
  { key: "includeTimestamps", label: "时间戳" },
  { key: "includeSpeakerLabels", label: "说话人" },
];

const defaultExportOptions: TranscriptExportOptions = {
  includeSummary: true,
  includeAiDraft: true,
  includeOriginalSegments: true,
  includeHighlights: false,
  highlightsOnly: false,
  includeSpeakerLabels: false,
  includeTimestamps: true,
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

type StageFailure = {
  title: string;
  description: string;
  error: unknown;
  isRetrying?: boolean;
  onRetry: () => void;
};

export function JobWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const correctionStatsRef = useRef(new Map<string, CorrectionLearningStat>());
  const [activeStage, setActiveStage] = useState<WorkspaceStageId>("proofread");
  const [focusedSegmentId, setFocusedSegmentId] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [hotwordSnapshotOpen, setHotwordSnapshotOpen] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [frequentThreshold, setFrequentThreshold] = useState(8);
  const [frequentAiFilterEnabled, setFrequentAiFilterEnabled] = useState(false);
  const [activeFrequentTerm, setActiveFrequentTerm] = useState<FrequentTerm | null>(null);
  const [ignoredPendingKeys, setIgnoredPendingKeys] = useState<string[]>([]);
  const [frequentPanelHighlightSeq, setFrequentPanelHighlightSeq] = useState(0);
  const [frequentTermEditPrompt, setFrequentTermEditPrompt] = useState<FrequentTermEditPrompt | null>(null);
  const [targetDictionaryId, setTargetDictionaryId] = useState("");
  const [selectedRevisionMode, setSelectedRevisionMode] = useState<TranscriptRevisionMode>("polished");
  const [pendingRevisionMode, setPendingRevisionMode] = useState<TranscriptRevisionMode>("polished");
  const [estimateOpen, setEstimateOpen] = useState(false);
  const [segmentRevisionTarget, setSegmentRevisionTarget] = useState<string | null>(null);
  const [correctionPrompt, setCorrectionPrompt] = useState<CorrectionLearningPrompt | null>(null);
  const [applyRevisionConfirm, setApplyRevisionConfirm] = useState<{ revision: TranscriptRevision; changedCount: number } | null>(null);
  const [selectedLlmProfileId, setSelectedLlmProfileId] = useState("");
  const [selectedReferenceDictionaryIds, setSelectedReferenceDictionaryIds] = useState<string[]>([]);
  const [selectedReferenceMaterialIds, setSelectedReferenceMaterialIds] = useState<string[]>([]);
  const [selectedExportFormats, setSelectedExportFormats] = useState<TranscriptExportFormat[]>(["md"]);
  const [selectedExportOptions, setSelectedExportOptions] = useState<TranscriptExportOptions>(defaultExportOptions);

  const {
    jobQuery,
    segmentsQuery,
    revisionsQuery,
    pendingActionsQuery,
    frequentTermsQuery,
    projectTermsQuery,
    professionalDictionariesQuery,
    commonDictionariesQuery,
    projectDictionariesQuery,
    referenceMaterialsQuery,
    projectReferencesQuery,
    llmProfilesQuery,
    obsidianConfigQuery,
  } = useJobWorkspaceData({
    jobId: id,
    frequentThreshold,
    frequentAiFilterEnabled,
    frequentPanelOpen: true,
  });

  useDocumentTitle(jobQuery.data?.mediaName ? `${jobQuery.data.mediaName} · 阶段工作区 · ${appTitle}` : `阶段工作区 · ${appTitle}`);

  const segments = useMemo(() => segmentsQuery.data ?? [], [segmentsQuery.data]);
  const revisions = useMemo(() => revisionsQuery.data ?? [], [revisionsQuery.data]);
  const projectTermMarks = useMemo(() => projectTermsQuery.data?.items ?? [], [projectTermsQuery.data]);
  const dictionaries = useMemo(
    () => [
      ...(professionalDictionariesQuery.data ?? []),
      ...(commonDictionariesQuery.data ?? []),
      ...(projectDictionariesQuery.data ?? []),
    ],
    [commonDictionariesQuery.data, professionalDictionariesQuery.data, projectDictionariesQuery.data]
  );
  const availableReferenceDictionaries = useMemo(
    () => mergeById([...(professionalDictionariesQuery.data ?? []), ...(projectDictionariesQuery.data ?? [])]),
    [professionalDictionariesQuery.data, projectDictionariesQuery.data]
  );
  const availableCommonDictionaries = useMemo(() => commonDictionariesQuery.data ?? [], [commonDictionariesQuery.data]);
  const availableReferenceMaterials = useMemo(() => referenceMaterialsQuery.data ?? [], [referenceMaterialsQuery.data]);
  const effectiveTargetDictionaryId = targetDictionaryId || dictionaries[0]?.id || "";
  const llmProfiles = llmProfilesQuery.data ?? [];
  const summaryRevision = useMemo(
    () => revisions.find((revision) => revision.mode === "summary" && revision.status === "succeeded") ?? null,
    [revisions]
  );
  const summaryResult = (summaryRevision?.contentJson ?? summaryRevision?.resultJson ?? null) as TranscriptSummaryResult | null;
  const selectedRevision = useMemo(() => findLatestContentRevision(revisions, selectedRevisionMode), [revisions, selectedRevisionMode]);
  const selectedRevisionDiffItems = useMemo(
    () => (selectedRevision ? getRevisionDiffItems(selectedRevision) : []),
    [selectedRevision]
  );
  const selectedRevisionCanApply =
    Boolean(selectedRevision) &&
    Boolean(selectedRevision && canApplyRevisionMode(selectedRevision.mode)) &&
    selectedRevisionDiffItems.length > 0;
  const selectedRevisionChangedCount = useMemo(
    () => selectedRevisionDiffItems.filter((item) => item.originalText !== item.revisedText).length,
    [selectedRevisionDiffItems]
  );
  const doubtRevision = useMemo(() => revisions.find((revision) => revision.mode === "doubts") ?? null, [revisions]);
  const persistedPendingKeys = useMemo(
    () => (pendingActionsQuery.data?.items ?? []).map((item) => `${item.source}:${item.term}:${item.segmentId ?? ""}`),
    [pendingActionsQuery.data?.items]
  );
  const precheckQueue = useMemo(
    () =>
      buildWorkbenchPrecheckQueue({
        frequentTerms: frequentTermsQuery.data?.items ?? [],
        doubtItems: doubtRevision ? getRevisionDiffItems(doubtRevision) : [],
        persistedPendingKeys,
        ignoredPendingKeys,
      }),
    [doubtRevision, frequentTermsQuery.data?.items, ignoredPendingKeys, persistedPendingKeys]
  );
  const processedPendingKeys = precheckQueue.processedPendingKeys;
  const pendingDoubtCount = precheckQueue.visiblePrecheckDoubts.length;
  const pendingFrequentCount = precheckQueue.visiblePrecheckTerms.length;
  const precheckCompleted = doubtRevision?.status === "succeeded" || doubtRevision?.status === "partial_failure";
  const precheckReady = precheckCompleted && !frequentTermsQuery.isLoading;
  const precheckGateActive = !precheckReady || pendingDoubtCount + pendingFrequentCount > 0;
  const editedCount = segments.filter((segment) => segment.edited).length;
  const markedCount = segments.filter((segment) => segment.isMarked).length;
  const contentRevisionCount = revisions.filter((revision) => revision.mode !== "summary" && revision.mode !== "doubts").length;
  const revisionBusy = revisions.some((revision) => revision.status === "pending" || revision.status === "running");
  const hasSucceededRevision = revisions.some((revision) => revision.mode !== "doubts" && revision.status === "succeeded");
  const exportAvailability = getWorkbenchExportAvailability({
    formatCount: selectedExportFormats.length,
    segmentCount: segments.length,
    markedCount,
    hasSummary: Boolean(summaryResult),
    hasAiDraft: Boolean(selectedRevision),
    includeSummary: selectedExportOptions.includeSummary,
    includeAiDraft: selectedExportOptions.includeAiDraft,
    includeOriginalSegments: selectedExportOptions.includeOriginalSegments,
    includeHighlights: selectedExportOptions.includeHighlights,
    highlightsOnly: selectedExportOptions.highlightsOnly,
  });
  const stageProgress = deriveWorkbenchStageProgress({
    jobStatus: jobQuery.data?.status ?? "pending",
    precheckStatus: doubtRevision?.status ?? null,
    precheckBusy: doubtRevision?.status === "pending" || doubtRevision?.status === "running",
    pendingDoubtCount,
    pendingFrequentCount,
    hasSucceededRevision,
    hasSummary: Boolean(summaryResult),
    segmentCount: segments.length,
    revisionCount: contentRevisionCount,
    markedCount,
    exportAvailable: exportAvailability.canExport,
  });
  const stageProgressById = useMemo(() => new Map(stageProgress.stages.map((stage) => [stage.id, stage])), [stageProgress.stages]);
  const stageFailures: Record<WorkspaceStageId, StageFailure | null> = {
      proofread: segmentsQuery.isError
        ? {
            title: "转写分段加载失败",
            description: "原文校对阶段需要先拿到分段文本。可复制诊断后重试，或回项目页检查任务状态。",
            error: segmentsQuery.error,
            isRetrying: segmentsQuery.isFetching,
            onRetry: () => void segmentsQuery.refetch(),
          }
        : null,
      precheck: revisionsQuery.isError
        ? {
            title: "词组核对依赖加载失败",
            description: "无法读取疑点整理稿，请重试 revisions 查询。",
            error: revisionsQuery.error,
            isRetrying: revisionsQuery.isFetching,
            onRetry: () => void revisionsQuery.refetch(),
          }
        : frequentTermsQuery.isError
          ? {
              title: "高频词列表加载失败",
              description: "词组核对阶段无法读取高频词和候选词组。",
              error: frequentTermsQuery.error,
              isRetrying: frequentTermsQuery.isFetching,
              onRetry: () => void frequentTermsQuery.refetch(),
            }
          : pendingActionsQuery.isError
            ? {
                title: "待确认记录加载失败",
                description: "无法读取已确认/已忽略记录，可能导致核对队列重复显示。",
                error: pendingActionsQuery.error,
                isRetrying: pendingActionsQuery.isFetching,
                onRetry: () => void pendingActionsQuery.refetch(),
              }
            : null,
      revision: revisionsQuery.isError
        ? {
            title: "AI 整理稿加载失败",
            description: "无法读取整理版本历史，请重试后再开始或查看整理结果。",
            error: revisionsQuery.error,
            isRetrying: revisionsQuery.isFetching,
            onRetry: () => void revisionsQuery.refetch(),
          }
        : null,
      summary: revisionsQuery.isError
        ? {
            title: "成品总结加载失败",
            description: "总结、章节和行动建议来自整理结果，当前无法读取。",
            error: revisionsQuery.error,
            isRetrying: revisionsQuery.isFetching,
            onRetry: () => void revisionsQuery.refetch(),
          }
        : null,
      export: obsidianConfigQuery.isError
        ? {
            title: "导出同步配置加载失败",
            description: "导出仍会保留前端空结果拦截，但 Obsidian 配置状态无法确认。",
            error: obsidianConfigQuery.error,
            isRetrying: obsidianConfigQuery.isFetching,
            onRetry: () => void obsidianConfigQuery.refetch(),
          }
        : null,
  };
  const activeSegment = useMemo(
    () => segments.find((segment) => segment.id === focusedSegmentId) ?? findClosestSegmentByMs(segments, currentTimeMs),
    [currentTimeMs, focusedSegmentId, segments]
  );
  const chapters = summaryResult?.chapters ?? jobQuery.data?.chapters ?? [];
  const projectDictionaryIds = useMemo(() => (projectDictionariesQuery.data ?? []).map((item) => item.id), [projectDictionariesQuery.data]);
  const projectReferenceIds = useMemo(() => (projectReferencesQuery.data ?? []).map((item) => item.id), [projectReferencesQuery.data]);
  useEffect(() => {
    setIgnoredPendingKeys([]);
    correctionStatsRef.current = id ? readCorrectionStats(id) : new Map<string, CorrectionLearningStat>();
    setCorrectionPrompt(null);
  }, [id]);
  useEffect(() => {
    setSelectedReferenceDictionaryIds(projectDictionaryIds);
  }, [projectDictionaryIds]);
  useEffect(() => {
    setSelectedReferenceMaterialIds(projectReferenceIds);
  }, [projectReferenceIds]);
  const revisionContext = useMemo(
    (): RevisionContextSelection => ({ dictionaryIds: selectedReferenceDictionaryIds, referenceIds: selectedReferenceMaterialIds }),
    [selectedReferenceDictionaryIds, selectedReferenceMaterialIds]
  );

  const seekToMs = useCallback((ms: number) => {
    const nextSeconds = Math.max(0, ms / 1000);
    if (audioRef.current) {
      audioRef.current.currentTime = nextSeconds;
    }
    setCurrentTimeMs(Math.round(nextSeconds * 1000));
  }, []);

  const updateSegmentCache = useCallback(
    (updated: TranscriptSegment) => {
      queryClient.setQueryData<TranscriptSegment[]>(["job", id, "segments"], (current) =>
        current?.map((segment) => (segment.id === updated.id ? updated : segment)) ?? current
      );
    },
    [id, queryClient]
  );

  const updateSegmentCaches = useCallback(
    (updatedSegments: TranscriptSegment[]) => {
      const updatedById = new Map(updatedSegments.map((segment) => [segment.id, segment]));
      queryClient.setQueryData<TranscriptSegment[]>(["job", id, "segments"], (current) =>
        current?.map((segment) => updatedById.get(segment.id) ?? segment) ?? current
      );
    },
    [id, queryClient]
  );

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

  const precheckRevisionMutation = useMutation({
    mutationFn: () =>
      createFullRevision(id!, "doubts", undefined, null, {
        dictionaryIds: selectedReferenceDictionaryIds,
        referenceIds: selectedReferenceMaterialIds,
      }),
    onMutate: () => toast({ tone: "info", message: "正在生成前置词组核对，请稍等。" }),
    onSuccess: async () => {
      setActiveStage("precheck");
      setFrequentPanelHighlightSeq((current) => current + 1);
      toast({ tone: "info", message: "前置词组核对已开始，完成后请处理待确认项。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "前置词组核对失败")),
  });

  const retryFailedRevisionBatchesMutation = useMutation({
    mutationFn: retryFailedRevisionBatches,
    onSuccess: async () => {
      toast({ tone: "info", message: "已开始重试失败批次" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "重试失败批次失败")),
  });

  const estimateMutation = useMutation({
    mutationFn: (mode: TranscriptRevisionMode) => estimateJobRevision(id!, mode, selectedLlmProfileId || null, revisionContext),
    onMutate: (mode) => {
      setPendingRevisionMode(mode);
      toast({ tone: "info", message: "正在估算整理费用。" });
    },
    onSuccess: () => {
      setEstimateOpen(true);
      toast({ tone: "success", message: "费用估算完成，请确认是否开始。" });
    },
    onError: (error) => toast(toErrorToast(error, "AI 整理估算失败")),
  });

  const fullRevisionMutation = useMutation({
    mutationFn: (mode: TranscriptRevisionMode) => createFullRevision(id!, mode, undefined, selectedLlmProfileId || null, revisionContext),
    onMutate: () => toast({ tone: "info", message: "正在创建 AI 整理任务，完成后会自动刷新。" }),
    onSuccess: async () => {
      setEstimateOpen(false);
      setActiveStage("revision");
      toast({ tone: "info", message: "AI 整理中，完成后会自动显示对比。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 整理创建失败")),
  });

  const segmentRevisionMutation = useMutation({
    mutationFn: (input: { segmentId: string; mode: Exclude<TranscriptRevisionMode, "summary">; profileId?: string | null }) =>
      createSegmentRevision(input.segmentId, input.mode, input.profileId),
    onMutate: () => toast({ tone: "info", message: "正在整理这一段，通常 10 秒内完成。" }),
    onSuccess: async () => {
      setSegmentRevisionTarget(null);
      setActiveStage("revision");
      toast({ tone: "info", message: "单段整理已开始，完成后会自动出现在整理稿区域。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "单段整理失败")),
  });

  const applyRevisionMutation = useMutation({
    mutationFn: (revision: TranscriptRevision) => applyRevision(revision.id),
    onSuccess: async (result) => {
      setApplyRevisionConfirm(null);
      toast({ tone: "success", message: `已应用 ${result.applied} 条修订` });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "segments"] });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "应用修订失败")),
  });

  const cancelRevisionMutation = useMutation({
    mutationFn: cancelRevision,
    onSuccess: async () => {
      toast({ tone: "info", message: "已取消 AI 整理" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => toast(toErrorToast(error, "取消整理失败")),
  });

  const confirmPendingTermMutation = useMutation({
    mutationFn: async (input: PendingTermInput) => confirmPendingTerms([input]),
    onSuccess: async (result) => {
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
    onError: (error) => toast(toErrorToast(error, "确认入库失败")),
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

  const projectDictionarySelectionMutation = useMutation({
    mutationFn: (dictionaryIds: string[]) => {
      if (!jobQuery.data?.projectId) {
        throw new Error("找不到当前项目");
      }
      return setProjectDictionaries(jobQuery.data.projectId, dictionaryIds);
    },
    onSuccess: async (items) => {
      setSelectedReferenceDictionaryIds(items.map((item) => item.id));
      await queryClient.invalidateQueries({ queryKey: ["project", jobQuery.data?.projectId, "dictionaries"] });
    },
    onError: (error) => toast(toErrorToast(error, "保存参考词库失败")),
  });

  const projectReferenceSelectionMutation = useMutation({
    mutationFn: (referenceIds: string[]) => {
      if (!jobQuery.data?.projectId) {
        throw new Error("找不到当前项目");
      }
      return setProjectReferences(jobQuery.data.projectId, referenceIds);
    },
    onSuccess: async (items) => {
      setSelectedReferenceMaterialIds(items.map((item) => item.id));
      await queryClient.invalidateQueries({ queryKey: ["project", jobQuery.data?.projectId, "references"] });
    },
    onError: (error) => toast(toErrorToast(error, "保存参考资料失败")),
  });

  const correctionLearningMutation = useMutation({
    mutationFn: async (prompt: CorrectionLearningPrompt) => {
      if (!id) {
        throw new Error("找不到当前任务");
      }

      let dictionaryResult: PendingTermConfirmResult | null = null;
      let dictionaryError: unknown = null;
      if (effectiveTargetDictionaryId) {
        try {
          dictionaryResult = await confirmPendingTerms([
            {
              term: prompt.from,
              dictionaryTerm: prompt.to,
              replacement: { from: prompt.from, to: prompt.to },
              dictionaryId: effectiveTargetDictionaryId,
              segmentId: prompt.sampleSegmentId,
              source: "frequent_term",
            },
          ]);
        } catch (error) {
          dictionaryError = error;
        }
      }

      const replaceResult = await batchReplaceJobTerm(id, prompt.from, prompt.to);
      return { dictionaryError, dictionaryResult, replaceResult };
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
      const shouldUseFrequentTermReplacement = Boolean(activeFrequentTerm && beforeText?.includes(activeFrequentTerm.term));

      if (beforeText && afterText && !shouldUseFrequentTermReplacement && !correctionPrompt) {
        const correctionPair = inferManualCorrectionPair(beforeText, afterText);
        if (correctionPair) {
          const key = correctionPairKey(correctionPair);
          const currentStat = correctionStatsRef.current.get(key) ?? { count: 0, prompted: false };
          const nextStat = { ...currentStat, count: currentStat.count + 1 };

          if (nextStat.count >= 2 && !nextStat.prompted) {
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
    },
    [activeFrequentTerm, correctionPrompt, id, segments, updateSegmentCache]
  );

  const termReplaceMutation = useMutation({
    mutationFn: async (prompt: NonNullable<FrequentTermEditPrompt>) => {
      if (prompt.source === "frequent_term" && prompt.scope === "all") {
        return {
          kind: "all" as const,
          result: await batchReplaceJobTerm(id!, prompt.term.term, prompt.replacement),
          prompt,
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
      const nextText = `${current.slice(0, range.start)}${prompt.replacement}${current.slice(range.end)}`;
      return {
        kind: "current" as const,
        updated: await updateSegment(segment.id, nextText),
        prompt,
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

      updateSegmentCache(payload.updated);
      if (payload.prompt.source === "frequent_term") {
        setActiveFrequentTerm(payload.prompt.term);
      } else {
        const key = pendingItemKey({ source: "doubt", term: payload.prompt.term, segmentId: payload.prompt.segmentId });
        setIgnoredPendingKeys((current) => (current.includes(key) ? current : [...current, key]));
        await recordPendingAction(id!, {
          action: "ignore",
          source: "doubt",
          term: payload.prompt.term,
          segmentId: payload.prompt.segmentId,
        });
        await queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] });
      }
      toast({ tone: "success", message: payload.prompt.source === "doubt" ? "已改写当前分段" : "已替换当前热词" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
    },
    onError: (error) => toast(toErrorToast(error, "替换待确认项失败")),
  });

  const ignorePendingItem = useCallback(
    (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => {
      setIgnoredPendingKeys((current) => (current.includes(key) ? current : [...current, key]));
      if (!id) {
        return;
      }
      void recordPendingAction(id, { action: "ignore", ...input })
        .then(() => queryClient.invalidateQueries({ queryKey: ["job", id, "pending-actions"] }))
        .catch((error) => toast(toErrorToast(error, "忽略待确认项失败")));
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

  const locateFrequentTerm = useCallback(
    (term: FrequentTerm) => {
      setActiveStage("proofread");
      setActiveFrequentTerm(term);
      setFocusedSegmentId(term.firstSegmentId);
      const segment = segments.find((item) => item.id === term.firstSegmentId);
      seekToMs(segment?.startMs ?? 0);
    },
    [seekToMs, segments]
  );

  const locateFrequentOccurrence = useCallback(
    (term: FrequentTerm, occurrence: FrequentTermOccurrence) => {
      setActiveStage("proofread");
      setActiveFrequentTerm(term);
      setFocusedSegmentId(occurrence.segmentId);
      seekToMs(occurrence.startMs);
    },
    [seekToMs]
  );

  const jumpToPendingSegment = useCallback(
    (segmentId: string, startMs?: number, source: "frequent_term" | "doubt" = "doubt", term?: string) => {
      setActiveStage("proofread");
      setFocusedSegmentId(segmentId);
      if (typeof startMs === "number") {
        seekToMs(startMs);
      }
      if (id) {
        void recordPendingAction(id, { action: "jump", segmentId, term, source });
      }
    },
    [id, seekToMs]
  );

  const editDoubt = useCallback(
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
        replacement: getDoubtSuggestedTerm(item) || term,
      });
    },
    [segments, toast]
  );

  const exportMutation = useMutation({
    mutationFn: () => Promise.all(selectedExportFormats.map((format) => exportJobFile(id!, format, selectedExportOptions))),
    onMutate: () => toast({ tone: "info", message: `正在导出 ${selectedExportFormats.length} 个文件。` }),
    onSuccess: (files) => {
      for (const file of files) {
        triggerBrowserDownload(file.blob, file.filename);
      }
      toast({ tone: "success", message: "已开始下载导出文件" });
    },
    onError: (error) => toast(toErrorToast(error, "导出失败")),
  });
  const obsidianSyncMutation = useMutation({
    mutationFn: () => syncJobToObsidian(id!),
    onMutate: () => toast({ tone: "info", message: "正在同步到 Obsidian。" }),
    onSuccess: (result) => toast({ tone: "success", message: `已同步到 Obsidian：${result.path}` }),
    onError: (error) => toast(toErrorToast(error, "同步到 Obsidian 失败")),
  });

  const toggleExportFormat = (format: TranscriptExportFormat) => {
    setSelectedExportFormats((current) =>
      current.includes(format) ? current.filter((item) => item !== format) : [...current, format]
    );
  };

  const toggleExportOption = (key: keyof TranscriptExportOptions) => {
    setSelectedExportOptions((current) => ({ ...current, [key]: !current[key] }));
  };

  if (jobQuery.isLoading) {
    return (
      <div className="min-h-[calc(100dvh-3.5rem)] p-4">
        <LoadingSkeleton variant="detail" />
      </div>
    );
  }

  if (jobQuery.isError) {
    return (
      <div className="min-h-[calc(100dvh-3.5rem)] p-4">
        <QueryErrorState
          query={jobQuery}
          title="阶段工作区加载失败"
          description="请检查后端服务是否可用，或回到旧版工作台继续处理。"
        />
      </div>
    );
  }

  const job = jobQuery.data;
  if (!job) {
    return null;
  }

  const audioDuration = audioDurationSec || job.durationSec || 0;

  const jumpToSegment = (segmentId: string, startMs?: number) => {
    setFocusedSegmentId(segmentId);
    if (typeof startMs === "number") {
      seekToMs(startMs);
    }
  };

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (audio.paused) {
      await audio.play();
    } else {
      audio.pause();
    }
  };

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] bg-background pb-24 text-foreground">
      <header className="sticky top-14 z-30 border-b bg-card/95 px-3 py-2 shadow-sm backdrop-blur xl:top-0">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <Button asChild variant="outline" size="icon" aria-label="返回项目">
              <Link to={job.projectId ? `/app/projects/${job.projectId}` : "/app"}>
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <JobStatusBadge status={job.status} />
                <Badge variant="outline" className="font-normal">
                  阶段工作区 v2
                </Badge>
                <Badge variant="outline" className="font-normal">
                  {formatTransportName(job.transport)}
                </Badge>
              </div>
              <h1 className="mt-1 truncate text-base font-semibold">{job.projectName ?? "未命名项目"}</h1>
              <p className="truncate text-xs text-muted-foreground">{job.mediaName ?? job.mediaFileId}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryStageButton primaryAction={stageProgress.primaryAction} exportAvailability={exportAvailability} onSelectStage={setActiveStage} />
            <Button asChild variant="outline" size="sm">
              <Link to={`/app/jobs/${id}/legacy`}>回旧版</Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" aria-label="更多工作台操作">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setActiveStage("precheck")}>热词/疑点核对</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setActiveStage("revision")}>整理上下文</DropdownMenuItem>
                <DropdownMenuItem data-testid="more-hotword-snapshot" onClick={() => setHotwordSnapshotOpen((current) => !current)}>
                  {hotwordSnapshotOpen ? "隐藏热词快照" : "查看热词快照"}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>快捷键</DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to={`/app/jobs/${id}/highlights`}>精华片段</Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      {hotwordSnapshotOpen ? (
        <section className="border-b bg-muted/20 p-3">
          <JobHotwordSnapshotPanel job={job} />
        </section>
      ) : null}

      <div className="grid min-h-[calc(100dvh-11rem)] grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)_320px]">
        <aside className="border-b bg-muted/20 p-3 xl:border-b-0 xl:border-r">
          <div className="flex gap-2 overflow-x-auto xl:block xl:space-y-2">
            {workspaceStages.map((stage) => (
              <StageRailButton
                key={stage.id}
                stage={stage}
                active={stage.id === activeStage}
                count={stageProgressById.get(stage.id)?.count ?? 0}
                status={stageProgressById.get(stage.id)?.status ?? "pending"}
                onClick={() => setActiveStage(stage.id)}
              />
            ))}
          </div>
        </aside>

        <main className="min-w-0 overflow-hidden">
          <StageWorkspace
            stage={activeStage}
            stageFailure={stageFailures[activeStage]}
            segments={segments}
            projectTerms={projectTermMarks}
            frequentTerms={frequentTermsQuery.data?.items ?? []}
            frequentTermsLoading={frequentTermsQuery.isLoading}
            frequentTermsClassifiedBy={frequentTermsQuery.data?.classifiedBy ?? null}
            frequentThreshold={frequentThreshold}
            frequentAiFilterEnabled={frequentAiFilterEnabled}
            frequentPanelHighlightSeq={frequentPanelHighlightSeq}
            activeFrequentTerm={activeFrequentTerm?.term ?? null}
            doubtRevision={doubtRevision}
            precheckBusy={doubtRevision?.status === "pending" || doubtRevision?.status === "running" || precheckRevisionMutation.isPending}
            precheckFailureCount={doubtRevision?.partialFailureCount ?? 0}
            retryFailedBusy={retryFailedRevisionBatchesMutation.isPending}
            dictionaries={dictionaries}
            targetDictionaryId={effectiveTargetDictionaryId}
            ignoredPendingKeys={processedPendingKeys}
            addingPendingTerm={confirmPendingTermMutation.isPending}
            hasSucceededRevision={hasSucceededRevision}
            revisionModes={fullRevisionModes}
            selectedRevisionMode={selectedRevisionMode}
            llmProfiles={llmProfiles}
            selectedLlmProfileId={selectedLlmProfileId}
            referenceDictionaries={availableReferenceDictionaries}
            commonDictionaries={availableCommonDictionaries}
            referenceMaterials={availableReferenceMaterials}
            selectedReferenceDictionaryIds={selectedReferenceDictionaryIds}
            selectedReferenceMaterialIds={selectedReferenceMaterialIds}
            contextSaving={projectDictionarySelectionMutation.isPending || projectReferenceSelectionMutation.isPending}
            revisionBusy={revisionBusy || fullRevisionMutation.isPending || segmentRevisionMutation.isPending}
            revisionEstimateBusy={estimateMutation.isPending}
            revisionStartDisabled={
              job.status !== "succeeded" ||
              segments.length === 0 ||
              precheckGateActive ||
              estimateMutation.isPending ||
              fullRevisionMutation.isPending ||
              revisionBusy
            }
            revisionStartTitle={precheckGateActive ? "先完成词组核对，再开始 AI 整理。" : undefined}
            selectedRevisionCanApply={selectedRevisionCanApply}
            selectedRevisionChangedCount={selectedRevisionChangedCount}
            revisionApplyBusy={applyRevisionMutation.isPending}
            revisionCancelBusy={cancelRevisionMutation.isPending}
            revisionRetryBusy={retryFailedRevisionBatchesMutation.isPending}
            revisingSegmentId={segmentRevisionMutation.isPending ? segmentRevisionMutation.variables?.segmentId ?? null : null}
            selectedRevision={selectedRevision}
            summaryRevision={summaryRevision}
            summaryResult={summaryResult}
            chapters={chapters}
            currentTimeMs={currentTimeMs}
            exportAvailability={exportAvailability}
            selectedExportFormats={selectedExportFormats}
            selectedExportOptions={selectedExportOptions}
            exportBusy={exportMutation.isPending}
            obsidianConfigured={Boolean(obsidianConfigQuery.data?.vaultPath?.trim())}
            obsidianSyncBusy={obsidianSyncMutation.isPending}
            onToggleExportFormat={toggleExportFormat}
            onToggleExportOption={toggleExportOption}
            onExport={() => exportMutation.mutate()}
            onSyncObsidian={() => obsidianSyncMutation.mutate()}
            onFrequentThresholdChange={setFrequentThreshold}
            onFrequentAiFilterChange={setFrequentAiFilterEnabled}
            onRunPrecheck={() => precheckRevisionMutation.mutate()}
            onRetryFailedPrecheck={() => {
              if (doubtRevision) {
                retryFailedRevisionBatchesMutation.mutate(doubtRevision.id);
              }
            }}
            onLocateFrequentTerm={locateFrequentTerm}
            onLocateFrequentOccurrence={locateFrequentOccurrence}
            onEditFrequentOccurrence={(term, occurrence, scope) =>
              setFrequentTermEditPrompt({ source: "frequent_term", term, occurrence, scope, replacement: term.term })
            }
            onEditDoubt={editDoubt}
            onTargetDictionaryChange={setTargetDictionaryId}
            onAddPendingTerm={(input) => confirmPendingTermMutation.mutateAsync(input).then(() => undefined)}
            onAddPendingTerms={confirmPendingTermsInBatch}
            onIgnorePendingItem={ignorePendingItem}
            onIgnorePendingItems={ignorePendingItemsInBatch}
            onJumpToPendingSegment={jumpToPendingSegment}
            onRevisionModeChange={setSelectedRevisionMode}
            onLlmProfileChange={setSelectedLlmProfileId}
            onToggleReferenceDictionary={(dictionaryId) => {
              const next = selectedReferenceDictionaryIds.includes(dictionaryId)
                ? selectedReferenceDictionaryIds.filter((item) => item !== dictionaryId)
                : [...selectedReferenceDictionaryIds, dictionaryId];
              setSelectedReferenceDictionaryIds(next);
              projectDictionarySelectionMutation.mutate(next);
            }}
            onToggleReferenceMaterial={(referenceId) => {
              const next = selectedReferenceMaterialIds.includes(referenceId)
                ? selectedReferenceMaterialIds.filter((item) => item !== referenceId)
                : [...selectedReferenceMaterialIds, referenceId];
              setSelectedReferenceMaterialIds(next);
              projectReferenceSelectionMutation.mutate(next);
            }}
            onRefreshRevisionContext={() => {
              void professionalDictionariesQuery.refetch();
              void commonDictionariesQuery.refetch();
              void projectDictionariesQuery.refetch();
              void referenceMaterialsQuery.refetch();
              void projectReferencesQuery.refetch();
            }}
            onStartRevision={(mode) => {
              setSelectedRevisionMode(mode);
              estimateMutation.mutate(mode);
            }}
            onApplyRevision={(revision) =>
              setApplyRevisionConfirm({
                revision,
                changedCount: selectedRevisionChangedCount,
              })
            }
            onCancelRevision={(revision) => cancelRevisionMutation.mutate(revision.id)}
            onRetryRevision={(revision) => retryFailedRevisionBatchesMutation.mutate(revision.id)}
            onRegenerateRevision={(revision) => {
              setSelectedRevisionMode(revision.mode);
              estimateMutation.mutate(revision.mode);
            }}
            onExportRevisionDraft={(revision) => {
              triggerBrowserDownload(
                new Blob([revisionToMarkdown(revision)], { type: "text/markdown;charset=utf-8" }),
                `${sanitizeFilename(job.mediaName ?? "AI整理稿")}-${formatRevisionModeName(revision.mode)}.md`
              );
            }}
            onReviseSegment={(segmentId) => setSegmentRevisionTarget(segmentId)}
            onSavedSegment={handleSegmentSaved}
            onJumpToSegment={jumpToSegment}
          />
        </main>

        <aside className="border-t bg-muted/20 p-3 xl:border-l xl:border-t-0">
          <InspectorPanel
            activeStage={activeStage}
            activeSegment={activeSegment}
            selectedRevision={selectedRevision}
            pendingDoubtCount={pendingDoubtCount}
            pendingFrequentCount={pendingFrequentCount}
            editedCount={editedCount}
            segmentCount={segments.length}
            markedCount={markedCount}
            obsidianConfigured={Boolean(obsidianConfigQuery.data?.vaultPath?.trim())}
            updatedAt={job.updatedAt}
          />
        </aside>
      </div>

      <footer className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-3 py-2 shadow-lg backdrop-blur">
        <audio
          ref={audioRef}
          src={apiUrl(`/api/media/${job.mediaFileId}/file`)}
          preload="metadata"
          onLoadedMetadata={(event) => setAudioDurationSec(event.currentTarget.duration || 0)}
          onTimeUpdate={(event) => setCurrentTimeMs(Math.round(event.currentTarget.currentTime * 1000))}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
        />
        <div className="grid gap-2 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center">
          <div className="flex items-center gap-2">
            <Button type="button" size="icon" onClick={togglePlayback} aria-label={isPlaying ? "暂停音频" : "播放音频"}>
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <span className="text-xs text-muted-foreground">
              {formatSeconds(currentTimeMs / 1000)} / {formatSeconds(audioDuration)}
            </span>
          </div>
          <WaveformView mediaFileId={job.mediaFileId} currentTimeMs={currentTimeMs} durationSec={audioDuration} onSeek={seekToMs} />
          <div className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
            <Volume2 className="h-4 w-4" />
            <span>波形 / 定位已接入</span>
          </div>
        </div>
      </footer>
      {frequentTermEditPrompt ? (
        <FrequentTermEditDialog
          prompt={frequentTermEditPrompt}
          busy={termReplaceMutation.isPending}
          onChange={(replacement) => setFrequentTermEditPrompt({ ...frequentTermEditPrompt, replacement })}
          onCancel={() => setFrequentTermEditPrompt(null)}
          onSubmit={() => termReplaceMutation.mutate(frequentTermEditPrompt)}
        />
      ) : null}
      {estimateOpen && estimateMutation.data ? (
        <RevisionEstimateDialog
          estimate={estimateMutation.data}
          busy={fullRevisionMutation.isPending}
          onCancel={() => setEstimateOpen(false)}
          onConfirm={() => fullRevisionMutation.mutate(pendingRevisionMode)}
        />
      ) : null}
      {applyRevisionConfirm ? (
        <SimpleConfirmDialog
          title={`确认应用 ${applyRevisionConfirm.changedCount} 条修订?`}
          description="会把整理稿内容写入原文分段，覆盖这些分段的当前文本（包括手工修改），操作不可撤销。建议先导出备份当前内容。"
          busy={applyRevisionMutation.isPending}
          busyLabel="应用中..."
          confirmLabel="应用修订"
          onCancel={() => setApplyRevisionConfirm(null)}
          onConfirm={() => applyRevisionMutation.mutate(applyRevisionConfirm.revision)}
        />
      ) : null}
      {correctionPrompt ? (
        <div className="fixed inset-x-3 bottom-28 z-50 mx-auto max-w-3xl rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-lg">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p>
              检测到你把“{correctionPrompt.from}”改成“{correctionPrompt.to}”已 2 次，剩余 {correctionPrompt.remainingCount} 处相同文本，是否全部替换？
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
              <Button type="button" size="sm" variant="outline" disabled={correctionLearningMutation.isPending} onClick={() => setCorrectionPrompt(null)}>
                忽略
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {segmentRevisionTarget ? (
        <SegmentRevisionModeDialog
          busy={segmentRevisionMutation.isPending}
          onClose={() => setSegmentRevisionTarget(null)}
          onSelect={(mode) => segmentRevisionMutation.mutate({ segmentId: segmentRevisionTarget, mode, profileId: selectedLlmProfileId || null })}
        />
      ) : null}
      {shortcutsOpen ? <ShortcutsDialog onClose={() => setShortcutsOpen(false)} /> : null}
    </div>
  );
}

function StageRailButton({
  stage,
  active,
  count,
  status,
  onClick,
}: {
  stage: (typeof workspaceStages)[number];
  active: boolean;
  count: number;
  status: "done" | "current" | "pending";
  onClick: () => void;
}) {
  const Icon = stage.icon;
  return (
    <button
      type="button"
      data-testid={`workbench-stage-${stage.id}`}
      className={cn(
        "flex min-w-56 items-center gap-3 rounded-md border px-3 py-3 text-left transition-colors xl:w-full",
        active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
      )}
      onClick={onClick}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{stage.label}</span>
        <span className={cn("block truncate text-xs", active ? "text-primary-foreground/80" : "text-muted-foreground")}>
          {stage.description}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <Badge variant={active ? "secondary" : "outline"}>{count}</Badge>
        {status === "done" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <ChevronRight className="h-4 w-4 opacity-70" />}
      </span>
    </button>
  );
}

function StageWorkspace({
  stage,
  stageFailure,
  segments,
  projectTerms,
  frequentTerms,
  frequentTermsLoading,
  frequentTermsClassifiedBy,
  frequentThreshold,
  frequentAiFilterEnabled,
  frequentPanelHighlightSeq,
  activeFrequentTerm,
  doubtRevision,
  precheckBusy,
  precheckFailureCount,
  retryFailedBusy,
  dictionaries,
  targetDictionaryId,
  ignoredPendingKeys,
  addingPendingTerm,
  hasSucceededRevision,
  revisionModes,
  selectedRevisionMode,
  llmProfiles,
  selectedLlmProfileId,
  referenceDictionaries,
  commonDictionaries,
  referenceMaterials,
  selectedReferenceDictionaryIds,
  selectedReferenceMaterialIds,
  contextSaving,
  revisionBusy,
  revisionEstimateBusy,
  revisionStartDisabled,
  revisionStartTitle,
  selectedRevisionCanApply,
  selectedRevisionChangedCount,
  revisionApplyBusy,
  revisionCancelBusy,
  revisionRetryBusy,
  revisingSegmentId,
  selectedRevision,
  summaryRevision,
  summaryResult,
  chapters,
  currentTimeMs,
  exportAvailability,
  selectedExportFormats,
  selectedExportOptions,
  exportBusy,
  obsidianConfigured,
  obsidianSyncBusy,
  onToggleExportFormat,
  onToggleExportOption,
  onExport,
  onSyncObsidian,
  onFrequentThresholdChange,
  onFrequentAiFilterChange,
  onRunPrecheck,
  onRetryFailedPrecheck,
  onLocateFrequentTerm,
  onLocateFrequentOccurrence,
  onEditFrequentOccurrence,
  onEditDoubt,
  onTargetDictionaryChange,
  onAddPendingTerm,
  onAddPendingTerms,
  onIgnorePendingItem,
  onIgnorePendingItems,
  onJumpToPendingSegment,
  onRevisionModeChange,
  onLlmProfileChange,
  onToggleReferenceDictionary,
  onToggleReferenceMaterial,
  onRefreshRevisionContext,
  onStartRevision,
  onApplyRevision,
  onCancelRevision,
  onRetryRevision,
  onRegenerateRevision,
  onExportRevisionDraft,
  onReviseSegment,
  onSavedSegment,
  onJumpToSegment,
}: {
  stage: WorkspaceStageId;
  stageFailure: StageFailure | null;
  segments: TranscriptSegment[];
  projectTerms: NonNullable<ReturnType<typeof useJobWorkspaceData>["projectTermsQuery"]["data"]>["items"];
  frequentTerms: FrequentTerm[];
  frequentTermsLoading: boolean;
  frequentTermsClassifiedBy: "ai" | "fallback" | null;
  frequentThreshold: number;
  frequentAiFilterEnabled: boolean;
  frequentPanelHighlightSeq: number;
  activeFrequentTerm: string | null;
  doubtRevision: TranscriptRevision | null;
  precheckBusy: boolean;
  precheckFailureCount: number;
  retryFailedBusy: boolean;
  dictionaries: Dictionary[];
  targetDictionaryId: string;
  ignoredPendingKeys: string[];
  addingPendingTerm: boolean;
  hasSucceededRevision: boolean;
  revisionModes: typeof fullRevisionModes;
  selectedRevisionMode: TranscriptRevisionMode;
  llmProfiles: NonNullable<ReturnType<typeof useJobWorkspaceData>["llmProfilesQuery"]["data"]>;
  selectedLlmProfileId: string;
  referenceDictionaries: Dictionary[];
  commonDictionaries: Dictionary[];
  referenceMaterials: ReferenceMaterial[];
  selectedReferenceDictionaryIds: string[];
  selectedReferenceMaterialIds: string[];
  contextSaving: boolean;
  revisionBusy: boolean;
  revisionEstimateBusy: boolean;
  revisionStartDisabled: boolean;
  revisionStartTitle?: string;
  selectedRevisionCanApply: boolean;
  selectedRevisionChangedCount: number;
  revisionApplyBusy: boolean;
  revisionCancelBusy: boolean;
  revisionRetryBusy: boolean;
  revisingSegmentId: string | null;
  selectedRevision: TranscriptRevision | null;
  summaryRevision: TranscriptRevision | null;
  summaryResult: TranscriptSummaryResult | null;
  chapters: NonNullable<TranscriptSummaryResult["chapters"]>;
  currentTimeMs: number;
  exportAvailability: { canExport: boolean; reason: string | null };
  selectedExportFormats: TranscriptExportFormat[];
  selectedExportOptions: TranscriptExportOptions;
  exportBusy: boolean;
  obsidianConfigured: boolean;
  obsidianSyncBusy: boolean;
  onToggleExportFormat: (format: TranscriptExportFormat) => void;
  onToggleExportOption: (key: keyof TranscriptExportOptions) => void;
  onExport: () => void;
  onSyncObsidian: () => void;
  onFrequentThresholdChange: (value: number) => void;
  onFrequentAiFilterChange: (value: boolean) => void;
  onRunPrecheck: () => void;
  onRetryFailedPrecheck: () => void;
  onLocateFrequentTerm: (term: FrequentTerm) => void;
  onLocateFrequentOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence) => void;
  onEditFrequentOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence, scope: "current" | "all") => void;
  onEditDoubt: (item: TranscriptRevisionDiffItem) => void;
  onTargetDictionaryChange: (value: string) => void;
  onAddPendingTerm: (input: PendingTermInput) => Promise<void>;
  onAddPendingTerms: (items: PendingTermInput[]) => Promise<void>;
  onIgnorePendingItem: (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => void;
  onIgnorePendingItems: (items: PendingIgnoreInput[]) => Promise<void>;
  onJumpToPendingSegment: (segmentId: string, startMs?: number, source?: "frequent_term" | "doubt", term?: string) => void;
  onRevisionModeChange: (mode: TranscriptRevisionMode) => void;
  onLlmProfileChange: (profileId: string) => void;
  onToggleReferenceDictionary: (dictionaryId: string) => void;
  onToggleReferenceMaterial: (referenceId: string) => void;
  onRefreshRevisionContext: () => void;
  onStartRevision: (mode: TranscriptRevisionMode) => void;
  onApplyRevision: (revision: TranscriptRevision) => void;
  onCancelRevision: (revision: TranscriptRevision) => void;
  onRetryRevision: (revision: TranscriptRevision) => void;
  onRegenerateRevision: (revision: TranscriptRevision) => void;
  onExportRevisionDraft: (revision: TranscriptRevision) => void;
  onReviseSegment: (segmentId: string) => void;
  onSavedSegment: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
  onJumpToSegment: (segmentId: string, startMs?: number) => void;
}) {
  if (stageFailure) {
    return <StageFailureState stage={stage} failure={stageFailure} />;
  }

  if (stage === "proofread") {
    return (
      <TextToolbarProvider>
        <TextToolbarFrame>
          <ContinuousTranscriptView
            segments={segments}
            activeSegmentId={null}
            activeTerm={null}
            projectTerms={projectTerms}
            onJump={(ms) => {
              const segment = findClosestSegmentByMs(segments, ms);
              if (segment) {
                onJumpToSegment(segment.id, ms);
              }
            }}
            onSaved={onSavedSegment}
            onRevise={onReviseSegment}
            revisingSegmentId={revisingSegmentId}
          />
        </TextToolbarFrame>
      </TextToolbarProvider>
    );
  }

  if (stage === "precheck") {
    return (
      <div className="p-4">
        <FrequentTermsPanel
          open
          onToggle={() => undefined}
          threshold={frequentThreshold}
          onThresholdChange={onFrequentThresholdChange}
          terms={frequentTerms}
          loading={frequentTermsLoading}
          highlightSeq={frequentPanelHighlightSeq}
          classifiedBy={frequentTermsClassifiedBy}
          aiFilterEnabled={frequentAiFilterEnabled}
          onAiFilterChange={onFrequentAiFilterChange}
          precheckStatus={doubtRevision?.status ?? null}
          precheckFailureCount={precheckFailureCount}
          precheckBusy={precheckBusy}
          onRunPrecheck={onRunPrecheck}
          retryFailedBusy={retryFailedBusy}
          onRetryFailedPrecheck={onRetryFailedPrecheck}
          onContinueWithoutPrecheck={() => undefined}
          activeTerm={activeFrequentTerm}
          onLocate={onLocateFrequentTerm}
          onLocateOccurrence={onLocateFrequentOccurrence}
          onEditOccurrence={onEditFrequentOccurrence}
          onEditDoubt={onEditDoubt}
          doubtRevision={doubtRevision}
          postCheckRevision={null}
          postCheckActionBusy={false}
          onPostCheckAction={async () => undefined}
          dictionaries={dictionaries}
          targetDictionaryId={targetDictionaryId}
          onTargetDictionaryChange={onTargetDictionaryChange}
          ignoredKeys={ignoredPendingKeys}
          adding={addingPendingTerm}
          hasSucceededRevision={hasSucceededRevision}
          onAddToDictionary={onAddPendingTerm}
          onAddManyToDictionary={onAddPendingTerms}
          onIgnore={onIgnorePendingItem}
          onIgnoreMany={onIgnorePendingItems}
          onJumpToSegment={onJumpToPendingSegment}
          onGoToRevision={() => undefined}
        />
      </div>
    );
  }

  if (stage === "revision") {
    return (
      <TextToolbarProvider>
        <TextToolbarFrame>
          <div className="border-b bg-card px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">模式</span>
              <div className="flex overflow-hidden rounded-md border bg-background">
                {revisionModes.map((mode) => (
                  <button
                    key={mode.mode}
                    type="button"
                    title={mode.description}
                    className={cn(
                      "border-r px-3 py-1.5 text-sm transition-colors last:border-r-0",
                      selectedRevisionMode === mode.mode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
                    )}
                    onClick={() => onRevisionModeChange(mode.mode)}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <label className="flex min-w-[180px] items-center gap-2 text-xs text-muted-foreground">
                <span>模型</span>
                <select
                  className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/40"
                  value={selectedLlmProfileId}
                  disabled={llmProfiles.length === 0}
                  onChange={(event) => onLlmProfileChange(event.target.value)}
                >
                  <option value="">默认服务</option>
                  {llmProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.isDefault ? "默认：" : ""}
                      {profile.name} · {profile.model}
                    </option>
                  ))}
                </select>
              </label>
              <RevisionContextSelector
                dictionaries={referenceDictionaries}
                commonDictionaries={commonDictionaries}
                references={referenceMaterials}
                selectedDictionaryIds={selectedReferenceDictionaryIds}
                selectedReferenceIds={selectedReferenceMaterialIds}
                saving={contextSaving}
                onToggleDictionary={onToggleReferenceDictionary}
                onToggleReference={onToggleReferenceMaterial}
                onRefresh={onRefreshRevisionContext}
              />
              <Button
                type="button"
                size="sm"
                data-testid="revision-start"
                disabled={revisionStartDisabled}
                title={revisionStartTitle}
                onClick={() => onStartRevision(selectedRevisionMode)}
              >
                <Sparkles className="h-4 w-4" />
                {revisionEstimateBusy ? "估算中..." : revisionBusy ? "整理中..." : "开始整理"}
              </Button>
              {selectedRevision && selectedRevisionCanApply ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="revision-apply"
                  disabled={revisionApplyBusy || selectedRevisionChangedCount === 0}
                  onClick={() => onApplyRevision(selectedRevision)}
                >
                  {revisionApplyBusy ? "应用中..." : "应用修订"}
                </Button>
              ) : null}
              {selectedRevision?.status === "succeeded" ? (
                <Button type="button" size="sm" variant="outline" data-testid="revision-export-current" onClick={() => onExportRevisionDraft(selectedRevision)}>
                  <Download className="h-4 w-4" />
                  导出此整理稿
                </Button>
              ) : null}
              <ExternalServiceDisclosure kind="ai-revision" compact className="basis-full" />
            </div>
          </div>
          <div className="grid min-h-[calc(100dvh-230px)] gap-0 xl:grid-cols-[minmax(320px,42fr)_minmax(0,58fr)]">
            <div className="border-r">
              <ContinuousTranscriptView
                segments={segments}
                activeSegmentId={null}
                activeTerm={null}
                projectTerms={projectTerms}
                onJump={(ms) => {
                  const segment = findClosestSegmentByMs(segments, ms);
                  if (segment) {
                    onJumpToSegment(segment.id, ms);
                  }
                }}
                onSaved={onSavedSegment}
                onRevise={onReviseSegment}
                revisingSegmentId={revisingSegmentId}
              />
            </div>
            <div className="min-h-[520px] overflow-auto">
              {selectedRevision ? (
                <ContinuousRevisionArticle
                  revision={selectedRevision}
                  segments={segments}
                  loading={false}
                  cancelBusy={revisionCancelBusy}
                  onCancel={() => onCancelRevision(selectedRevision)}
                  regenerateBusy={revisionEstimateBusy}
                  onRegenerate={() => onRegenerateRevision(selectedRevision)}
                  retryFailedBusy={revisionRetryBusy}
                  onRetryFailed={() => onRetryRevision(selectedRevision)}
                  onJumpToSegment={(segmentId, startMs) => onJumpToSegment(segmentId, startMs)}
                  onHallucinationAction={() => undefined}
                />
              ) : (
                <EmptyStage title="还没有 AI 整理稿" description="完成词组核对后，可在上方选择模式并估算费用。" />
              )}
            </div>
          </div>
        </TextToolbarFrame>
      </TextToolbarProvider>
    );
  }

  if (stage === "summary") {
    return (
      <div className="space-y-4 p-4">
        <ChapterStrip
          chapters={chapters}
          currentTimeMs={currentTimeMs}
          segments={segments}
          onJumpToSegment={(segmentId, startMs) => onJumpToSegment(segmentId, startMs)}
        />
        <WorkbenchSummaryCard
          revision={summaryRevision}
          result={summaryResult}
          segments={segments}
          regenerateDisabled
          regenerateTitle="下一轮迁入总结生成动作"
          onJumpToSegment={(segmentId, startMs) => onJumpToSegment(segmentId, startMs)}
          polishedRevisionReady={Boolean(selectedRevision)}
          polishedRevisionHasArticle={Boolean(selectedRevision && isRevisionArticleDiff(selectedRevision.diff))}
          onJumpToRevisionChapter={(chapter) => {
            const segment = findClosestSegmentByMs(segments, chapter.startMs);
            if (segment) {
              onJumpToSegment(segment.id, chapter.startMs);
            }
          }}
          targetDictionaryId=""
          addedTermSet={new Set()}
          addingTermKey={null}
          addingTermBusy={false}
          onAddSummaryTerm={() => undefined}
          onRegenerate={() => undefined}
        />
      </div>
    );
  }

  return (
    <StagePanel title="导出与同步" description="选择格式和内容后导出；没有可导出内容时会在前端拦截。">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-4">
          <section className="rounded-md border bg-background p-3">
            <h3 className="text-sm font-medium">格式</h3>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              {exportFormats.map((format) => (
                <label key={format.value} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selectedExportFormats.includes(format.value)}
                    onChange={() => onToggleExportFormat(format.value)}
                  />
                  {format.label}
                </label>
              ))}
            </div>
          </section>

          <section className="rounded-md border bg-background p-3">
            <h3 className="text-sm font-medium">内容</h3>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {exportOptionLabels.map((option) => (
                <label key={option.key} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedExportOptions[option.key])}
                    onChange={() => onToggleExportOption(option.key)}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </section>
        </div>

        <div className="space-y-3">
          <MetricTile label="导出状态" value={exportAvailability.canExport ? "可导出" : "不可导出"} />
          <MetricTile label="Obsidian" value={obsidianConfigured ? "已配置" : "待配置"} />
          {!exportAvailability.canExport ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{exportAvailability.reason}</p>
          ) : (
            <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">当前内容满足导出条件。</p>
          )}
          <Button type="button" className="w-full" data-testid="workbench-export" disabled={!exportAvailability.canExport || exportBusy} onClick={onExport}>
            <Download className="h-4 w-4" />
            {exportBusy ? "正在导出..." : "导出成品"}
          </Button>
          {obsidianConfigured ? (
            <Button type="button" className="w-full" variant="outline" disabled={obsidianSyncBusy} onClick={onSyncObsidian}>
              {obsidianSyncBusy ? "正在同步..." : "同步到 Obsidian"}
            </Button>
          ) : (
            <Button asChild className="w-full" variant="outline">
              <Link to="/app/obsidian">配置 Obsidian 后同步</Link>
            </Button>
          )}
        </div>
      </div>
    </StagePanel>
  );
}

function InspectorPanel({
  activeStage,
  activeSegment,
  selectedRevision,
  pendingDoubtCount,
  pendingFrequentCount,
  editedCount,
  segmentCount,
  markedCount,
  obsidianConfigured,
  updatedAt,
}: {
  activeStage: WorkspaceStageId;
  activeSegment: TranscriptSegment | null;
  selectedRevision: TranscriptRevision | null;
  pendingDoubtCount: number;
  pendingFrequentCount: number;
  editedCount: number;
  segmentCount: number;
  markedCount: number;
  obsidianConfigured: boolean;
  updatedAt: string;
}) {
  return (
    <div className="space-y-4">
      <section className="rounded-md border bg-background p-3">
        <p className="text-xs font-medium uppercase tracking-normal text-muted-foreground">上下文检查器</p>
        <h2 className="mt-1 text-base font-semibold">{formatStageName(activeStage)}</h2>
        <p className="mt-1 text-sm text-muted-foreground">最近更新 {formatRelativeTime(updatedAt)}</p>
      </section>
      <section className="rounded-md border bg-background p-3">
        <h3 className="text-sm font-medium">当前片段</h3>
        {activeSegment ? (
          <div className="mt-2 space-y-2 text-sm">
            <Badge variant="outline">第 {activeSegment.idx + 1} 段</Badge>
            <p className="line-clamp-6 leading-6 text-muted-foreground">{segmentText(activeSegment)}</p>
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">播放或点击正文后显示片段上下文。</p>
        )}
      </section>
      <section className="grid grid-cols-2 gap-2">
        <MetricTile label="已编辑" value={`${editedCount}/${segmentCount}`} />
        <MetricTile label="精华" value={String(markedCount)} />
        <MetricTile label="疑点" value={String(pendingDoubtCount)} />
        <MetricTile label="热词" value={String(pendingFrequentCount)} />
      </section>
      <section className="rounded-md border bg-background p-3">
        <h3 className="text-sm font-medium">整理稿</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          {selectedRevision ? `${formatRevisionModeName(selectedRevision.mode)} · ${selectedRevision.status}` : "暂无整理稿"}
        </p>
        {selectedRevision ? <p className="mt-2 line-clamp-5 text-xs leading-5 text-muted-foreground">{revisionToPlainText(selectedRevision)}</p> : null}
      </section>
      <section className="rounded-md border bg-background p-3">
        <h3 className="text-sm font-medium">Obsidian</h3>
        <p className="mt-2 text-sm text-muted-foreground">{obsidianConfigured ? "已配置同步目录" : "尚未配置，同步入口保留在导出阶段。"}</p>
      </section>
    </div>
  );
}

function PrimaryStageButton({
  primaryAction,
  exportAvailability,
  onSelectStage,
}: {
  primaryAction: ReturnType<typeof deriveWorkbenchStageProgress>["primaryAction"];
  exportAvailability: { canExport: boolean; reason: string | null };
  onSelectStage: (stage: WorkspaceStageId) => void;
}) {
  if (primaryAction === "export") {
    return (
      <Button type="button" size="sm" disabled={!exportAvailability.canExport} title={exportAvailability.reason ?? undefined} onClick={() => onSelectStage("export")}>
        <Download className="h-4 w-4" />
        去导出同步
      </Button>
    );
  }
  if (primaryAction === "start_revision") {
    return (
      <Button type="button" size="sm" onClick={() => onSelectStage("revision")}>
        <Sparkles className="h-4 w-4" />
        去 AI 整理
      </Button>
    );
  }
  if (primaryAction === "run_precheck" || primaryAction === "open_pending") {
    return (
      <Button type="button" size="sm" onClick={() => onSelectStage("precheck")}>
        <ListChecks className="h-4 w-4" />
        去词组核对
      </Button>
    );
  }
  return (
    <Button type="button" size="sm" variant="outline" disabled>
      <RotateCcw className="h-4 w-4" />
      动作迁入中
    </Button>
  );
}

function StageFailureState({ stage, failure }: { stage: WorkspaceStageId; failure: StageFailure }) {
  const message = toUserErrorMessage(failure.error, failure.description);
  const diagnostic = JSON.stringify(
    {
      stage,
      title: failure.title,
      message,
      description: failure.description,
      error: failure.error instanceof Error ? { name: failure.error.name, message: failure.error.message, stack: failure.error.stack } : failure.error,
      capturedAt: new Date().toISOString(),
    },
    null,
    2
  );

  return (
    <StagePanel title={failure.title} description={failure.description}>
      <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <p className="break-words leading-6 text-muted-foreground">{message}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={failure.isRetrying} onClick={failure.onRetry}>
            {failure.isRetrying ? "重试中..." : "重试"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void navigator.clipboard?.writeText(diagnostic)}
          >
            <Clipboard className="h-4 w-4" />
            复制诊断
          </Button>
        </div>
      </div>
    </StagePanel>
  );
}

function StagePanel({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 p-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

function EmptyStage({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-h-[420px] items-center justify-center p-6">
      <div className="max-w-md text-center">
        <FileText className="mx-auto h-8 w-8 text-muted-foreground" />
        <h2 className="mt-3 text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-background px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-semibold">{value}</p>
    </div>
  );
}

function findLatestContentRevision(revisions: TranscriptRevision[], preferredMode: TranscriptRevisionMode) {
  const sorted = [...revisions]
    .filter((revision) => revision.mode !== "summary" && revision.mode !== "doubts" && revision.status === "succeeded")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return sorted.find((revision) => revision.mode === preferredMode) ?? sorted[0] ?? null;
}

function canApplyRevisionMode(mode: TranscriptRevisionMode) {
  return mode === "verbatim" || mode === "polished" || (mode as string) === "fluent";
}

function pendingItemKey(item: { source: "frequent_term" | "doubt"; term?: string; segmentId?: string }) {
  return `${item.source}:${item.term ?? ""}:${item.segmentId ?? ""}`;
}

function formatPendingTermConfirmMessage(result: PendingTermConfirmResult) {
  const parts = [`已确认 ${result.items.length} 个`];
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

function mergeById<T extends { id: string }>(items: T[]) {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}

function sanitizeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "AI整理稿";
}

function formatStageName(stage: WorkspaceStageId) {
  return workspaceStages.find((item) => item.id === stage)?.label ?? "阶段";
}

function formatSeconds(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return "0:00";
  }
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}
