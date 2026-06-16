import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, ChevronDown, Loader2, MoreHorizontal, Pause, Play, Upload } from "lucide-react";
import type {
  Dictionary,
  HotwordReviewStatus,
  HotwordPreviewResponse,
  MediaFile,
  MediaStatus,
  ProjectTerm,
  ReferenceMaterialTerm,
  TranscriptJob,
  TranscriptTransport,
} from "@local-stt/shared";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { ExternalServiceDisclosure } from "@/components/external-service-disclosure";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { PageHeader } from "@/components/page-header";
import { SimpleConfirmDialog } from "@/components/shared-dialogs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { toErrorToast, toUserErrorMessage } from "@/lib/error-messages";
import { useToast } from "@/lib/toast";
import { IfMode } from "@/lib/display-mode";
import {
  apiUrl,
  createBatchJob,
  getJob,
  getHealth,
  getProjectHotwordPreview,
  getMedia,
  getProject,
  getSettings,
  importMediaFromUrl,
  listDictionaries,
  listProjectReferences,
  listReferenceMaterials,
  listProjectTerms,
  setProjectReferences,
  transcribeMediaWithDictionaries,
  updateProjectTerm,
  updateReferenceMaterialTerm,
  uploadMedia,
} from "@/lib/api";
import { appTitle, formatBytes, formatDuration, formatJobStatusName, formatTransportName, useDocumentTitle } from "./_shared";

const flashMaxDurationSec = 90 * 60;
const flashMaxBytes = 80 * 1024 * 1024;
const flashTooltip = "极速转写返回更快，仅支持 ≤90分钟 且 ≤80MB 的 MP3；重要内容建议使用标准转写。";

type UploadQueueStatus = "pending" | "uploading" | "succeeded" | "failed";

type UploadQueueItem = {
  id: string;
  file: File;
  name: string;
  size: number;
  progress: number;
  status: UploadQueueStatus;
  error?: string;
};

