import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TranscriptRevision, TranscriptSegment, TranscriptSummaryResult } from "@local-stt/shared";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  ChevronRight,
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
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { QueryErrorState } from "@/components/query-error-state";
import { JobStatusBadge } from "@/components/job-status-badge";
import { TextToolbarFrame, TextToolbarProvider } from "@/components/text-toolbar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiUrl, exportJobFile, syncJobToObsidian, type TranscriptExportFormat, type TranscriptExportOptions } from "@/lib/api";
import { triggerBrowserDownload } from "@/lib/download";
import { toErrorToast } from "@/lib/error-messages";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { appTitle, formatRelativeTime, formatTransportName, useDocumentTitle } from "../_shared";
import { buildWorkbenchPrecheckQueue, deriveWorkbenchStageProgress, getWorkbenchExportAvailability } from "../job-helpers";
import { ContinuousRevisionArticle } from "../job/article-view";
import { ChapterStrip } from "../job/chapter-strip";
import { ContinuousTranscriptView } from "../job/segment-views";
import { WorkbenchSummaryCard } from "../job/summary-card";
import { WaveformView } from "../job/waveform-view";
import {
  findClosestSegmentByMs,
  formatRevisionModeName,
  getRevisionDiffItems,
  isRevisionArticleDiff,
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

export function JobWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeStage, setActiveStage] = useState<WorkspaceStageId>("proofread");
  const [focusedSegmentId, setFocusedSegmentId] = useState<string | null>(null);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [frequentThreshold] = useState(8);
  const [selectedExportFormats, setSelectedExportFormats] = useState<TranscriptExportFormat[]>(["md"]);
  const [selectedExportOptions, setSelectedExportOptions] = useState<TranscriptExportOptions>(defaultExportOptions);

  const {
    jobQuery,
    segmentsQuery,
    revisionsQuery,
    pendingActionsQuery,
    frequentTermsQuery,
    projectTermsQuery,
    obsidianConfigQuery,
  } = useJobWorkspaceData({
    jobId: id,
    frequentThreshold,
    frequentAiFilterEnabled: false,
    frequentPanelOpen: true,
  });

  useDocumentTitle(jobQuery.data?.mediaName ? `${jobQuery.data.mediaName} · 阶段工作区 · ${appTitle}` : `阶段工作区 · ${appTitle}`);

  const segments = useMemo(() => segmentsQuery.data ?? [], [segmentsQuery.data]);
  const revisions = useMemo(() => revisionsQuery.data ?? [], [revisionsQuery.data]);
  const projectTermMarks = useMemo(() => projectTermsQuery.data?.items ?? [], [projectTermsQuery.data]);
  const summaryRevision = useMemo(
    () => revisions.find((revision) => revision.mode === "summary" && revision.status === "succeeded") ?? null,
    [revisions]
  );
  const summaryResult = (summaryRevision?.contentJson ?? summaryRevision?.resultJson ?? null) as TranscriptSummaryResult | null;
  const selectedRevision = useMemo(() => findLatestContentRevision(revisions), [revisions]);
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
        ignoredPendingKeys: [],
      }),
    [doubtRevision, frequentTermsQuery.data?.items, persistedPendingKeys]
  );
  const pendingDoubtCount = precheckQueue.visiblePrecheckDoubts.length;
  const pendingFrequentCount = precheckQueue.visiblePrecheckTerms.length;
  const editedCount = segments.filter((segment) => segment.edited).length;
  const markedCount = segments.filter((segment) => segment.isMarked).length;
  const contentRevisionCount = revisions.filter((revision) => revision.mode !== "summary" && revision.mode !== "doubts").length;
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
  const activeSegment = useMemo(
    () => segments.find((segment) => segment.id === focusedSegmentId) ?? findClosestSegmentByMs(segments, currentTimeMs),
    [currentTimeMs, focusedSegmentId, segments]
  );
  const chapters = summaryResult?.chapters ?? jobQuery.data?.chapters ?? [];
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

  const seekToMs = (ms: number) => {
    const nextSeconds = Math.max(0, ms / 1000);
    if (audioRef.current) {
      audioRef.current.currentTime = nextSeconds;
    }
    setCurrentTimeMs(Math.round(nextSeconds * 1000));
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
              <Link to={`/app/jobs/${id}`}>回旧版</Link>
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
                <DropdownMenuItem asChild>
                  <Link to={`/app/jobs/${id}/highlights`}>精华片段</Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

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
            segments={segments}
            projectTerms={projectTermMarks}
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
            onSavedSegment={(segment) => {
              queryClient.setQueryData<TranscriptSegment[]>(["job", id, "segments"], (current) =>
                current?.map((item) => (item.id === segment.id ? segment : item)) ?? current
              );
            }}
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
  segments,
  projectTerms,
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
  onSavedSegment,
  onJumpToSegment,
}: {
  stage: WorkspaceStageId;
  segments: TranscriptSegment[];
  projectTerms: NonNullable<ReturnType<typeof useJobWorkspaceData>["projectTermsQuery"]["data"]>["items"];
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
  onSavedSegment: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
  onJumpToSegment: (segmentId: string, startMs?: number) => void;
}) {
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
          />
        </TextToolbarFrame>
      </TextToolbarProvider>
    );
  }

  if (stage === "precheck") {
    return (
      <StagePanel title="词组/疑点核对" description="下一轮会把待确认列表完整迁入这里；当前先显示真实计数和旧版回退入口。">
        <div className="grid gap-3 sm:grid-cols-3">
          <MetricTile label="待确认疑点" value="见右侧" />
          <MetricTile label="确认入库/替换/忽略" value="保留" />
          <MetricTile label=">200 分批提交" value="保留" />
        </div>
        <p className="text-sm text-muted-foreground">旧版待确认面板仍可用；新版迁入时会复用现有 `FrequentTermsPanel` 的确认、替换、忽略、定位和失败批次重试能力。</p>
      </StagePanel>
    );
  }

  if (stage === "revision") {
    return (
      <TextToolbarProvider>
        <TextToolbarFrame>
          <div className="grid min-h-[calc(100dvh-178px)] gap-0 xl:grid-cols-[minmax(320px,42fr)_minmax(0,58fr)]">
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
              />
            </div>
            <div className="min-h-[520px] overflow-auto">
              {selectedRevision ? (
                <ContinuousRevisionArticle
                  revision={selectedRevision}
                  segments={segments}
                  loading={false}
                  cancelBusy={false}
                  onCancel={() => undefined}
                  regenerateBusy={false}
                  onRegenerate={() => undefined}
                  retryFailedBusy={false}
                  onRetryFailed={() => undefined}
                  onJumpToSegment={(segmentId, startMs) => onJumpToSegment(segmentId, startMs)}
                  onHallucinationAction={() => undefined}
                />
              ) : (
                <EmptyStage title="还没有 AI 整理稿" description="下一轮迁入费用估算、确认、取消和版本选择后，可在这里直接开始整理。" />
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
          <Button type="button" className="w-full" disabled={!exportAvailability.canExport || exportBusy} onClick={onExport}>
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

function findLatestContentRevision(revisions: TranscriptRevision[]) {
  return (
    [...revisions]
      .filter((revision) => revision.mode !== "summary" && revision.mode !== "doubts" && revision.status === "succeeded")
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null
  );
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
