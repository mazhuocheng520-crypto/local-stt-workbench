import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, ChevronDown, Loader2, Pause, Play, RotateCw, Upload } from "lucide-react";
import type { Dictionary, MediaFile, MediaStatus, ProjectAsset, ProjectTerm, TranscriptJob, TranscriptTransport } from "@local-stt/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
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
  bulkProjectTermsToDictionary,
  createBatchJob,
  createProjectTerms,
  deleteProjectAsset,
  deleteProjectTerm,
  getJob,
  getHealth,
  getMedia,
  getProject,
  getSettings,
  importMediaFromUrl,
  listDictionaries,
  listProjectDictionaries,
  listProjectReferences,
  listReferenceMaterials,
  listProjectAssets,
  listProjectTerms,
  reextractProjectAsset,
  setProjectDictionaries,
  setProjectReferences,
  transcribeMediaWithDictionaries,
  updateProjectTerm,
  uploadMedia,
  uploadProjectAsset,
} from "@/lib/api";
import { appTitle, formatDuration, formatJobStatusName, formatTransportName, useDocumentTitle } from "./_shared";

const flashMaxDurationSec = 90 * 60;
const flashMaxBytes = 80 * 1024 * 1024;
const flashTooltip = "极速转写返回更快，仅支持 ≤90分钟 且 ≤80MB 的 MP3；重要内容建议使用标准转写。";

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [expandedMediaId, setExpandedMediaId] = useState<string | null>(null);
  const [projectTab, setProjectTab] = useState<"media" | "assets" | "settings">("media");
  const [batchMode, setBatchMode] = useState(false);
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [duplicateImportUrl, setDuplicateImportUrl] = useState<string | null>(null);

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
      const uploaded: MediaFile[] = [];
      for (let index = 0; index < files.length; index += 1) {
        const uploadedFile = await uploadMedia(id!, files[index], (progress) => {
          const totalProgress = Math.round(((index + progress / 100) / files.length) * 100);
          setUploadProgress(totalProgress);
        });
        uploaded.push(uploadedFile);
      }
      return uploaded;
    },
    onSuccess: (files) => {
      toast({ tone: "success", message: files.length > 1 ? `已上传 ${files.length} 个文件` : "上传完成" });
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
        autoTranscribe: true,
        transport: "standard",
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

  const batchMutation = useMutation({
    mutationFn: (input: { type: "transcribe" | "export" | "delete" }) => {
      if (input.type === "export") {
        const jobIds = mediaFiles
          .filter((media) => selectedMediaIds.includes(media.id))
          .map((media) => media.latestJob?.id)
          .filter((jobId): jobId is string => Boolean(jobId));
        return createBatchJob({ type: "export", jobIds, format: "md" });
      }
      return createBatchJob({ type: input.type, mediaIds: selectedMediaIds });
    },
    onMutate: (input) => {
      const count = selectedMediaIds.length;
      const message =
        input.type === "transcribe"
          ? `已创建批量转写任务，共 ${count} 个文件。长音频可能需要几分钟。`
          : input.type === "export"
            ? `已创建批量导出任务，通常 1 分钟内生成 zip。`
            : `已创建批量删除任务，共 ${count} 个文件。`;
      toast({ tone: "info", message });
    },
    onSuccess: async () => {
      setBatchDeleteConfirmOpen(false);
      setSelectedMediaIds([]);
      setBatchMode(false);
      await queryClient.invalidateQueries({ queryKey: ["project", id] });
      await queryClient.invalidateQueries({ queryKey: ["batch-jobs"] });
      await queryClient.invalidateQueries({ queryKey: ["trash"] });
    },
    onError: (error) => {
      setBatchDeleteConfirmOpen(false);
      toast(toErrorToast(error, "批量操作失败"));
    },
  });

  const mediaFiles = useMemo(() => projectQuery.data?.mediaFiles ?? [], [projectQuery.data?.mediaFiles]);
  const selectedMediaFiles = useMemo(
    () => mediaFiles.filter((media) => selectedMediaIds.includes(media.id)),
    [mediaFiles, selectedMediaIds]
  );
  const settings = settingsQuery.data?.settings ?? {};
  const standardReady = isStandardConfigured(settings);
  const cookiesConfigured = isUrlImportCookiesConfigured(settings);
  const ytDlpAvailable = healthQuery.data?.ytDlpAvailable ?? true;
  const commonDictionaries = useMemo(
    () => (dictionariesQuery.data ?? []).filter((dictionary) => dictionary.scope === "global" && dictionary.kind === "common" && dictionary.enabled),
    [dictionariesQuery.data]
  );
  const professionalDictionaries = useMemo(
    () =>
      (dictionariesQuery.data ?? []).filter(
        (dictionary) => dictionary.scope === "global" && dictionary.kind === "professional" && dictionary.enabled
      ),
    [dictionariesQuery.data]
  );
  const projectTermCount = projectTermsQuery.data?.total ?? 0;
  const hasConvertedMedia = mediaFiles.some((media) => media.status === "converted");
  const hasTranscriptJob = mediaFiles.some((media) => Boolean(media.latestJob));
  const hasFinishedTranscript = mediaFiles.some((media) => media.latestJob?.status === "succeeded");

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
            hasMedia={mediaFiles.length > 0}
            hasConvertedMedia={hasConvertedMedia}
            hasTranscriptJob={hasTranscriptJob}
            hasFinishedTranscript={hasFinishedTranscript}
          />

          <div className="panel flex w-fit flex-wrap p-1">
            {[
              { key: "media", label: "媒体文件" },
              { key: "assets", label: "关联参考资料" },
              { key: "settings", label: "设置" },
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
          {projectTab === "assets" && <ProjectAssetsPanel projectId={id!} dictionaries={professionalDictionaries} />}
          {projectTab === "settings" && (
            <section className="rounded-lg border bg-card p-5">
              <h2 className="text-lg font-medium">项目设置</h2>
              <p className="mt-2 text-sm text-muted-foreground">项目名称、描述和主讲人沿用创建时配置；后续可在这里补编辑入口。</p>
            </section>
          )}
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
                onUpload={(files) => uploadMutation.mutate(files)}
                onImportUrlChange={setImportUrl}
                onImportUrlSubmit={() => importUrlMutation.mutate({ url: importUrl.trim() })}
              />
              {uploadMutation.isError && (
                <p className="text-sm text-destructive">{toUserErrorMessage(uploadMutation.error, "上传失败，请稍后重试")}</p>
              )}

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
                    {batchMode && <p className="text-sm text-muted-foreground">已选择 {selectedMediaIds.length} 个媒体</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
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
                            onClick={() => batchMutation.mutate({ type: "transcribe" })}
                          >
                            批量转写
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={selectedMediaIds.length === 0 || batchMutation.isPending}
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
          description="这个链接已经导入过。覆盖导入会重新下载并创建新的转写任务，旧转写记录仍保留。"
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
    </div>
  );
}

function buildBatchDeleteDescription(files: MediaFile[]) {
  const names = files.slice(0, 5).map((file) => file.originalName || file.id);
  const suffix = files.length > 5 ? ` 等 ${files.length} 个文件` : "";
  return `即将删除 ${files.length} 个媒体文件，操作不可恢复。将删除：${names.join("、")}${suffix}。`;
}

function ProjectFlowTrail({
  hasProject,
  hasMedia,
  hasConvertedMedia,
  hasTranscriptJob,
  hasFinishedTranscript,
}: {
  hasProject: boolean;
  hasMedia: boolean;
  hasConvertedMedia: boolean;
  hasTranscriptJob: boolean;
  hasFinishedTranscript: boolean;
}) {
  const steps = [
    { label: "创建项目", done: hasProject },
    { label: "上传文件", done: hasMedia },
    { label: "转码完成", done: hasConvertedMedia },
    { label: "开始转写", done: hasTranscriptJob },
    { label: "进入校对", done: hasFinishedTranscript },
  ];

  return (
    <section className="panel p-4">
      <div className="flex flex-wrap items-center gap-3">
        {steps.map((step, index) => (
          <div key={step.label} className="flex items-center gap-3">
            <span
              className={cn(
                "inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold",
                step.done ? "border-emerald-500 bg-emerald-500 text-white" : "border-border bg-muted text-muted-foreground"
              )}
            >
              {step.done ? <CheckCircle2 className="h-4 w-4" /> : index + 1}
            </span>
            <span className={cn("text-sm", step.done ? "text-foreground" : "text-muted-foreground")}>{step.label}</span>
            {index < steps.length - 1 && <span className="hidden h-px w-8 bg-border sm:block" />}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ProjectDictionariesPanel({ projectId, dictionaries }: { projectId: string; dictionaries: Dictionary[] }) {
  const queryClient = useQueryClient();
  const associationsQuery = useQuery({
    queryKey: ["project", projectId, "dictionaries"],
    queryFn: () => listProjectDictionaries(projectId),
  });
  const associatedIds = useMemo(() => new Set((associationsQuery.data ?? []).map((dictionary) => dictionary.id)), [associationsQuery.data]);
  const [draftIds, setDraftIds] = useState<string[]>([]);

  useEffect(() => {
    setDraftIds((associationsQuery.data ?? []).map((dictionary) => dictionary.id));
  }, [associationsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => setProjectDictionaries(projectId, draftIds),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project", projectId, "dictionaries"] }),
        queryClient.invalidateQueries({ queryKey: ["projects", "sidebar"] }),
      ]);
    },
  });

  const toggleDictionary = (dictionaryId: string, checked: boolean) => {
    setDraftIds((current) => {
      if (checked) {
        return Array.from(new Set([...current, dictionaryId]));
      }
      return current.filter((id) => id !== dictionaryId);
    });
  };

  const dirty =
    draftIds.length !== associatedIds.size || draftIds.some((dictionaryId) => !associatedIds.has(dictionaryId));

  return (
    <section className="rounded-lg border bg-card">
      <div className="border-b px-5 py-4">
        <h2 className="text-lg font-medium">关联参考词库</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          这里选择本项目要使用的参考词库。开始转写时，系统会自动把关联词库里的词合并进热词。
        </p>
      </div>
      {associationsQuery.isLoading ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">正在加载关联词库...</p>
      ) : dictionaries.length === 0 ? (
        <div className="px-5 py-6 text-sm text-muted-foreground">
          还没有参考词库。先到 <Link className="underline" to="/app/dictionaries">记忆中心</Link> 新建「参考词库」。
        </div>
      ) : (
        <div className="space-y-4 p-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {dictionaries.map((dictionary) => (
              <label key={dictionary.id} className="flex items-start gap-3 rounded-lg border bg-background p-4 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4"
                  checked={draftIds.includes(dictionary.id)}
                  onChange={(event) => toggleDictionary(dictionary.id, event.target.checked)}
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{dictionary.name}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {dictionary.entryCount ?? 0} 个词{dictionary.description ? ` · ${dictionary.description}` : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">已选择 {draftIds.length} 个参考词库。</p>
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
          还没有参考资料。旧专业词库和旧项目资料会在数据库迁移后显示在这里。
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

function ProjectAssetsPanel(props: { projectId: string; dictionaries: Dictionary[] }) {
  return <ProjectReferencesPanel projectId={props.projectId} />;
}

export function LegacyProjectAssetsPanel({ projectId, dictionaries }: { projectId: string; dictionaries: Dictionary[] }) {
  const queryClient = useQueryClient();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [expandedAssetId, setExpandedAssetId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState("");
  const [termSearch, setTermSearch] = useState("");
  const [selectedTermIds, setSelectedTermIds] = useState<string[]>([]);
  const [bulkDictId, setBulkDictId] = useState("");
  const [editingTerm, setEditingTerm] = useState<ProjectTerm | null>(null);
  const [deleteAssetTarget, setDeleteAssetTarget] = useState<ProjectAsset | null>(null);
  const [deleteTermTarget, setDeleteTermTarget] = useState<ProjectTerm | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const assetsQuery = useQuery({ queryKey: ["project", projectId, "assets"], queryFn: () => listProjectAssets(projectId) });
  const termsQuery = useQuery({
    queryKey: ["project", projectId, "terms", termSearch],
    queryFn: () => listProjectTerms(projectId, { q: termSearch, size: 500 }),
  });
  const terms = termsQuery.data?.items ?? [];

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "assets"] }),
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "terms"] }),
      queryClient.invalidateQueries({ queryKey: ["project", projectId, "terms", "enabled-count"] }),
    ]);
  };

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadProjectAsset(projectId, file, setUploadProgress),
    onSuccess: async () => {
      setUploadProgress(null);
      await invalidate();
    },
    onError: () => setUploadProgress(null),
  });
  const reextractMutation = useMutation({ mutationFn: reextractProjectAsset, onSuccess: invalidate });
  const deleteAssetMutation = useMutation({
    mutationFn: deleteProjectAsset,
    onSuccess: async () => {
      setDeleteAssetTarget(null);
      await invalidate();
    },
  });
  const createTermsMutation = useMutation({
    mutationFn: (terms: string[]) => createProjectTerms(projectId, terms),
    onSuccess: async () => {
      setManualOpen(false);
      setManualDraft("");
      await invalidate();
    },
  });
  const updateTermMutation = useMutation({ mutationFn: (input: { id: string; enabled?: boolean; term?: string }) => updateProjectTerm(input.id, input), onSuccess: invalidate });
  const deleteTermMutation = useMutation({
    mutationFn: deleteProjectTerm,
    onSuccess: async () => {
      setDeleteTermTarget(null);
      await invalidate();
    },
  });
  const bulkToDictMutation = useMutation({
    mutationFn: () => bulkProjectTermsToDictionary(projectId, selectedTermIds, bulkDictId),
    onSuccess: async () => {
      setSelectedTermIds([]);
      setBulkDictId("");
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });

  const handleFile = (file?: File) => {
    if (!file || uploadMutation.isPending) {
      return;
    }
    uploadMutation.mutate(file);
  };

  return (
    <section className="rounded-lg border">
      <div className="border-b px-5 py-4">
        <h2 className="text-lg font-medium">参考资料</h2>
        <p className="mt-1 text-sm text-muted-foreground">上传课件、讲义或文档后，系统会抽取项目术语，转写时作为热词参考。</p>
      </div>
      <div className="space-y-5 p-5">
        <div
          className="rounded-lg border border-dashed p-6 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            handleFile(event.dataTransfer.files[0]);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            accept=".png,.jpg,.jpeg,.webp,.pptx,.docx,.pdf,.txt,.md,image/png,image/jpeg,image/webp,application/pdf,text/plain,text/markdown"
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
          <Upload className="mx-auto h-7 w-7 text-muted-foreground" />
          <p className="mt-3 font-medium">上传参考资料</p>
          <p className="mt-1 text-sm text-muted-foreground">支持图片 / Word / PDF / PPTX / TXT / MD，拒绝音视频和压缩包。</p>
          <p className="mt-1 text-sm text-muted-foreground">图片 OCR 识字暂未接入；图片可先保存，暂不提取关键词。</p>
          <Button type="button" className="mt-4" disabled={uploadMutation.isPending} onClick={() => inputRef.current?.click()}>
            {uploadMutation.isPending ? "正在解析..." : "选择资料"}
          </Button>
          {uploadProgress !== null && (
            <div className="mx-auto mt-4 h-2 max-w-md overflow-hidden rounded bg-muted">
              <div className="h-full bg-primary" style={{ width: `${uploadProgress}%` }} />
            </div>
          )}
          {uploadMutation.isError && <p className="mt-3 text-sm text-destructive">{toUserErrorMessage(uploadMutation.error)}</p>}
        </div>

        <div className="rounded-lg border">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <p className="font-medium">资料列表</p>
              <p className="text-xs text-muted-foreground">解析成功后可查看术语和原文预览。</p>
            </div>
            <Button type="button" variant="outline" onClick={() => setManualOpen(true)}>
              手工添加术语
            </Button>
          </div>
          <div className="divide-y">
            {(assetsQuery.data ?? []).length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">还没有参考资料。</p>
            ) : (
              (assetsQuery.data ?? []).map((asset) => (
                <div key={asset.id} className="p-4">
                  <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{asset.originalName}</p>
                      <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        <Badge variant="outline">{formatAssetType(asset)}</Badge>
                        <Badge variant={asset.status === "failed" ? "destructive" : asset.status === "parsed" ? "success" : "secondary"}>
                          {formatAssetStatus(asset.status)}
                        </Badge>
                        <span>{formatBytes(asset.sizeBytes)}</span>
                        <span>{asset.termCount ?? 0} 个术语</span>
                      </div>
                      {asset.errorMessage && <p className="mt-1 text-sm text-destructive">{asset.errorMessage}</p>}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => setExpandedAssetId(expandedAssetId === asset.id ? null : asset.id)}>
                        查看术语
                      </Button>
                      <Button type="button" variant="outline" size="sm" disabled={reextractMutation.isPending} onClick={() => reextractMutation.mutate(asset.id)}>
                        重新抽取
                      </Button>
                      <Button type="button" variant="destructive" size="sm" onClick={() => setDeleteAssetTarget(asset)}>
                        删除
                      </Button>
                    </div>
                  </div>
                  {expandedAssetId === asset.id && (
                    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
                      <ProjectTermsTable
                        terms={terms.filter((term) => term.assetId === asset.id || term.source === "manual")}
                        selectedTermIds={selectedTermIds}
                        search={termSearch}
                        onSearchChange={setTermSearch}
                        onSelectedTermIdsChange={setSelectedTermIds}
                        onToggle={(term) => updateTermMutation.mutate({ id: term.id, enabled: !term.enabled })}
                        onEdit={setEditingTerm}
                        onDelete={setDeleteTermTarget}
                      />
                      <div className="space-y-4">
                        <div className="rounded-lg border p-4">
                          <p className="font-medium">AI 总结</p>
                          <p className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                            {asset.aiSummary || "暂无总结"}
                          </p>
                        </div>
                        <div className="rounded-lg border p-4">
                          <p className="font-medium">推荐关键词</p>
                          {asset.recommendedKeywords.length > 0 ? (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {asset.recommendedKeywords.map((keyword) => (
                                <span key={keyword} className="rounded-full border px-3 py-1 text-xs">
                                  {keyword}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="mt-3 text-sm text-muted-foreground">暂无关键词</p>
                          )}
                        </div>
                        <div className="rounded-lg border p-4">
                          <p className="font-medium">抽取的原文</p>
                          <p className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                            {asset.extractedTextPreview || "暂无原文预览"}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-lg border p-4">
          <div className="mb-3">
            <p className="font-medium">项目术语管理</p>
            <p className="text-xs text-muted-foreground">这里汇总本项目全部术语，可搜索、启用、编辑、删除或批量加入参考词库。</p>
          </div>
          <ProjectTermsTable
            terms={terms}
            selectedTermIds={selectedTermIds}
            search={termSearch}
            onSearchChange={setTermSearch}
            onSelectedTermIdsChange={setSelectedTermIds}
            onToggle={(term) => updateTermMutation.mutate({ id: term.id, enabled: !term.enabled })}
            onEdit={setEditingTerm}
            onDelete={setDeleteTermTarget}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-lg border p-4">
          <span className="text-sm text-muted-foreground">批量加入参考词库</span>
          <select className="h-11 rounded-md border bg-background px-3 text-base" value={bulkDictId} onChange={(event) => setBulkDictId(event.target.value)}>
            <option value="">选择目标分类</option>
            {dictionaries.map((dictionary) => (
              <option key={dictionary.id} value={dictionary.id}>
                {dictionary.name}
              </option>
            ))}
          </select>
          <Button type="button" disabled={selectedTermIds.length === 0 || !bulkDictId || bulkToDictMutation.isPending} onClick={() => bulkToDictMutation.mutate()}>
            加入选中的 {selectedTermIds.length} 个词
          </Button>
        </div>
      </div>

      {manualOpen && (
        <SimpleDialog title="手工添加项目术语" onClose={() => setManualOpen(false)}>
          <textarea
            className="min-h-40 w-full rounded-md border px-3 py-2 text-base leading-6"
            placeholder="每行一个术语"
            value={manualDraft}
            onChange={(event) => setManualDraft(event.target.value)}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setManualOpen(false)}>取消</Button>
            <Button
              type="button"
              disabled={createTermsMutation.isPending}
              onClick={() => createTermsMutation.mutate(manualDraft.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))}
            >
              保存
            </Button>
          </div>
        </SimpleDialog>
      )}
      {editingTerm && (
        <SimpleDialog title="编辑项目术语" onClose={() => setEditingTerm(null)}>
          <input
            className="h-11 w-full rounded-md border px-3 text-base"
            defaultValue={editingTerm.term}
            autoFocus
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                updateTermMutation.mutate({ id: editingTerm.id, term: event.currentTarget.value });
                setEditingTerm(null);
              }
            }}
          />
          <p className="mt-2 text-xs text-muted-foreground">按 Enter 保存。</p>
        </SimpleDialog>
      )}
      {deleteAssetTarget && (
        <ConfirmDialog
          title={`确认删除资料「${deleteAssetTarget.originalName}」？`}
          description="删除后，该资料抽取出的项目术语也会删除；手工添加的术语会保留。"
          confirmText="删除"
          onCancel={() => setDeleteAssetTarget(null)}
          onConfirm={() => deleteAssetMutation.mutate(deleteAssetTarget.id)}
        />
      )}
      {deleteTermTarget && (
        <ConfirmDialog
          title={`确认删除术语「${deleteTermTarget.term}」？`}
          description="删除后不会影响已生成的转写结果。"
          confirmText="删除"
          onCancel={() => setDeleteTermTarget(null)}
          onConfirm={() => deleteTermMutation.mutate(deleteTermTarget.id)}
        />
      )}
    </section>
  );
}

function ProjectTermsTable({
  terms,
  selectedTermIds,
  search,
  onSearchChange,
  onSelectedTermIdsChange,
  onToggle,
  onEdit,
  onDelete,
}: {
  terms: ProjectTerm[];
  selectedTermIds: string[];
  search: string;
  onSearchChange: (value: string) => void;
  onSelectedTermIdsChange: (ids: string[]) => void;
  onToggle: (term: ProjectTerm) => void;
  onEdit: (term: ProjectTerm) => void;
  onDelete: (term: ProjectTerm) => void;
}) {
  const allSelected = terms.length > 0 && terms.every((term) => selectedTermIds.includes(term.id));
  return (
    <div className="rounded-lg border">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-3">
        <input className="h-11 rounded-md border px-3 text-base" placeholder="搜索术语" value={search} onChange={(event) => onSearchChange(event.target.value)} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onSelectedTermIdsChange(allSelected ? [] : Array.from(new Set([...selectedTermIds, ...terms.map((term) => term.id)])))}
        >
          {allSelected ? "取消全选" : "批量选中"}
        </Button>
      </div>
      <div className="max-h-80 overflow-auto">
        {terms.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">暂无术语。</p>
        ) : (
          <table className="comfortable-table w-full">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                <th className="w-10 p-2">选</th>
                <th className="p-2">术语</th>
                <th className="p-2">次数</th>
                <th className="p-2">来源</th>
                <th className="p-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {terms.map((term) => (
                <tr key={term.id} className="border-t">
                  <td className="p-2">
                    <input
                      type="checkbox"
                      checked={selectedTermIds.includes(term.id)}
                      onChange={(event) =>
                        onSelectedTermIdsChange(
                          event.target.checked
                            ? Array.from(new Set([...selectedTermIds, term.id]))
                            : selectedTermIds.filter((id) => id !== term.id)
                        )
                      }
                    />
                  </td>
                  <td className="p-2">
                    <button type="button" className="font-medium hover:underline" onClick={() => onEdit(term)}>
                      {term.term}
                    </button>
                  </td>
                  <td className="p-2 text-muted-foreground">{term.frequency}</td>
                  <td className="p-2 text-muted-foreground">{term.source === "manual" ? "手工" : "抽取"}</td>
                  <td className="p-2">
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => onToggle(term)}>
                        {term.enabled ? "停用" : "启用"}
                      </Button>
                      <Button type="button" variant="destructive" size="sm" onClick={() => onDelete(term)}>
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function SimpleDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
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

function formatAssetType(asset: ProjectAsset) {
  const name = asset.originalName.toLowerCase();
  if (name.endsWith(".pdf")) return "PDF";
  if (name.endsWith(".docx")) return "Word";
  if (name.endsWith(".pptx")) return "PPT";
  if (name.endsWith(".md")) return "MD";
  return "TXT";
}

function formatAssetStatus(status: ProjectAsset["status"]) {
  if (status === "parsed") return "已解析";
  if (status === "parsing") return "解析中";
  if (status === "failed") return "解析失败";
  return "已上传";
}

function MediaUploadArea({
  disabled,
  progress,
  importUrl,
  importBusy,
  importError,
  ytDlpAvailable,
  cookiesConfigured,
  onUpload,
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
  onUpload: (files: File[]) => void;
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" className="mt-5" disabled={disabled || importBusy}>
            {disabled ? "正在上传..." : importBusy ? "正在下载..." : "新增媒体"}
            <ChevronDown className="ml-2 h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center">
          <DropdownMenuItem onSelect={() => inputRef.current?.click()}>本地上传</DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              setShowUrlImport(true);
            }}
          >
            从链接导入
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
              {importBusy ? "下载中..." : "开始下载并转写"}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">下载和转换状态会显示在下方媒体列表中，完成后自动提交标准转写。</p>
          {importError && <p className="mt-2 text-sm text-destructive">{importError}</p>}
        </div>
      )}
      {progress !== null && (
        <div className="mx-auto mt-5 h-2 w-full max-w-md overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}
    </section>
  );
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
  const startTranscribe = (transport: TranscriptTransport) => {
    transcribeMutation.mutate({ transport, dictionaryIds: selectedDictionaryIds, includeProjectTerms });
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
        <Button type="button" variant="outline" disabled={liveMedia.status !== "converted"} onClick={onTogglePreview}>
          {expanded ? "收起预览" : "▶ 预览"}
        </Button>
        {latestJobIsFinished ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" onClick={() => navigate(`/app/jobs/${latestJob.id}`)}>
              进入工作台
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" disabled={startDisabled} title={disabledTitle}>
                  {transcribeMutation.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCw className="mr-2 h-4 w-4" />
                  )}
                  重新转写
                  <ChevronDown className="ml-2 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRetryPanelOpen(true)}>查看热词来源后重新转写</DropdownMenuItem>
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
            selectedIds={selectedDictionaryIds}
            disabled={startDisabled}
            pending={transcribeMutation.isPending}
            canFlash={canFlash}
            title={disabledTitle}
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
    </div>
  );
}

function ReferenceTranscribeCard({
  dictionaries,
  projectTermCount,
  includeProjectTerms,
  selectedIds,
  disabled,
  pending,
  canFlash,
  title,
  onIncludeProjectTermsChange,
  onSelectedIdsChange,
  onStandard,
  onFlash,
}: {
  dictionaries: Dictionary[];
  projectTermCount: number;
  includeProjectTerms: boolean;
  selectedIds: string[];
  disabled: boolean;
  pending: boolean;
  canFlash: boolean;
  title?: string;
  onIncludeProjectTermsChange: (checked: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
  onStandard: () => void;
  onFlash: () => void;
}) {
  return (
    <div className="min-w-[280px] rounded-lg border bg-muted/20 p-3">
      <ReferenceDictionarySelector
        dictionaries={dictionaries}
        projectTermCount={projectTermCount}
        includeProjectTerms={includeProjectTerms}
        selectedIds={selectedIds}
        disabled={disabled || pending}
        onIncludeProjectTermsChange={onIncludeProjectTermsChange}
        onSelectedIdsChange={onSelectedIdsChange}
      />
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button type="button" disabled={disabled} title={title} onClick={onStandard}>
          {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          开始标准转写
        </Button>
        {canFlash && (
          <Button type="button" variant="outline" disabled={disabled} title={flashTooltip} onClick={onFlash}>
            开始极速转写
          </Button>
        )}
      </div>
    </div>
  );
}

function ReferenceTranscribeDialog({
  dictionaries,
  projectTermCount,
  includeProjectTerms,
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
            selectedIds={selectedIds}
            disabled={disabled || pending}
            onIncludeProjectTermsChange={onIncludeProjectTermsChange}
            onSelectedIdsChange={onSelectedIdsChange}
          />
        </div>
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
  selectedIds: string[];
  disabled: boolean;
  onIncludeProjectTermsChange: (checked: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
}) {
  const { dictionaries, projectTermCount } = props;

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">热词来源</p>
        <span className="text-xs text-muted-foreground">自动生效</span>
      </div>
      <div className="mt-2 space-y-2 text-sm">
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>通用词汇</span>
          <span className="shrink-0 text-xs text-muted-foreground">{dictionaries.length} 个分组，全局自动用</span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>关联参考资料</span>
          <span className="shrink-0 text-xs text-muted-foreground">按项目关联自动用</span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
          <span>旧项目术语</span>
          <span className="shrink-0 text-xs text-muted-foreground">{projectTermCount} 个词，兼容自动用</span>
        </div>
      </div>
    </div>
  );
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
      <audio ref={audioRef} src={`/api/media/${mediaId}/file`} preload="metadata" />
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

function formatBytes(value: number) {
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