type UploadBatchResult = {
  uploaded: MediaFile[];
  failed: number;
  total: number;
};

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [expandedMediaId, setExpandedMediaId] = useState<string | null>(null);
  const [projectTab, setProjectTab] = useState<"media" | "assets">("media");
  const [batchMode, setBatchMode] = useState(false);
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);
  const [batchTranscribeConfirmIds, setBatchTranscribeConfirmIds] = useState<string[] | null>(null);
  const [importUrl, setImportUrl] = useState("");
  const [duplicateImportUrl, setDuplicateImportUrl] = useState<string | null>(null);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);

  const projectQuery = useQuery({
    queryKey: ["project", id],
    queryFn: () => getProject(id!),
    enabled: Boolean(id),
  });
  useDocumentTitle(projectQuery.data ? `${projectQuery.data.name} · ${appTitle}` : `项目详情 · ${appTitle}`);

  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: getHealth });
  const dictionariesQuery = useQuery({ queryKey: ["dictionaries"], queryFn: () => listDictionaries() });
  const projectTermsQuery = useQuery({
    queryKey: ["project", id, "terms", "enabled-count"],
    queryFn: () => listProjectTerms(id!, { enabled: true, size: 1 }),
    enabled: Boolean(id),
  });

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      const queue = files.map(createUploadQueueItem);
      setUploadQueue(queue);
      setUploadProgress(0);
      const uploaded: MediaFile[] = [];
      let failed = 0;

      for (let index = 0; index < queue.length; index += 1) {
        const item = queue[index]!;
        updateUploadQueueItem(setUploadQueue, item.id, { status: "uploading", progress: 0, error: undefined });
        try {
          const uploadedFile = await uploadMedia(id!, item.file, (progress) => {
            updateUploadQueueItem(setUploadQueue, item.id, { progress });
            const completedBefore = index;
            const totalProgress = Math.round(((completedBefore + progress / 100) / queue.length) * 100);
            setUploadProgress(totalProgress);
          });
          uploaded.push(uploadedFile);
          updateUploadQueueItem(setUploadQueue, item.id, { status: "succeeded", progress: 100 });
        } catch (error) {
          failed += 1;
          updateUploadQueueItem(setUploadQueue, item.id, {
            status: "failed",
            error: toUserErrorMessage(error, "上传失败，请稍后重试"),
          });
        }
      }

      return { uploaded, failed, total: queue.length } satisfies UploadBatchResult;
    },
    onSuccess: (result) => {
      if (result.failed > 0 && result.uploaded.length > 0) {
        toast({ tone: "warning", message: `已上传 ${result.uploaded.length} 个文件，${result.failed} 个失败，可在队列中重试` });
        return;
      }
      if (result.failed > 0) {
        toast({ tone: "error", message: "本次文件都没有上传成功，请检查失败原因后重试" });
        return;
      }
      toast({ tone: "success", message: result.total > 1 ? `已上传 ${result.total} 个文件` : "上传完成" });
    },
    onSettled: async () => {
      setUploadProgress(null);
      await queryClient.invalidateQueries({ queryKey: ["project", id] });
    },
  });
  const importUrlMutation = useMutation({
    mutationFn: (input: { url: string; overwrite?: boolean }) =>
      importMediaFromUrl({
        projectId: id!,
        url: input.url,
        overwrite: input.overwrite,
        autoTranscribe: false,
      }),
    onSuccess: async () => {
      setImportUrl("");
      setDuplicateImportUrl(null);
      await queryClient.invalidateQueries({ queryKey: ["project", id] });
    },
    onError: (error) => {
      if (error instanceof Error && error.message.includes("已存在")) {
        setDuplicateImportUrl(importUrl.trim());
      }
    },
  });

  const mediaFiles = useMemo(() => projectQuery.data?.mediaFiles ?? [], [projectQuery.data?.mediaFiles]);
  const selectedMediaFiles = useMemo(
    () => mediaFiles.filter((media) => selectedMediaIds.includes(media.id)),
    [mediaFiles, selectedMediaIds]
  );
  const selectedExportableJobIds = useMemo(() => getExportableJobIds(selectedMediaFiles), [selectedMediaFiles]);
  const selectedExportBlockedCount = selectedMediaFiles.length - selectedExportableJobIds.length;

  const batchMutation = useMutation({
    mutationFn: (input: {
      type: "transcribe" | "export" | "delete";
      mediaIds?: string[];
      transport?: TranscriptTransport;
      dictionaryIds?: string[];
      includeProjectTerms?: boolean;
    }) => {
      const targetMediaIds = input.mediaIds ?? selectedMediaIds;
      if (input.type === "export") {
        const jobIds = getExportableJobIds(mediaFiles.filter((media) => targetMediaIds.includes(media.id)));
        if (jobIds.length === 0) {
          throw new Error("所选媒体里没有可导出的成功转写，请先完成转写。");
        }
        return createBatchJob({ type: "export", jobIds, format: "md" });
      }
      if (input.type === "transcribe") {
        return createBatchJob({
          type: "transcribe",
          mediaIds: targetMediaIds,
          transport: input.transport ?? "standard",
          dictionaryIds: input.dictionaryIds ?? [],
          includeProjectTerms: input.includeProjectTerms !== false,
        });
      }
      return createBatchJob({ type: input.type, mediaIds: targetMediaIds });
    },
    onMutate: (input) => {
      const targetMediaIds = input.mediaIds ?? selectedMediaIds;
      const count =
        input.type === "export"
          ? getExportableJobIds(mediaFiles.filter((media) => targetMediaIds.includes(media.id))).length
          : targetMediaIds.length;
      const skipped = input.type === "export" ? targetMediaIds.length - count : 0;
      if (input.type === "export" && count === 0) {
        return;
      }
      const message =
        input.type === "transcribe"
          ? `已创建批量转写任务，共 ${count} 个文件。长音频可能需要几分钟。`
          : input.type === "export"
            ? `已创建批量导出任务，共 ${count} 个转写结果${skipped > 0 ? `，已跳过 ${skipped} 个未完成转写的媒体` : ""}。`
            : `已创建批量删除任务，共 ${count} 个文件。`;
      toast({ tone: "info", message });
    },
    onSuccess: async () => {
      setBatchDeleteConfirmOpen(false);
      setBatchTranscribeConfirmIds(null);
      setSelectedMediaIds([]);
      setBatchMode(false);
      await queryClient.invalidateQueries({ queryKey: ["project", id] });
      await queryClient.invalidateQueries({ queryKey: ["batch-jobs"] });
      await queryClient.invalidateQueries({ queryKey: ["trash"] });
    },
    onError: (error) => {
      setBatchDeleteConfirmOpen(false);
      setBatchTranscribeConfirmIds(null);
      toast(toErrorToast(error, "批量操作失败"));
    },
  });

  const canBatchExport = selectedExportableJobIds.length > 0 && !batchMutation.isPending;
  const readyToTranscribeMedia = useMemo(
    () => mediaFiles.filter((media) => media.status === "converted" && !media.latestJob),
    [mediaFiles]
  );
  const settings = settingsQuery.data?.settings ?? {};
  const standardReady = isStandardConfigured(settings);
  const cookiesConfigured = isUrlImportCookiesConfigured(settings);
  const ytDlpAvailable = healthQuery.data?.ytDlpAvailable ?? true;
  const commonDictionaries = useMemo(
    () => (dictionariesQuery.data ?? []).filter((dictionary) => dictionary.scope === "global" && dictionary.kind === "common" && dictionary.enabled),
    [dictionariesQuery.data]
  );
  const projectTermCount = projectTermsQuery.data?.total ?? 0;
  const hasConvertedMedia = mediaFiles.some((media) => media.status === "converted");
  const hasTranscriptJob = mediaFiles.some((media) => Boolean(media.latestJob));
  const hasFinishedTranscript = mediaFiles.some((media) => media.latestJob?.status === "succeeded");

  const retryUploadQueueItem = (itemId: string) => {
    const item = uploadQueue.find((queueItem) => queueItem.id === itemId);
    if (!item || !id) {
      return;
    }

    void (async () => {
      updateUploadQueueItem(setUploadQueue, item.id, { status: "uploading", progress: 0, error: undefined });
      setUploadProgress(0);
      try {
        await uploadMedia(id, item.file, (progress) => {
          updateUploadQueueItem(setUploadQueue, item.id, { progress });
          setUploadProgress(progress);
        });
        updateUploadQueueItem(setUploadQueue, item.id, { status: "succeeded", progress: 100 });
        toast({ tone: "success", message: `已重新上传：${item.name}` });
        await queryClient.invalidateQueries({ queryKey: ["project", id] });
      } catch (error) {
        updateUploadQueueItem(setUploadQueue, item.id, {
          status: "failed",
          error: toUserErrorMessage(error, "上传失败，请稍后重试"),
        });
        toast(toErrorToast(error, "重试上传失败"));
      } finally {
        setUploadProgress(null);
      }
    })();
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "项目", to: "/app" }, { label: projectQuery.data?.name ?? "项目详情" }]}
        title={projectQuery.data?.name ?? "项目详情"}
        description={projectQuery.data?.description || "管理媒体文件、关联参考资料和转写任务。"}
      />

      {(projectQuery.data?.projectType || projectQuery.data?.speaker) && (
        <div className="flex flex-wrap gap-2">
          {projectQuery.data.projectType && <Badge variant="outline">{projectQuery.data.projectType}</Badge>}
          {projectQuery.data.speaker && <Badge variant="outline">主讲人：{projectQuery.data.speaker}</Badge>}
        </div>
      )}

      {projectQuery.isLoading && <LoadingSkeleton variant="detail" />}
      {projectQuery.isError && <p className="text-sm text-destructive">项目加载失败</p>}

      {projectQuery.data && (
        <>
          <ProjectFlowTrail
            hasProject
            hasHotwords={projectTermCount > 0}
            hasMedia={mediaFiles.length > 0}
            hasConvertedMedia={hasConvertedMedia}
            hasTranscriptJob={hasTranscriptJob}
            hasFinishedTranscript={hasFinishedTranscript}
            onOpenAssets={() => setProjectTab("assets")}
          />

          <div className="panel flex w-fit flex-wrap p-1">
            {[
              { key: "media", label: "媒体文件" },
              { key: "assets", label: "关联参考资料" },
            ].map((tab) => (
              <button
                key={tab.key}
                className={cn("rounded-md px-4 py-2 text-sm", projectTab === tab.key ? "bg-background shadow-sm" : "text-muted-foreground")}
                onClick={() => setProjectTab(tab.key as typeof projectTab)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {projectTab === "assets" && <ProjectAssetsPanel projectId={id!} />}
          {projectTab === "media" && (
            <>
              <MediaUploadArea
                disabled={uploadMutation.isPending}
                progress={uploadProgress}
                importUrl={importUrl}
                importBusy={importUrlMutation.isPending}
                importError={importUrlMutation.isError ? toUserErrorMessage(importUrlMutation.error, "链接导入失败") : null}
                ytDlpAvailable={ytDlpAvailable}
                cookiesConfigured={cookiesConfigured}
                uploadQueue={uploadQueue}
                onUpload={(files) => uploadMutation.mutate(files)}
                onRetryUpload={retryUploadQueueItem}
                onImportUrlChange={setImportUrl}
                onImportUrlSubmit={() => importUrlMutation.mutate({ url: importUrl.trim() })}
              />

              {!standardReady && (
                <Link
                  to="/app/settings"
                  className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    语音识别或火山云盘配置还不完整。文件可以先上传，但开始转写前需要先去设置页补齐并测试连接。
                  </span>
                </Link>
              )}

              <section className="panel overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
                  <div>
                    <h2 className="text-lg font-medium">媒体文件</h2>
                    {batchMode && (
                      <div className="space-y-1">
                        <p className="text-sm text-muted-foreground">已选择 {selectedMediaIds.length} 个媒体</p>
                        {selectedMediaIds.length > 0 && selectedExportBlockedCount > 0 && (
                          <p className="text-sm text-amber-700 dark:text-amber-300">
                            {selectedExportableJobIds.length > 0
                              ? `批量导出将跳过 ${selectedExportBlockedCount} 个还没有成功转写的媒体。`
                              : "所选媒体还没有成功转写，暂时不能批量导出。"}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {readyToTranscribeMedia.length >= 2 && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={batchMutation.isPending}
                        onClick={() => setBatchTranscribeConfirmIds(readyToTranscribeMedia.map((media) => media.id))}
                      >
                        转写全部待转写({readyToTranscribeMedia.length})
                      </Button>
                    )}
                    <IfMode mode="standard">
                      <Button type="button" variant="outline" size="sm" onClick={() => setBatchMode((current) => !current)}>
                        {batchMode ? "退出批量操作" : "批量操作"}
                      </Button>
                    </IfMode>
                    <IfMode mode="standard">
                      {batchMode && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={selectedMediaIds.length === 0 || batchMutation.isPending}
                            onClick={() => setBatchTranscribeConfirmIds(selectedMediaIds)}
                          >
                            批量转写
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!canBatchExport}
                            title={
                              selectedMediaIds.length > 0 && selectedExportableJobIds.length === 0
                                ? "所选媒体还没有成功转写，不能导出。"
                                : undefined
                            }
                            onClick={() => batchMutation.mutate({ type: "export" })}
                          >
                            批量导出
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={selectedMediaIds.length === 0 || batchMutation.isPending}
                            onClick={() => setBatchDeleteConfirmOpen(true)}
                          >
                            批量删除
                          </Button>
                        </>
                      )}
                    </IfMode>
                  </div>
                </div>
                {mediaFiles.length === 0 ? (
                  <EmptyState
                    icon={<Upload className="h-5 w-5" />}
                    title="还没有上传媒体文件"
                    description="把 MP3、WAV、M4A、MP4、MOV 或 MKV 拖到上方上传区。上传完成后系统会自动转成 MP3，再显示转写按钮。"
                  />
                ) : (
                  <div className="divide-y divide-border">
                    {mediaFiles.map((media) => (
                      <MediaRow
                        key={media.id}
                        media={media}
                        projectId={id!}
                        standardReady={standardReady}
                        referenceDictionaries={commonDictionaries}
                        projectTermCount={projectTermCount}
                        expanded={expandedMediaId === media.id}
                        onTogglePreview={() => setExpandedMediaId((current) => (current === media.id ? null : media.id))}
                        batchMode={batchMode}
                        selected={selectedMediaIds.includes(media.id)}
                        onSelectedChange={(checked) =>
                          setSelectedMediaIds((current) =>
                            checked ? Array.from(new Set([...current, media.id])) : current.filter((mediaId) => mediaId !== media.id)
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
      {duplicateImportUrl && (
        <ConfirmDialog
          title="覆盖已有链接？"
          description="这个链接已经导入过。覆盖导入会重新下载并更新媒体记录，不会自动创建转写任务，旧转写记录仍保留。"
          confirmText="覆盖导入"
          onCancel={() => setDuplicateImportUrl(null)}
          onConfirm={() => importUrlMutation.mutate({ url: duplicateImportUrl, overwrite: true })}
        />
      )}
      {batchDeleteConfirmOpen && (
        <SimpleConfirmDialog
          title={`确认删除 ${selectedMediaFiles.length} 个媒体文件？`}
          description={buildBatchDeleteDescription(selectedMediaFiles)}
          busy={batchMutation.isPending}
          confirmLabel="确认删除"
          onCancel={() => setBatchDeleteConfirmOpen(false)}
          onConfirm={() => batchMutation.mutate({ type: "delete" })}
        />
      )}
      {batchTranscribeConfirmIds && (
        <SimpleConfirmDialog
          title={`确认批量转写 ${batchTranscribeConfirmIds.length} 个媒体文件？`}
          description={buildBatchTranscribeDescription(batchTranscribeConfirmIds.length, commonDictionaries.length, projectTermCount)}
          busy={batchMutation.isPending}
          confirmLabel="确认转写"
          onCancel={() => setBatchTranscribeConfirmIds(null)}
          onConfirm={() =>
            batchMutation.mutate({
              type: "transcribe",
              mediaIds: batchTranscribeConfirmIds,
              transport: "standard",
              dictionaryIds: commonDictionaries.map((dictionary) => dictionary.id),
              includeProjectTerms: true,
            })
          }
        />
      )}
    </div>
  );
}

function buildBatchDeleteDescription(files: MediaFile[]) {
  const names = files.slice(0, 5).map((file) => file.originalName || file.id);
  const suffix = files.length > 5 ? ` 等 ${files.length} 个文件` : "";
  return `即将删除 ${files.length} 个媒体文件，操作不可恢复。将删除：${names.join("、")}${suffix}。`;
}

function buildBatchTranscribeDescription(count: number, dictionaryCount: number, projectTermCount: number) {
  const dictionaryText =
    dictionaryCount > 0 ? `会带上 ${dictionaryCount} 个已启用通用词库` : "当前没有已启用通用词库会被带入";
  const projectTermText = projectTermCount > 0 ? `会带上 ${projectTermCount} 个已确认项目术语` : "当前没有已确认项目术语会被带入";
  return `即将提交 ${count} 个媒体文件到标准转写。${dictionaryText}，${projectTermText}；待确认词组不会传入。转写会调用外部 ASR 服务并产生费用。`;
}

function buildSingleTranscribeDescription(transport: TranscriptTransport, suggestedHotwordCount: number) {
  const costText = `即将提交到${formatTransportName(transport)}，会调用外部 ASR 服务并产生费用。`;
  if (suggestedHotwordCount > 0) {
    return `${costText}还有 ${suggestedHotwordCount} 个热词待确认，待确认热词不会传入识别引擎；可以先去「关联参考资料」确认，也可以现在直接转写。`;
  }
  return `${costText}当前会使用已确认的热词设置；确认后开始创建转写任务。`;
}

function ProjectFlowTrail({
  hasProject,
  hasHotwords,
  hasMedia,
  hasConvertedMedia,
  hasTranscriptJob,
  hasFinishedTranscript,
  onOpenAssets,
}: {
  hasProject: boolean;
  hasHotwords: boolean;
  hasMedia: boolean;
  hasConvertedMedia: boolean;
  hasTranscriptJob: boolean;
  hasFinishedTranscript: boolean;
  onOpenAssets: () => void;
}) {
  const steps = [
    { label: "创建项目", done: hasProject },
    { label: "准备热词", done: hasHotwords, onClick: onOpenAssets },
    { label: "上传文件", done: hasMedia },
    { label: "转码完成", done: hasConvertedMedia },
    { label: "开始转写", done: hasTranscriptJob },
    { label: "进入校对", done: hasFinishedTranscript },
  ];

  return (
    <section className="panel p-4">
      <div className="flex flex-wrap items-center gap-3">
        {steps.map((step, index) => {
          const content = (
            <>
              <span
                className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold",
                  step.done ? "border-emerald-500 bg-emerald-500 text-white" : "border-border bg-muted text-muted-foreground"
                )}
              >
                {step.done ? <CheckCircle2 className="h-4 w-4" /> : index + 1}
              </span>
              <span className={cn("text-sm", step.done ? "text-foreground" : "text-muted-foreground")}>{step.label}</span>
            </>
          );

          return (
            <div key={step.label} className="flex items-center gap-3">
              {step.onClick ? (
                <button
                  type="button"
                  className="flex items-center gap-3 rounded-md focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                  onClick={step.onClick}
                >
                  {content}
                </button>
              ) : (
                <div className="flex items-center gap-3">{content}</div>
              )}
              {index < steps.length - 1 && <span className="hidden h-px w-8 bg-border sm:block" />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ProjectReferencesPanel({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const referencesQuery = useQuery({ queryKey: ["reference-materials"], queryFn: () => listReferenceMaterials() });
  const associationsQuery = useQuery({
    queryKey: ["project", projectId, "references"],
    queryFn: () => listProjectReferences(projectId),
  });
  const associatedIds = useMemo(() => new Set((associationsQuery.data ?? []).map((reference) => reference.id)), [associationsQuery.data]);
  const [draftIds, setDraftIds] = useState<string[]>([]);

  useEffect(() => {
    setDraftIds((associationsQuery.data ?? []).map((reference) => reference.id));
  }, [associationsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => setProjectReferences(projectId, draftIds),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project", projectId, "references"] }),
        queryClient.invalidateQueries({ queryKey: ["projects", "sidebar"] }),
      ]);
    },
  });

  const toggleReference = (referenceId: string, checked: boolean) => {
    setDraftIds((current) => {
      if (checked) {
        return Array.from(new Set([...current, referenceId]));
      }
      return current.filter((id) => id !== referenceId);
    });
  };

  const dirty = draftIds.length !== associatedIds.size || draftIds.some((referenceId) => !associatedIds.has(referenceId));
  const references = referencesQuery.data ?? [];

  return (
    <section className="rounded-lg border bg-card">
      <div className="border-b px-5 py-4">
        <h2 className="text-lg font-medium">关联参考资料</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          通用词汇默认全局生效。这里额外选择本项目要使用的参考资料，转写时会把资料里的关键词合并进热词。
        </p>
      </div>
      {referencesQuery.isLoading || associationsQuery.isLoading ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">正在加载参考资料...</p>
      ) : references.length === 0 ? (
        <div className="px-5 py-6 text-sm text-muted-foreground">
          还没有参考资料。先在词库页维护参考资料，再回到这里关联到当前项目。
        </div>
      ) : (
        <div className="space-y-4 p-5">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
            默认自动关联：通用词汇（全局生效，不需要手动勾选）
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {references.map((reference) => (
              <label key={reference.id} className="flex min-h-32 items-start gap-3 rounded-lg border bg-background p-4 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4"
                  checked={draftIds.includes(reference.id)}
                  onChange={(event) => toggleReference(reference.id, event.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{reference.name}</span>
                  {reference.description && (
                    <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{reference.description}</span>
                  )}
                  <span className="mt-2 block text-xs text-muted-foreground">
                    {reference.termCount ?? 0} 个词 · {reference.fileCount ?? 0} 个文件
                  </span>
                  {reference.terms?.length ? (
                    <span className="mt-2 flex flex-wrap gap-1">
                      {reference.terms.slice(0, 6).map((term) => (
                        <span key={term.id} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                          {term.term}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">已选择 {draftIds.length} 个参考资料。</p>
            <Button type="button" disabled={!dirty || saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? "保存中..." : "保存关联"}
            </Button>
          </div>
          {saveMutation.isError && <p className="text-sm text-destructive">{toUserErrorMessage(saveMutation.error)}</p>}
        </div>
      )}
    </section>
  );
}

function ProjectAssetsPanel(props: { projectId: string }) {
  return (
    <div className="space-y-4">
      <ProjectReferencesPanel projectId={props.projectId} />
      <ProjectHotwordReviewPanel projectId={props.projectId} />
    </div>
  );
}

const highConfidenceHotwordThreshold = 0.72;

type HotwordReviewSourceType = "project" | "reference";
type HotwordReviewCount = Record<HotwordReviewSourceType, number> & { total: number };
type HotwordReviewItem = {
  key: string;
  id: string;
  sourceType: HotwordReviewSourceType;
  sourceLabel: string;
  referenceName?: string;
  term: string;
  enabled: boolean;
  confidence: number;
  reviewStatus: HotwordReviewStatus;
  evidence: ProjectTerm["evidence"] | ReferenceMaterialTerm["evidence"];
  frequency?: number;
  projectTerm?: ProjectTerm;
  referenceTerm?: ReferenceMaterialTerm;
};

function createHotwordReviewCounts(): Record<HotwordReviewStatus, HotwordReviewCount> {
  return {
    confirmed: { total: 0, project: 0, reference: 0 },
    suggested: { total: 0, project: 0, reference: 0 },
    rejected: { total: 0, project: 0, reference: 0 },
  };
}

function toProjectHotwordReviewItem(term: ProjectTerm): HotwordReviewItem {
  return {
    key: `project:${term.id}`,
    id: term.id,
    sourceType: "project",
    sourceLabel: "项目词",
    term: term.term,
    enabled: term.enabled,
    confidence: term.confidence,
    reviewStatus: term.reviewStatus,
    evidence: term.evidence,
    frequency: term.frequency,
    projectTerm: term,
  };
}

function toReferenceHotwordReviewItem(term: ReferenceMaterialTerm, referenceName: string): HotwordReviewItem {
  return {
    key: `reference:${term.id}`,
    id: term.id,
    sourceType: "reference",
    sourceLabel: "资料词",
    referenceName,
    term: term.term,
    enabled: term.enabled,
    confidence: term.confidence,
    reviewStatus: term.reviewStatus,
    evidence: term.evidence,
    frequency: readEvidenceFrequency(term.evidence),
    referenceTerm: term,
  };
}

function ProjectHotwordReviewPanel({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<HotwordReviewStatus | "all">("suggested");
  const [search, setSearch] = useState("");
  const [selectedTermKeys, setSelectedTermKeys] = useState<string[]>([]);

  const termsQuery = useQuery({
    queryKey: ["project", projectId, "terms", "review", search],
    queryFn: () => listProjectTerms(projectId, { q: search, size: 500 }),
  });
  const referencesQuery = useQuery({
    queryKey: ["project", projectId, "references", "review"],
    queryFn: () => listProjectReferences(projectId),
  });
  const searchTerm = search.trim();
  const terms = useMemo(() => {
    const projectItems = (termsQuery.data?.items ?? []).map(toProjectHotwordReviewItem);
    const referenceItems = (referencesQuery.data ?? [])
      .flatMap((reference) =>
        (reference.terms ?? []).map((term) => toReferenceHotwordReviewItem(term, reference.name))
      )
      .filter((term) => !searchTerm || term.term.includes(searchTerm));
    return [...projectItems, ...referenceItems];
  }, [referencesQuery.data, searchTerm, termsQuery.data]);
  const visibleTerms = useMemo(
    () => (statusFilter === "all" ? terms : terms.filter((term) => term.reviewStatus === statusFilter)),
    [statusFilter, terms]
  );
  const counts = useMemo(
    () =>
      terms.reduce(
        (result, term) => {
          result[term.reviewStatus].total += 1;
          result[term.reviewStatus][term.sourceType] += 1;
          return result;
        },
        createHotwordReviewCounts()
      ),
    [terms]
  );
  const highConfidenceSuggestedKeys = useMemo(
    () =>
      terms
        .filter((term) => term.reviewStatus === "suggested" && term.enabled && term.confidence >= highConfidenceHotwordThreshold)
        .map((term) => term.key),
    [terms]
  );

  useEffect(() => {
    const visibleKeys = new Set(visibleTerms.map((term) => term.key));
    setSelectedTermKeys((current) => current.filter((termKey) => visibleKeys.has(termKey)));
  }, [visibleTerms]);

  const invalidateTerms = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "terms"] }),
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "references"] }),
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "terms", "enabled-count"] }),
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "hotwords-preview"] }),
      queryClient.invalidateQueries({ queryKey: ["reference-materials"] }),
    ]);
  };

  const reviewMutation = useMutation({
    mutationFn: async (input: { keys: string[]; reviewStatus: HotwordReviewStatus }) => {
      const termByKey = new Map(terms.map((term) => [term.key, term]));
      await Promise.all(
        input.keys.map((termKey) => {
          const term = termByKey.get(termKey);
          if (!term) {
            return Promise.resolve();
          }
          const payload = {
            reviewStatus: input.reviewStatus,
            ...(input.reviewStatus === "confirmed" ? { enabled: true } : {}),
          };
          return term.sourceType === "project"
            ? updateProjectTerm(term.id, payload)
            : updateReferenceMaterialTerm(term.id, payload);
        })
      );
      return input;
    },
    onSuccess: async (input) => {
      setSelectedTermKeys([]);
      await invalidateTerms();
      toast({ tone: "success", message: `${formatHotwordReviewAction(input.reviewStatus)} ${input.keys.length} 个热词` });
    },
    onError: (error) => toast(toErrorToast(error, "热词状态更新失败")),
  });

  const allVisibleSelected = visibleTerms.length > 0 && visibleTerms.every((term) => selectedTermKeys.includes(term.key));
  const selectedTerms = visibleTerms.filter((term) => selectedTermKeys.includes(term.key));
  const selectedEnabled = selectedTerms.length > 0 && !reviewMutation.isPending;

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-lg font-medium">热词确认</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">
            热词不是总结内容，而是转写前给识别引擎的专业词提示。系统只把“已确认”的词传入识别；待确认和已拒绝的词会留在这里复盘。
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={highConfidenceSuggestedKeys.length === 0 || reviewMutation.isPending}
          onClick={() => reviewMutation.mutate({ keys: highConfidenceSuggestedKeys, reviewStatus: "confirmed" })}
        >
          一键确认高可信 {highConfidenceSuggestedKeys.length}
        </Button>
      </div>

      <div className="grid gap-3 border-b px-5 py-4 sm:grid-cols-3">
        <HotwordStatusStat label="已确认" counts={counts.confirmed} description="会进入下一次转写热词" status="confirmed" />
        <HotwordStatusStat label="待确认" counts={counts.suggested} description="不会自动传入识别" status="suggested" />
        <HotwordStatusStat label="已拒绝" counts={counts.rejected} description="保留记录，不再打扰" status="rejected" />
      </div>

      <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
        <input
          className="h-10 min-w-56 rounded-md border px-3 text-sm"
          placeholder="搜索热词"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as HotwordReviewStatus | "all")}
        >
          <option value="suggested">待确认</option>
          <option value="confirmed">已确认</option>
          <option value="rejected">已拒绝</option>
          <option value="all">全部</option>
        </select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={visibleTerms.length === 0}
          onClick={() => setSelectedTermKeys(allVisibleSelected ? [] : visibleTerms.map((term) => term.key))}
        >
          {allVisibleSelected ? "取消全选" : "全选当前列表"}
        </Button>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!selectedEnabled}
            onClick={() => reviewMutation.mutate({ keys: selectedTermKeys, reviewStatus: "confirmed" })}
          >
            确认选中
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!selectedEnabled}
            onClick={() => reviewMutation.mutate({ keys: selectedTermKeys, reviewStatus: "rejected" })}
          >
            拒绝选中
          </Button>
        </div>
      </div>

      {termsQuery.isLoading || referencesQuery.isLoading ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">正在加载热词...</p>
      ) : visibleTerms.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">
          {statusFilter === "suggested" ? "当前没有待确认热词。上传资料或完成转写后，系统会把新的候选词放到这里。" : "当前筛选下没有热词。"}
        </p>
      ) : (
        <div className="divide-y">
          {visibleTerms.map((term) => (
            <div key={term.key} className="grid gap-3 px-5 py-3 text-sm lg:grid-cols-[24px_minmax(0,1fr)_160px_180px] lg:items-center">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 lg:mt-0"
                aria-label={`选择热词 ${term.term}`}
                checked={selectedTermKeys.includes(term.key)}
                onChange={(event) =>
                  setSelectedTermKeys((current) =>
                    event.target.checked ? [...new Set([...current, term.key])] : current.filter((termKey) => termKey !== term.key)
                  )
                }
              />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{term.term}</span>
                  <Badge variant="outline">{term.sourceLabel}</Badge>
                  <Badge variant={getHotwordStatusVariant(term.reviewStatus)}>{formatHotwordReviewStatus(term.reviewStatus)}</Badge>
                  {!term.enabled ? <Badge variant="outline">已停用</Badge> : null}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {formatHotwordReviewItemSource(term)} · 频次 {formatHotwordFrequency(term)} · 可信度 {formatConfidence(term.confidence)}
                </span>
              </span>
              <span className="text-xs leading-5 text-muted-foreground">{formatHotwordEvidence(term.evidence)}</span>
              <span className="flex justify-start gap-2 lg:justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={reviewMutation.isPending || term.reviewStatus === "confirmed"}
                  onClick={(event) => {
                    event.preventDefault();
                    reviewMutation.mutate({ keys: [term.key], reviewStatus: "confirmed" });
                  }}
                >
                  确认
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={reviewMutation.isPending || term.reviewStatus === "rejected"}
                  onClick={(event) => {
                    event.preventDefault();
                    reviewMutation.mutate({ keys: [term.key], reviewStatus: "rejected" });
                  }}
                >
                  拒绝
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function HotwordStatusStat({
  label,
  counts,
  description,
  status,
}: {
  label: string;
  counts: HotwordReviewCount;
  description: string;
  status: HotwordReviewStatus;
}) {
  return (
    <div className="rounded-lg border bg-background px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Badge variant={getHotwordStatusVariant(status)}>
          {counts.total} (项目 {counts.project} + 资料 {counts.reference})
        </Badge>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

function formatHotwordReviewStatus(status: HotwordReviewStatus) {
  if (status === "confirmed") {
    return "已确认";
  }
  if (status === "suggested") {
    return "待确认";
  }
  return "已拒绝";
}

function formatHotwordReviewAction(status: HotwordReviewStatus) {
  if (status === "confirmed") {
    return "已确认";
  }
  if (status === "rejected") {
    return "已拒绝";
  }
  return "已设为待确认";
}

function getHotwordStatusVariant(status: HotwordReviewStatus) {
  if (status === "confirmed") {
    return "success" as const;
  }
  if (status === "suggested") {
    return "warning" as const;
  }
  return "outline" as const;
}

function formatHotwordReviewItemSource(item: HotwordReviewItem) {
  if (item.sourceType === "reference") {
    return item.referenceName ? `参考资料：${item.referenceName}` : "参考资料";
  }
  const term = item.projectTerm;
  if (term?.source === "manual") {
    return "手工添加";
  }
  return term?.assetName ? `项目资料：${term.assetName}` : "项目资料";
}

function formatHotwordFrequency(item: HotwordReviewItem) {
  return typeof item.frequency === "number" ? String(item.frequency) : "未知";
}

function formatConfidence(confidence: number) {
  return `${Math.round(confidence * 100)}%`;
}

function readEvidenceFrequency(evidence: ProjectTerm["evidence"] | ReferenceMaterialTerm["evidence"]) {
  if (!evidence || typeof evidence !== "object") {
    return undefined;
  }
  const frequency = evidence.frequency;
  return typeof frequency === "number" && Number.isFinite(frequency) ? frequency : undefined;
}

function formatHotwordEvidence(evidence: ProjectTerm["evidence"] | ReferenceMaterialTerm["evidence"]) {
  if (!evidence || typeof evidence !== "object") {
    return "来源证据：历史兼容或手工维护";
  }
  const methods = Array.isArray(evidence.methods) ? evidence.methods.filter((item): item is string => typeof item === "string") : [];
  if (methods.length === 0) {
    return "来源证据：历史兼容或手工维护";
  }
  const labels = methods.map((method) => {
    if (method === "llm") return "AI 提炼";
    if (method === "ngram") return "高频出现";
    if (method === "manual") return "手工添加";
    if (method === "dictionary") return "词库命中";
    return method;
  });
  return `来源证据：${labels.join(" + ")}`;
}

function ConfirmDialog({
  title,
  description,
  confirmText,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmText: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>取消</Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>{confirmText}</Button>
        </div>
      </div>
    </div>
  );
}

function MediaUploadArea({
  disabled,
  progress,
  importUrl,
  importBusy,
  importError,
  ytDlpAvailable,
  cookiesConfigured,
  uploadQueue,
  onUpload,
  onRetryUpload,
  onImportUrlChange,
  onImportUrlSubmit,
}: {
  disabled: boolean;
  progress: number | null;
  importUrl: string;
  importBusy: boolean;
  importError: string | null;
  ytDlpAvailable: boolean;
  cookiesConfigured: boolean;
  uploadQueue: UploadQueueItem[];
  onUpload: (files: File[]) => void;
  onRetryUpload: (itemId: string) => void;
  onImportUrlChange: (value: string) => void;
  onImportUrlSubmit: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showUrlImport, setShowUrlImport] = useState(false);
  const platform = detectUrlPlatformInfo(importUrl);

  const handleFiles = (fileList?: FileList | File[] | null) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0 || disabled) {
      return;
    }
    onUpload(files);
  };

  return (
    <section
      className={[
        "rounded-lg border border-dashed p-8 text-center transition-colors",
        dragging ? "border-primary bg-muted" : "border-border",
      ].join(" ")}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        handleFiles(event.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        multiple
        accept=".mp3,.wav,.m4a,.mp4,.mov,.mkv,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,video/mp4,video/quicktime,video/x-matroska"
        onChange={(event) => {
          handleFiles(event.target.files);
          event.currentTarget.value = "";
        }}
      />
      <Upload className="mx-auto h-8 w-8 text-muted-foreground" />
      <h2 className="mt-4 text-lg font-medium">上传音视频文件</h2>
      <p className="mt-2 text-sm text-muted-foreground">支持 MP4、MOV、MKV、MP3、WAV、M4A，单文件上限 2GB。</p>
      <p className="mt-1 text-xs text-muted-foreground">大文件上传时请保持本页打开，进度条完成前不要刷新页面。</p>
      <ExternalServiceDisclosure kind="media-ingest" className="mx-auto mt-4 max-w-2xl" />
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button type="button" disabled={disabled || importBusy} onClick={() => inputRef.current?.click()}>
          {disabled ? "正在上传..." : "本地上传"}
        </Button>
        <Button type="button" variant="outline" disabled={disabled || importBusy} onClick={() => setShowUrlImport((current) => !current)}>
          {importBusy ? "正在下载..." : showUrlImport ? "收起链接导入" : "从链接导入"}
        </Button>
      </div>
      {showUrlImport && (
        <div className="mx-auto mt-5 max-w-2xl rounded-lg border bg-background p-4 text-left">
          {ytDlpAvailable === false && (
            <a
              href="https://github.com/yt-dlp/yt-dlp#installation"
              target="_blank"
              rel="noreferrer"
              className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>未安装 yt-dlp，URL 导入功能暂不可用。查看安装步骤</span>
            </a>
          )}
          {!cookiesConfigured && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
              B站、抖音、YouTube 等平台可能需要登录。遇到权限错误时，去设置页配置 URL 导入 cookies。
            </p>
          )}
          <label className="block">
            <span className="text-sm font-medium">媒体链接</span>
            <input
              className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={importUrl}
              placeholder="粘贴抖音 / B 站 / 小宇宙 / 喜马拉雅 / 知乎视频 / YouTube 链接"
              onChange={(event) => onImportUrlChange(event.target.value)}
            />
          </label>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <span className={cn("text-xs", platform ? "text-muted-foreground" : "text-destructive")}>
              {importUrl.trim() ? platform ? `识别平台：${platform}` : "暂不支持这个链接平台" : "每次只能导入一个链接"}
            </span>
            <Button type="button" disabled={!platform || !ytDlpAvailable || importBusy} onClick={onImportUrlSubmit}>
              {importBusy ? "下载中..." : "开始下载"}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">下载和转换状态会显示在下方媒体列表中，完成后请在媒体列表确认热词再转写。</p>
          {importError && <p className="mt-2 text-sm text-destructive">{importError}</p>}
        </div>
      )}
      {progress !== null && (
        <div className="mx-auto mt-5 h-2 w-full max-w-md overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}
      {uploadQueue.length > 0 && (
        <div className="mx-auto mt-5 max-w-2xl rounded-lg border bg-background p-3 text-left">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">上传队列</p>
            <p className="text-xs text-muted-foreground">
              {uploadQueue.filter((item) => item.status === "succeeded").length}/{uploadQueue.length} 已完成
            </p>
          </div>
          <div className="mt-3 space-y-2">
            {uploadQueue.map((item) => (
              <div key={item.id} className="rounded-md border bg-muted/20 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{formatBytes(item.size)} · {formatUploadQueueStatus(item.status)}</p>
                  </div>
                  {item.status === "failed" && (
                    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onRetryUpload(item.id)}>
                      重试
                    </Button>
                  )}
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded bg-muted">
                  <div
                    className={cn(
                      "h-full transition-all",
                      item.status === "failed" ? "bg-destructive" : item.status === "succeeded" ? "bg-emerald-500" : "bg-primary"
                    )}
                    style={{ width: `${item.status === "failed" ? Math.max(item.progress, 8) : item.progress}%` }}
                  />
                </div>
                {item.error && <p className="mt-1 text-xs text-destructive">{item.error}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function createUploadQueueItem(file: File): UploadQueueItem {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    file,
    name: file.name,
    size: file.size,
    progress: 0,
    status: "pending",
  };
}

function updateUploadQueueItem(
  setQueue: Dispatch<SetStateAction<UploadQueueItem[]>>,
  itemId: string,
  patch: Partial<UploadQueueItem>
) {
  setQueue((current) => current.map((item) => (item.id === itemId ? { ...item, ...patch } : item)));
}

function formatUploadQueueStatus(status: UploadQueueStatus) {
  if (status === "pending") return "等待上传";
  if (status === "uploading") return "上传中";
  if (status === "succeeded") return "已完成";
  return "失败";
}

function detectUrlPlatformInfo(value: string) {
  let host = "";
  try {
    host = new URL(value.trim()).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return value.trim() ? null : "";
  }
  if (host.includes("douyin.com") || host.includes("iesdouyin.com") || host.includes("amemv.com")) return "抖音";
  if (host.includes("bilibili.com") || host === "b23.tv") return "B 站";
  if (host.includes("xiaoyuzhoufm.com")) return "小宇宙";
  if (host.includes("ximalaya.com")) return "喜马拉雅";
  if (host.includes("zhihu.com") || host === "zhi.hu") return "知乎视频";
  if (host.includes("youtube.com") || host === "youtu.be") return "YouTube";
  return "其他平台（yt-dlp）";
}

function MediaRow({
  media,
  projectId,
  standardReady,
  referenceDictionaries,
  projectTermCount,
  expanded,
  onTogglePreview,
  batchMode,
  selected,
  onSelectedChange,
}: {
  media: MediaFile;
  projectId: string;
  standardReady: boolean;
  referenceDictionaries: Dictionary[];
  projectTermCount: number;
  expanded: boolean;
  onTogglePreview: () => void;
  batchMode: boolean;
  selected: boolean;
  onSelectedChange: (checked: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [activeJobId, setActiveJobId] = useState(media.latestJob?.id ?? null);
  const [retryPanelOpen, setRetryPanelOpen] = useState(false);
  const [hotwordsOpen, setHotwordsOpen] = useState(false);
  const [pendingTranscribeTransport, setPendingTranscribeTransport] = useState<TranscriptTransport | null>(null);
  const [selectedDictionaryIds, setSelectedDictionaryIds] = useState<string[]>([]);
  const [includeProjectTerms, setIncludeProjectTerms] = useState(true);
  const liveMediaQuery = useQuery({
    queryKey: ["media", media.id],
    queryFn: () => getMedia(media.id),
    initialData: media,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "uploaded" || status === "converting" ? 3000 : false;
    },
  });

  const liveMedia = liveMediaQuery.data ?? media;
  const jobId = activeJobId ?? liveMedia.latestJob?.id ?? null;
  const jobQuery = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => getJob(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: (query) => (query.state.data?.status === "running" ? 3000 : false),
  });
  const latestJob = jobQuery.data ?? liveMedia.latestJob ?? null;
  const canFlash = isFlashEligible(liveMedia);
  const availableDictionaryIds = useMemo(() => referenceDictionaries.map((dictionary) => dictionary.id), [referenceDictionaries]);

  useEffect(() => {
    setSelectedDictionaryIds((current) => {
      const available = new Set(availableDictionaryIds);
      const retained = current.filter((id) => available.has(id));
      return retained.length > 0 ? retained : availableDictionaryIds;
    });
  }, [availableDictionaryIds]);

  const hotwordPreviewQuery = useQuery({
    queryKey: ["project", projectId, "hotwords-preview", selectedDictionaryIds, includeProjectTerms],
    queryFn: () =>
      getProjectHotwordPreview(projectId, {
        dictionaryIds: selectedDictionaryIds,
        includeProjectTerms,
      }),
    enabled: Boolean(projectId),
  });

  const transcribeMutation = useMutation({
    mutationFn: (input: { transport: TranscriptTransport; dictionaryIds: string[]; includeProjectTerms: boolean }) =>
      transcribeMediaWithDictionaries(liveMedia.id, input.transport, input.dictionaryIds, input.includeProjectTerms),
    onSuccess: async (job) => {
      setRetryPanelOpen(false);
      setActiveJobId(job.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["media", liveMedia.id] }),
      ]);
      navigate(`/app/jobs/${job.id}`);
    },
  });

  useEffect(() => {
    if (liveMedia.status === "converted" && media.status !== "converted") {
      void queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    }
  }, [liveMedia.status, media.status, projectId, queryClient]);

  const startDisabled = liveMedia.status !== "converted" || !standardReady || transcribeMutation.isPending;
  const disabledTitle = !standardReady ? "请先到设置页填写豆包语音识别和火山云盘接入信息" : undefined;
  const latestJobIsFinished = latestJob?.status === "succeeded";
  const latestJobIsActive = latestJob?.status === "pending" || latestJob?.status === "running";
  const suggestedHotwordCount = getSuggestedHotwordCount(hotwordPreviewQuery.data);
  const submitTranscription = (transport: TranscriptTransport) => {
    transcribeMutation.mutate({ transport, dictionaryIds: selectedDictionaryIds, includeProjectTerms });
  };
  const startTranscribe = (transport: TranscriptTransport) => {
    setRetryPanelOpen(false);
    setPendingTranscribeTransport(transport);
  };

  return (
    <div>
      <div
        className={cn(
          "grid gap-3 px-5 py-4 lg:items-center",
          batchMode
            ? "lg:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto]"
            : "lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]"
        )}
      >
        {batchMode && (
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={selected}
            onChange={(event) => onSelectedChange(event.target.checked)}
            aria-label={`选择 ${liveMedia.originalName}`}
          />
        )}
        <div className="min-w-0">
          <p className="truncate font-medium">{liveMedia.originalName}</p>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>原文件 {formatBytes(liveMedia.sizeBytes)}</span>
            {liveMedia.audioSizeBytes !== null && <span>MP3 {formatBytes(liveMedia.audioSizeBytes)}</span>}
            <span>{liveMedia.durationSec === null ? "时长待解析" : formatDuration(liveMedia.durationSec)}</span>
          </div>
          {liveMedia.errorMessage && <p className="mt-1 text-sm text-destructive">{liveMedia.errorMessage}</p>}
          {transcribeMutation.isError && (
            <p className="mt-1 text-sm text-destructive">{toUserErrorMessage(transcribeMutation.error, "转写创建失败，请稍后重试")}</p>
          )}
          {latestJob && (
            <p className="mt-1 text-sm text-muted-foreground">
              最近任务：
              <Link className="ml-1 underline" to={`/app/jobs/${latestJob.id}`}>
                {formatTransportName(latestJob.transport)} / {formatJobStatusName(latestJob.status)}
              </Link>
              {latestJob.errorMessage ? ` · ${latestJob.errorMessage}` : ""}
            </p>
          )}
          {latestJobIsActive && latestJob && (
            <div className="mt-2 max-w-xl">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>{latestJob.progressMessage ?? "正在转写，请稍等"}</span>
                <span>{getJobProgressPercent(latestJob)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${getJobProgressPercent(latestJob)}%` }} />
              </div>
            </div>
          )}
        </div>
        <StatusBadge status={liveMedia.status} />
        {!latestJobIsFinished && (
          <Button type="button" variant="outline" disabled={liveMedia.status !== "converted"} onClick={onTogglePreview}>
            {expanded ? "收起预览" : "▶ 预览"}
          </Button>
        )}
        {latestJobIsFinished ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" onClick={() => navigate(`/app/jobs/${latestJob.id}`)}>
              继续处理
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon" aria-label={`${liveMedia.originalName} 更多操作`}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={onTogglePreview}>
                  {expanded ? "收起音频预览" : "预览音频"}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={startDisabled} title={disabledTitle} onSelect={() => setRetryPanelOpen(true)}>
                  {transcribeMutation.isPending ? "正在准备重新转写..." : "查看热词来源后重新转写"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : latestJobIsActive ? (
          <Button type="button" variant="outline" onClick={() => navigate(`/app/jobs/${latestJob.id}`)}>
            查看转写进度
          </Button>
        ) : (
          <ReferenceTranscribeCard
            dictionaries={referenceDictionaries}
            projectTermCount={projectTermCount}
            includeProjectTerms={includeProjectTerms}
            hotwordPreview={hotwordPreviewQuery.data ?? null}
            hotwordPreviewPending={hotwordPreviewQuery.isFetching}
            selectedIds={selectedDictionaryIds}
            disabled={startDisabled}
            pending={transcribeMutation.isPending}
            canFlash={canFlash}
            title={disabledTitle}
            open={hotwordsOpen}
            onToggleOpen={() => setHotwordsOpen((current) => !current)}
            onIncludeProjectTermsChange={setIncludeProjectTerms}
            onSelectedIdsChange={setSelectedDictionaryIds}
            onStandard={() => startTranscribe("standard")}
            onFlash={() => startTranscribe("flash")}
          />
        )}
      </div>
      {expanded && liveMedia.status === "converted" && <MiniAudioPlayer mediaId={liveMedia.id} />}
      {retryPanelOpen && (
        <ReferenceTranscribeDialog
          dictionaries={referenceDictionaries}
          projectTermCount={projectTermCount}
          includeProjectTerms={includeProjectTerms}
          hotwordPreview={hotwordPreviewQuery.data ?? null}
          hotwordPreviewPending={hotwordPreviewQuery.isFetching}
          selectedIds={selectedDictionaryIds}
          disabled={startDisabled}
          pending={transcribeMutation.isPending}
          canFlash={canFlash}
          onIncludeProjectTermsChange={setIncludeProjectTerms}
          onSelectedIdsChange={setSelectedDictionaryIds}
          onClose={() => setRetryPanelOpen(false)}
          onStandard={() => startTranscribe("standard")}
          onFlash={() => startTranscribe("flash")}
        />
      )}
      {pendingTranscribeTransport && (
        <SimpleConfirmDialog
          title={`确认开始${formatTransportName(pendingTranscribeTransport)}？`}
          description={buildSingleTranscribeDescription(pendingTranscribeTransport, suggestedHotwordCount)}
          busy={transcribeMutation.isPending}
          busyLabel="正在创建..."
          confirmLabel="确认转写"
          onCancel={() => setPendingTranscribeTransport(null)}
          onConfirm={() => {
            const transport = pendingTranscribeTransport;
            setPendingTranscribeTransport(null);
            submitTranscription(transport);
          }}
        />
      )}
    </div>
  );
}

function getSuggestedHotwordCount(hotwordPreview: HotwordPreviewResponse | null | undefined) {
  return hotwordPreview?.groups.reduce((total, group) => total + group.suggestedCount, 0) ?? 0;
}

function ReferenceTranscribeCard({
  dictionaries,
  projectTermCount,
  includeProjectTerms,
  hotwordPreview,
  hotwordPreviewPending,
  selectedIds,
  disabled,
  pending,
  canFlash,
  title,
  open,
  onToggleOpen,
  onIncludeProjectTermsChange,
  onSelectedIdsChange,
  onStandard,
  onFlash,
}: {
  dictionaries: Dictionary[];
  projectTermCount: number;
  includeProjectTerms: boolean;
  hotwordPreview: HotwordPreviewResponse | null;
  hotwordPreviewPending: boolean;
  selectedIds: string[];
  disabled: boolean;
  pending: boolean;
  canFlash: boolean;
  title?: string;
  open: boolean;
  onToggleOpen: () => void;
  onIncludeProjectTermsChange: (checked: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
  onStandard: () => void;
  onFlash: () => void;
}) {
  const suggestedHotwordCount = getSuggestedHotwordCount(hotwordPreview);

  return (
    <div className="min-w-[260px] rounded-lg border bg-muted/20 p-3">
      <div className="flex flex-wrap justify-end gap-2">
        {suggestedHotwordCount > 0 && (
          <button
            type="button"
            className={cn(badgeVariants({ variant: "warning" }), "cursor-pointer")}
            onClick={onToggleOpen}
            aria-expanded={open}
          >
            {suggestedHotwordCount} 个热词待确认
          </button>
        )}
        <Button type="button" disabled={disabled} title={title} onClick={onStandard}>
          {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          开始转写
        </Button>
        {canFlash && (
          <Button type="button" variant="outline" disabled={disabled} title={flashTooltip} onClick={onFlash}>
            极速转写
          </Button>
        )}
        <Button type="button" variant="outline" disabled={disabled || pending} onClick={onToggleOpen}>
          <ChevronDown className={cn("mr-2 h-4 w-4 transition-transform", open && "rotate-180")} />
          热词
        </Button>
      </div>
      <ExternalServiceDisclosure kind="transcription" compact className="mt-3" />
      {open && (
        <div className="mt-3 border-t pt-3">
          <ReferenceDictionarySelector
            dictionaries={dictionaries}
            projectTermCount={projectTermCount}
            includeProjectTerms={includeProjectTerms}
            hotwordPreview={hotwordPreview}
            hotwordPreviewPending={hotwordPreviewPending}
            selectedIds={selectedIds}
            disabled={disabled || pending}
            onIncludeProjectTermsChange={onIncludeProjectTermsChange}
            onSelectedIdsChange={onSelectedIdsChange}
          />
        </div>
      )}
    </div>
  );
}

function ReferenceTranscribeDialog({
  dictionaries,
  projectTermCount,
  includeProjectTerms,
  hotwordPreview,
  hotwordPreviewPending,
  selectedIds,
  disabled,
  pending,
  canFlash,
  onIncludeProjectTermsChange,
  onSelectedIdsChange,
  onClose,
  onStandard,
  onFlash,
}: {
  dictionaries: Dictionary[];
  projectTermCount: number;
  includeProjectTerms: boolean;
  hotwordPreview: HotwordPreviewResponse | null;
  hotwordPreviewPending: boolean;
  selectedIds: string[];
  disabled: boolean;
  pending: boolean;
  canFlash: boolean;
  onIncludeProjectTermsChange: (checked: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
  onClose: () => void;
  onStandard: () => void;
  onFlash: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">重新转写</h3>
            <p className="mt-1 text-sm text-muted-foreground">先选择本次转写要参考的词库，再选择标准或极速通道。</p>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="mt-4 rounded-lg border p-3">
          <ReferenceDictionarySelector
            dictionaries={dictionaries}
            projectTermCount={projectTermCount}
            includeProjectTerms={includeProjectTerms}
            hotwordPreview={hotwordPreview}
            hotwordPreviewPending={hotwordPreviewPending}
            selectedIds={selectedIds}
            disabled={disabled || pending}
            onIncludeProjectTermsChange={onIncludeProjectTermsChange}
            onSelectedIdsChange={onSelectedIdsChange}
          />
        </div>
        <ExternalServiceDisclosure kind="transcription" className="mt-4" />
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button type="button" onClick={onStandard} disabled={disabled}>
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            标准转写
          </Button>
          {canFlash && (
            <Button type="button" variant="outline" onClick={onFlash} disabled={disabled} title={flashTooltip}>
              极速转写
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function ReferenceDictionarySelector(props: {
  dictionaries: Dictionary[];
  projectTermCount: number;
  includeProjectTerms: boolean;
  hotwordPreview: HotwordPreviewResponse | null;
  hotwordPreviewPending: boolean;
  selectedIds: string[];
  disabled: boolean;
  onIncludeProjectTermsChange: (checked: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
}) {
  const { dictionaries, projectTermCount, hotwordPreview, hotwordPreviewPending, selectedIds } = props;
  const groups = hotwordPreview?.groups ?? [];
  const groupBySource = new Map(groups.map((group) => [group.source, group]));
  const suggestedCount = getSuggestedHotwordCount(hotwordPreview);
  const blockedCount = groups.reduce((total, group) => total + group.rejectedCount + group.disabledCount + group.filteredCount, 0);
  const previewText = hotwordPreviewPending
    ? "正在计算..."
    : hotwordPreview
      ? `本次传入 ${hotwordPreview.snapshot.includedCount} 个已确认热词`
      : "等待计算";

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">热词来源</p>
        <span className="text-xs text-muted-foreground">{previewText}</span>
      </div>
      {hotwordPreview && (suggestedCount > 0 || blockedCount > 0) && (
        <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {suggestedCount > 0 ? `${suggestedCount} 个建议词待确认，本次不会传入识别引擎。` : ""}
          {blockedCount > 0 ? `${blockedCount} 个词因停用、拒绝或格式不合规被拦截。` : ""}
        </p>
      )}
      <div className="mt-2 space-y-2 text-sm">
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>通用词汇</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatHotwordGroupCount(groupBySource.get("common_dictionary"), `${dictionaries.length} 个分组，全局自动用`)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>本次选择词典</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatHotwordGroupCount(groupBySource.get("selected_dictionary"), `${selectedIds.length} 个词典`)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>关联参考资料</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatHotwordGroupCount(groupBySource.get("reference_material"), "按项目关联自动用")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>项目术语</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatHotwordGroupCount(groupBySource.get("project_term"), `${projectTermCount} 个词，已确认会自动用`)}
          </span>
        </div>
      </div>
    </div>
  );
}

function formatHotwordGroupCount(group: HotwordPreviewResponse["groups"][number] | undefined, fallback: string) {
  if (!group) {
    return fallback;
  }
  const blocked = group.suggestedCount + group.rejectedCount + group.disabledCount + group.filteredCount;
  return blocked > 0 ? `${group.includedCount} 个确认，${blocked} 个未传入` : `${group.includedCount} 个确认`;
}

function MiniAudioPlayer({ mediaId }: { mediaId: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    const sync = () => {
      setCurrentTime(audio.currentTime);
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const handleEnded = () => setPlaying(false);
    audio.addEventListener("timeupdate", sync);
    audio.addEventListener("loadedmetadata", sync);
    audio.addEventListener("ended", handleEnded);
    return () => {
      audio.removeEventListener("timeupdate", sync);
      audio.removeEventListener("loadedmetadata", sync);
      audio.removeEventListener("ended", handleEnded);
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
      audioRef.current.playbackRate = rate;
    }
  }, [volume, rate]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    await audio.play();
    setPlaying(true);
  };

  const seekPreview = (next: number) => {
    const safeNext = duration > 0 ? Math.min(Math.max(next, 0), duration) : Math.max(next, 0);
    setCurrentTime(safeNext);
    if (audioRef.current) {
      audioRef.current.currentTime = safeNext;
    }
  };

  return (
    <div className="border-t bg-muted/40 px-5 py-4">
      <audio ref={audioRef} src={apiUrl(`/api/media/${mediaId}/file`)} preload="metadata" />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <Button type="button" size="icon" variant="outline" onClick={toggle} aria-label={playing ? "暂停" : "播放"}>
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </Button>
        <input
          className="min-w-0 flex-1"
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={currentTime}
          disabled={duration <= 0}
          onInput={(event) => seekPreview(Number(event.currentTarget.value))}
          onChange={(event) => seekPreview(Number(event.currentTarget.value))}
        />
        <span className="whitespace-nowrap text-sm text-muted-foreground">
          {formatDuration(currentTime)} / {formatDuration(duration)}
        </span>
        <select
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={rate}
          onChange={(event) => setRate(Number(event.target.value))}
        >
          {[0.5, 1, 1.25, 1.5, 2].map((value) => (
            <option key={value} value={value}>
              {value}x
            </option>
          ))}
        </select>
        <input
          className="w-28"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          aria-label="音量"
          onChange={(event) => setVolume(Number(event.target.value))}
        />
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: MediaStatus }) {
  if (status === "uploaded") {
    return <Badge variant="secondary">已上传</Badge>;
  }

  if (status === "converting") {
    return (
      <Badge variant="info">
        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
        转换中
      </Badge>
    );
  }

  if (status === "converted") {
    return (
      <Badge variant="success">
        <CheckCircle2 className="mr-1 h-3 w-3" />
        已转换
      </Badge>
    );
  }

  return <Badge variant="destructive">失败</Badge>;
}

function isFlashEligible(media: MediaFile) {
  return (
    media.status === "converted" &&
    media.durationSec !== null &&
    media.durationSec <= flashMaxDurationSec &&
    media.audioSizeBytes !== null &&
    media.audioSizeBytes <= flashMaxBytes
  );
}

function getExportableJobIds(mediaFiles: MediaFile[]) {
  return mediaFiles
    .map((media) => media.latestJob)
    .filter((job): job is TranscriptJob => job?.status === "succeeded")
    .map((job) => job.id);
}

function getJobProgressPercent(job: TranscriptJob) {
  if (typeof job.progressPercent === "number") {
    return Math.max(0, Math.min(100, job.progressPercent));
  }
  if (job.status === "pending") {
    return 10;
  }
  if (job.status === "running") {
    return 60;
  }
  return job.status === "succeeded" ? 100 : 0;
}

function isStandardConfigured(settings: Record<string, string>) {
  const hasAsrAuth =
    Boolean(settings["volcengine.asr.flashApiKey"]) ||
    (Boolean(settings["volcengine.asr.appKey"]) && Boolean(settings["volcengine.asr.accessKey"]));
  return (
    hasAsrAuth &&
    ["volcengine.asr.resourceId", "volcengine.tos.accessKey", "volcengine.tos.secretKey", "volcengine.tos.bucket"].every(
      (key) => Boolean(settings[key])
    )
  );
}

function isUrlImportCookiesConfigured(settings: Record<string, string>) {
  const source = settings["urlImport.cookiesSource"] ?? "none";
  if (source.startsWith("browser:")) {
    return true;
  }
  return source === "file" && Boolean(settings["urlImport.cookiesFile"]);
}
