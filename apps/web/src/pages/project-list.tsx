import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, BookOpen, LayoutGrid, List, Plus, Settings, Trash2 } from "lucide-react";
import type { ProjectListItem, RecentTranscriptJob } from "@local-stt/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { deleteProject, getSettings, listProjects, listRecentTranscriptJobs } from "@/lib/api";
import { toUserErrorMessage } from "@/lib/error-messages";
import {
  appTitle,
  formatDate,
  formatDuration,
  formatRelativeTime,
  formatTransportName,
  JobStatusBadge,
  useDocumentTitle,
} from "./_shared";

export function ProjectListPage() {
  useDocumentTitle(appTitle);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [projectViewMode, setProjectViewMode] = useState<"list" | "card">(
    () => (localStorage.getItem("projectList.viewMode") === "card" ? "card" : "list")
  );
  const [projectDeleteTarget, setProjectDeleteTarget] = useState<ProjectListItem | null>(null);
  const [projectDeleteConfirm, setProjectDeleteConfirm] = useState("");
  const [projectToast, setProjectToast] = useState<{ message: string; tone: "info" | "error" } | null>(null);
  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: listProjects,
  });
  const recentJobsQuery = useQuery({
    queryKey: ["recent-transcript-jobs"],
    queryFn: listRecentTranscriptJobs,
  });
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });

  const deleteMutation = useMutation({
    mutationFn: (project: ProjectListItem) => deleteProject(project.id),
    onSuccess: async (_result, project) => {
      setProjectDeleteTarget(null);
      setProjectDeleteConfirm("");
      setProjectToast({ tone: "info", message: `项目「${project.name}」已删除` });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["recent-transcript-jobs"] }),
      ]);
    },
    onError: (error) => setProjectToast({ tone: "error", message: toUserErrorMessage(error, "删除项目失败，请稍后重试") }),
  });

  const projects = projectsQuery.data ?? [];
  const recentJobs = recentJobsQuery.data ?? [];
  const visibleRecentJobs = recentJobs.slice(0, 3);
  const settings = settingsQuery.data?.settings ?? {};
  const systemItems = buildSystemStatusItems(settings);
  const incompleteItems = systemItems.filter((item) => !item.ok);
  const hasIncompleteSettings = incompleteItems.length > 0;

  const changeProjectViewMode = (mode: "list" | "card") => {
    setProjectViewMode(mode);
    localStorage.setItem("projectList.viewMode", mode);
  };

  return (
    <main className="min-h-screen bg-[#f6f8fb] text-slate-950">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-6 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-950 text-sm font-semibold text-white">
              听
            </span>
            <span className="text-base font-semibold tracking-normal">听课记</span>
          </Link>
          <div className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <Link to="/dictionaries">
                <BookOpen className="mr-2 h-4 w-4" />
                记忆
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link to="/settings">
                <Settings className="mr-2 h-4 w-4" />
                设置
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-7xl px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-normal">项目</h1>
            <p className="mt-1 text-sm text-slate-500">
              {projectsQuery.isLoading
                ? "正在加载..."
                : projects.length === 0
                ? "还没有项目。创建一个，开始上传课程或录音。"
                : `共 ${projects.length} 个项目`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {projects.length > 0 && (
              <div className="flex rounded-md border border-slate-200 bg-white p-1">
                <button
                  type="button"
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-3 py-1.5 text-sm",
                    projectViewMode === "list" ? "bg-slate-950 text-white" : "text-slate-500"
                  )}
                  onClick={() => changeProjectViewMode("list")}
                >
                  <List className="h-4 w-4" />
                  列表
                </button>
                <button
                  type="button"
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-3 py-1.5 text-sm",
                    projectViewMode === "card" ? "bg-slate-950 text-white" : "text-slate-500"
                  )}
                  onClick={() => changeProjectViewMode("card")}
                >
                  <LayoutGrid className="h-4 w-4" />
                  卡片
                </button>
              </div>
            )}
            <Button asChild className="bg-slate-950 text-white hover:bg-slate-800">
              <Link to="/projects/new">
                <Plus className="mr-2 h-4 w-4" />
                新建项目
              </Link>
            </Button>
          </div>
        </div>

        {hasIncompleteSettings && (
          <Link
            to="/settings"
            className="mt-5 flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4" />
              部分配置未完成：{incompleteItems.map((item) => item.label).join("、")}。点击前往设置。
            </span>
            <Settings className="h-4 w-4 text-amber-700" />
          </Link>
        )}

        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section>
            {projectsQuery.isError && <p className="text-sm text-destructive">项目加载失败</p>}

            {projects.length === 0 && !projectsQuery.isLoading && (
              <div className="rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center">
                <h2 className="text-base font-medium">还没有项目</h2>
                <p className="mt-2 text-sm text-slate-500">先创建一个项目，再上传课程或录课视频。</p>
                <Button asChild className="mt-5 bg-slate-950 text-white hover:bg-slate-800">
                  <Link to="/projects/new">创建第一个项目</Link>
                </Button>
              </div>
            )}

            {projects.length > 0 &&
              (projectViewMode === "card" ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {projects.map((project) => (
                    <ProjectOverviewCard
                      key={project.id}
                      project={project}
                      onOpen={() => navigate(`/projects/${project.id}`)}
                      onDelete={(project) => {
                        setProjectDeleteTarget(project);
                        setProjectDeleteConfirm("");
                      }}
                    />
                  ))}
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="divide-y divide-slate-200">
                    {projects.map((project) => (
                      <ProjectOverviewListRow
                        key={project.id}
                        project={project}
                        onOpen={() => navigate(`/projects/${project.id}`)}
                        onDelete={(project) => {
                          setProjectDeleteTarget(project);
                          setProjectDeleteConfirm("");
                        }}
                      />
                    ))}
                  </div>
                </div>
              ))}
          </section>

          <aside>
            <div className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-3">
                <h2 className="text-sm font-medium">最近转写</h2>
                <p className="text-xs text-slate-500">跨项目最近 3 条任务</p>
              </div>
              {recentJobsQuery.isLoading ? (
                <p className="px-4 py-6 text-sm text-slate-500">加载中...</p>
              ) : recentJobs.length === 0 ? (
                <p className="px-4 py-6 text-sm text-slate-500">暂无转写记录。</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {visibleRecentJobs.map((job) => (
                    <RecentJobRow key={job.id} job={job} />
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {projectDeleteTarget && (
        <ProjectDeleteDialog
          project={projectDeleteTarget}
          sameNameCount={projects.filter((project) => project.name === projectDeleteTarget.name).length}
          confirmValue={projectDeleteConfirm}
          busy={deleteMutation.isPending}
          onConfirmValueChange={setProjectDeleteConfirm}
          onCancel={() => {
            setProjectDeleteTarget(null);
            setProjectDeleteConfirm("");
          }}
          onConfirm={() => deleteMutation.mutate(projectDeleteTarget)}
        />
      )}
      {projectToast && (
        <div
          className={cn(
            "fixed bottom-5 right-5 z-50 rounded-md border bg-background px-4 py-3 text-sm shadow-lg",
            projectToast.tone === "error" && "border-destructive text-destructive"
          )}
        >
          {projectToast.message}
        </div>
      )}
    </main>
  );
}

function RecentJobRow({ job }: { job: RecentTranscriptJob }) {
  const target = job.status === "succeeded" ? `/jobs/${job.id}` : `/jobs/${job.id}`;
  return (
    <div className="grid gap-3 px-5 py-4 md:grid-cols-[1fr_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{job.projectName}</span>
          <span className="text-xs text-muted-foreground">/</span>
          <span className="truncate text-sm text-muted-foreground">{job.mediaName}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <JobStatusBadge status={job.status} />
          <Badge variant="outline">{formatTransportName(job.transport)}</Badge>
          <span>{job.durationSec === null ? "时长待解析" : formatDuration(job.durationSec)}</span>
          <span>更新于 {formatRelativeTime(job.updatedAt)}</span>
        </div>
      </div>
      <Button asChild size="sm" variant={job.status === "succeeded" ? "default" : "outline"}>
        <Link to={target}>{job.status === "succeeded" ? "打开工作台" : "查看进度"}</Link>
      </Button>
    </div>
  );
}

function ProjectDeleteDialog({
  project,
  sameNameCount,
  confirmValue,
  busy,
  onConfirmValueChange,
  onCancel,
  onConfirm,
}: {
  project: ProjectListItem;
  sameNameCount: number;
  confirmValue: string;
  busy: boolean;
  onConfirmValueChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const mediaCount = project.mediaCount ?? 0;
  const jobCount = project.transcriptJobCount ?? 0;
  const revisionCount = project.revisionCount ?? 0;
  const canConfirm = confirmValue === project.name;
  const idSuffix = project.id.slice(-6).toUpperCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">确认删除项目「{project.name}」？</h2>
        {sameNameCount > 1 ? (
          <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            注意：你有 {sameNameCount} 个项目叫这个名字，请确认 ID 后 6 位是 {idSuffix}
          </div>
        ) : null}
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          此操作会一并删除：{mediaCount} 个媒体文件、{jobCount} 个转写记录、{revisionCount} 个 AI 整理稿。该操作不可恢复。
        </p>
        <div className="mt-3 grid gap-2 rounded-md border bg-muted/20 p-3 text-sm">
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">创建时间</span>
            <span className="text-right">{formatDate(project.createdAt)}</span>
          </div>
          {project.latestMediaName ? (
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">最近上传媒体</span>
              <span className="max-w-[280px] break-all text-right">{project.latestMediaName}</span>
            </div>
          ) : null}
          {project.description ? (
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">项目描述</span>
              <span className="max-w-[280px] break-all text-right">{project.description}</span>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">项目 ID 后 6 位</span>
            <span className="font-mono">{idSuffix}</span>
          </div>
        </div>
        <label className="mt-4 block">
          <span className="text-sm font-medium">请输入完整项目名确认删除</span>
          <input
            className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            value={confirmValue}
            onChange={(event) => onConfirmValueChange(event.target.value)}
            placeholder={project.name}
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={!canConfirm || busy}>
            {busy ? "删除中..." : "确认删除"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProjectOverviewCard({
  project,
  onOpen,
  onDelete,
}: {
  project: ProjectListItem;
  onOpen: () => void;
  onDelete: (project: ProjectListItem) => void;
}) {
  const action = getProjectAction(project);
  return (
    <article
      className="cursor-pointer rounded-lg border bg-card p-5 transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            to={`/projects/${project.id}`}
            className="text-xl font-medium hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {project.name}
          </Link>
          <div className="mt-3 flex flex-wrap gap-2">
            {project.projectType && <Badge variant="outline">{project.projectType}</Badge>}
            {project.speaker && <Badge variant="outline">主讲人：{project.speaker}</Badge>}
            <Badge variant="secondary">{project.mediaCount ?? 0} 个媒体</Badge>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={(event) => {
            event.stopPropagation();
            onDelete(project);
          }}
          aria-label="删除项目"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{project.description || "暂无描述"}</p>

      <div className="mt-4 grid gap-2 rounded-md border bg-muted/20 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">最近状态</span>
          {project.latestJobStatus ? <JobStatusBadge status={project.latestJobStatus} /> : <Badge variant="secondary">未转写</Badge>}
          {project.latestDurationSec !== null && project.latestDurationSec !== undefined && (
            <span className="text-xs text-muted-foreground">时长 {formatDuration(project.latestDurationSec)}</span>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {project.latestMediaName ? `最近媒体：${project.latestMediaName}` : "还没有上传媒体"}
        </p>
        {project.latestSummaryOverview && (
          <p className="line-clamp-2 rounded bg-background px-3 py-2 text-xs text-muted-foreground">
            {project.latestSummaryOverview.slice(0, 80)}
          </p>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          更新于 {formatRelativeTime(project.latestJobUpdatedAt ?? project.updatedAt)}
        </span>
        <Button asChild size="sm" onClick={(event) => event.stopPropagation()}>
          <Link to={action.to}>{action.label}</Link>
        </Button>
      </div>
    </article>
  );
}

function ProjectOverviewListRow({
  project,
  onOpen,
  onDelete,
}: {
  project: ProjectListItem;
  onOpen: () => void;
  onDelete: (project: ProjectListItem) => void;
}) {
  const action = getProjectAction(project);
  return (
    <article
      className="grid cursor-pointer gap-3 px-5 py-4 transition-colors hover:bg-accent/40 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:items-center"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/projects/${project.id}`}
            className="truncate text-base font-medium hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {project.name}
          </Link>
          {project.projectType && <Badge variant="outline">{project.projectType}</Badge>}
          {project.speaker && <Badge variant="outline">主讲人：{project.speaker}</Badge>}
        </div>
        <p className="mt-1 truncate text-sm text-muted-foreground">{project.description || "暂无描述"}</p>
      </div>

      <div className="min-w-0 text-sm text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{project.mediaCount ?? 0} 个媒体</Badge>
          {project.latestJobStatus ? <JobStatusBadge status={project.latestJobStatus} /> : <Badge variant="secondary">未转写</Badge>}
          {project.latestDurationSec !== null && project.latestDurationSec !== undefined && <span>{formatDuration(project.latestDurationSec)}</span>}
          <span>更新于 {formatRelativeTime(project.latestJobUpdatedAt ?? project.updatedAt)}</span>
        </div>
        <p className="mt-1 truncate text-xs">
          {project.latestSummaryOverview
            ? project.latestSummaryOverview.slice(0, 80)
            : project.latestMediaName
              ? `最近媒体：${project.latestMediaName}`
              : "还没有上传媒体"}
        </p>
      </div>

      <div className="flex justify-end gap-2">
        <Button asChild size="sm" onClick={(event) => event.stopPropagation()}>
          <Link to={action.to}>{action.label}</Link>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={(event) => {
            event.stopPropagation();
            onDelete(project);
          }}
          aria-label="删除项目"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </article>
  );
}

function getProjectAction(project: ProjectListItem) {
  if ((project.mediaCount ?? 0) === 0) {
    return { label: "上传文件", to: `/projects/${project.id}` };
  }
  if (project.latestJobId && project.latestJobStatus === "succeeded" && (project.editedSegmentCount ?? 0) > 0) {
    return { label: "打开工作台", to: `/jobs/${project.latestJobId}` };
  }
  if (project.latestJobId && project.latestJobStatus === "succeeded") {
    return { label: "开始校对", to: `/jobs/${project.latestJobId}` };
  }
  if (project.latestJobId) {
    return { label: "查看进度", to: `/jobs/${project.latestJobId}` };
  }
  return { label: "查看进度", to: `/projects/${project.id}` };
}

function buildSystemStatusItems(settings: Record<string, string>) {
  const asrOk = Boolean(
    settings["volcengine.asr.flashApiKey"] ||
      (settings["volcengine.asr.appKey"] && settings["volcengine.asr.accessKey"] && settings["volcengine.asr.resourceId"])
  );
  const tosOk = Boolean(
    settings["volcengine.tos.accessKey"] &&
      settings["volcengine.tos.secretKey"] &&
      settings["volcengine.tos.region"] &&
      settings["volcengine.tos.bucket"]
  );
  const llmOk = Boolean(
    settings["volcengine.llm.apiKey"] && settings["volcengine.llm.model"] && settings["volcengine.llm.endpoint"]
  );
  return [
    { label: "豆包语音 ASR", ok: asrOk },
    { label: "TOS 对象存储", ok: tosOk },
    { label: "AI 校对整理", ok: llmOk },
  ];
}
