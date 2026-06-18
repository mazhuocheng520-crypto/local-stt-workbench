import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  FolderPlus,
  LayoutGrid,
  Lightbulb,
  List,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { HealthResponse, ProjectListItem, RecentTranscriptJob } from "@local-stt/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { Kbd, ModKey } from "@/components/kbd";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { useToast } from "@/lib/toast";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";
import { cn } from "@/lib/utils";
import { deleteProject, getHealth, listProjects, listRecentTranscriptJobs, listTrash } from "@/lib/api";
import { toErrorToast } from "@/lib/error-messages";
import { appTitle, formatDate, formatDuration, formatRelativeTime, formatTransportName, useDocumentTitle } from "./_shared";

type ProjectViewMode = "list" | "card";
type StatusFilter = "all" | "empty" | "running" | "done" | "failed";
type ProjectStatus = Exclude<StatusFilter, "all">;
type SortMode = "activity" | "name" | "files";
type OnboardingStep = {
  title: string;
  description: string;
  done: boolean;
  to?: string;
  actionLabel?: string;
};

const projectTips = [
  "先把专业词放进记忆中心，转写后的校对会轻松很多。",
  "长录音建议先用标准转写，重要内容再进入 AI 整理。",
  "在工作台里修改文本会自动沉淀到错词本。",
  "按 Ctrl/Command + K 可以快速搜索项目、词典和片段。",
] as const;

export function ProjectListPage() {
  useDocumentTitle(appTitle);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const location = useLocation();
  const [projectViewMode, setProjectViewMode] = useState<ProjectViewMode>(
    () => (safeReadStorage("projectList.viewMode") === "card" ? "card" : "list")
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("activity");
  const [searchQuery, setSearchQuery] = useState("");
  const [projectDeleteTarget, setProjectDeleteTarget] = useState<ProjectListItem | null>(null);
  const [projectDeleteConfirm, setProjectDeleteConfirm] = useState("");
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  const projectsQuery = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const recentJobsQuery = useQuery({ queryKey: ["recent-transcript-jobs"], queryFn: listRecentTranscriptJobs });
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: getHealth });
  const trashQuery = useQuery({ queryKey: ["trash"], queryFn: listTrash });

  const deleteMutation = useMutation({
    mutationFn: (project: ProjectListItem) => deleteProject(project.id),
    onSuccess: async (_result, project) => {
      setProjectDeleteTarget(null);
      setProjectDeleteConfirm("");
      toast({ tone: "success", message: `项目「${project.name}」已移入回收站，30 天内可恢复` });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["trash"] }),
        queryClient.invalidateQueries({ queryKey: ["recent-transcript-jobs"] }),
      ]);
    },
    onError: (error) => toast(toErrorToast(error, "删除项目失败，请稍后重试")),
  });

  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const recentJobs = useMemo(() => recentJobsQuery.data ?? [], [recentJobsQuery.data]);
  const latestRecentJob = recentJobs[0] ?? null;
  const visibleRecentJobs = latestRecentJob ? recentJobs.slice(1, 4) : recentJobs.slice(0, 3);
  const firstProject = projects[0] ?? null;
  const systemItems = buildSystemStatusItems(healthQuery.data);
  const incompleteItems = systemItems.filter((item) => !item.ok);
  const hasIncompleteSettings = healthQuery.isError || incompleteItems.length > 0;
  const configurationReady = healthQuery.isSuccess && !hasIncompleteSettings;
  const hasAnyMedia = projects.some((project) => (project.mediaCount ?? 0) > 0);
  const onboardingSteps = useMemo<OnboardingStep[]>(
    () => [
      {
        title: "配置语音识别 / 火山云盘 / AI 服务",
        description: "先把转写、火山云盘和 AI 整理接入信息连通，后面上传才不会卡住。",
        done: configurationReady,
        to: "/app/settings",
        actionLabel: "去设置",
      },
      {
        title: "创建第一个项目",
        description: "项目用来归档同一门课、一次访谈或一组会议录音。",
        done: projects.length > 0,
        to: "/app/projects/new",
        actionLabel: "新建项目",
      },
      {
        title: "上传录音或视频",
        description: "文件先进入本机项目目录；开始转写前会再次提示外部服务、费用和数据流向。",
        done: hasAnyMedia,
        to: firstProject ? `/app/projects/${firstProject.id}` : undefined,
        actionLabel: firstProject ? "上传文件" : undefined,
      },
      {
        title: "开始转写并进入工作台",
        description: "任务会出现在右侧最近转写；完成后进入工作台校对、整理和导出。",
        done: recentJobs.length > 0,
        to: latestRecentJob ? `/app/jobs/${latestRecentJob.id}` : firstProject ? `/app/projects/${firstProject.id}` : undefined,
        actionLabel: latestRecentJob ? "进入工作台" : firstProject ? "去项目里开始转写" : undefined,
      },
    ],
    [configurationReady, firstProject, hasAnyMedia, latestRecentJob, projects.length, recentJobs.length]
  );
  const onboardingComplete = onboardingSteps.every((step) => step.done);

  useEffect(() => {
    if (onboardingComplete) {
      safeWriteStorage("onboarding.completed", "true");
    }
  }, [onboardingComplete]);

  useEffect(() => {
    if (location.hash === "#setup") {
      setOnboardingDismissed(false);
    }
  }, [location.hash]);

  useEffect(() => {
    if (location.hash !== "#setup" || onboardingComplete || onboardingDismissed) {
      return;
    }

    window.requestAnimationFrame(() => {
      document.getElementById("setup")?.scrollIntoView({ block: "start" });
    });
  }, [location.hash, onboardingComplete, onboardingDismissed, projects.length]);

  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return projects
      .filter((project) => {
        const status = getProjectStatus(project);
        const matchesStatus =
          statusFilter === "all" ||
          (statusFilter === "empty" && status === "empty") ||
          (statusFilter === "running" && status === "running") ||
          (statusFilter === "done" && status === "done") ||
          (statusFilter === "failed" && status === "failed");
        const text = [project.name, project.description, project.projectType, project.speaker, project.latestMediaName]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return matchesStatus && (!query || text.includes(query));
      })
      .sort((a, b) => {
        if (sortMode === "name") {
          return a.name.localeCompare(b.name, "zh-CN");
        }
        if (sortMode === "files") {
          return (b.mediaCount ?? 0) - (a.mediaCount ?? 0);
        }
        return Date.parse(b.latestJobUpdatedAt ?? b.updatedAt) - Date.parse(a.latestJobUpdatedAt ?? a.updatedAt);
      });
  }, [projects, searchQuery, sortMode, statusFilter]);

  const changeProjectViewMode = (mode: ProjectViewMode) => {
    setProjectViewMode(mode);
    safeWriteStorage("projectList.viewMode", mode);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "工作区" }]}
        title="项目"
        description={projectsQuery.isLoading ? "正在加载你的本地项目" : `共 ${projects.length} 个项目，${filteredProjects.length} 个符合当前筛选`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/app/trash">
                <Trash2 className="h-4 w-4" />
                回收站
                {(trashQuery.data?.total ?? 0) > 0 && <Badge variant="secondary">{trashQuery.data?.total}</Badge>}
              </Link>
            </Button>
            {projects.length > 0 && (
              <div className="flex rounded-lg border border-border bg-card p-1 shadow-sm">
                <button
                  type="button"
                  className={cn(
                    "inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm transition-colors",
                    projectViewMode === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
                  )}
                  onClick={() => changeProjectViewMode("list")}
                >
                  <List className="h-4 w-4" />
                  列表
                </button>
                <button
                  type="button"
                  className={cn(
                    "inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm transition-colors",
                    projectViewMode === "card" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
                  )}
                  onClick={() => changeProjectViewMode("card")}
                >
                  <LayoutGrid className="h-4 w-4" />
                  卡片
                </button>
              </div>
            )}
          </>
        }
      />

      {!onboardingComplete && !onboardingDismissed && projects.length > 0 && (
        <OnboardingPanel steps={onboardingSteps} onDismiss={() => setOnboardingDismissed(true)} />
      )}

      <section className="panel p-3">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_160px_180px]">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm outline-none transition focus:ring-2 focus:ring-primary/40"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="搜索项目、主讲人、媒体文件"
            />
          </label>
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition focus:ring-2 focus:ring-primary/40"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
            aria-label="状态筛选"
          >
            <option value="all">全部状态</option>
            <option value="empty">未上传</option>
            <option value="running">处理中</option>
            <option value="done">已完成</option>
            <option value="failed">失败</option>
          </select>
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition focus:ring-2 focus:ring-primary/40"
            value={sortMode}
            onChange={(event) => setSortMode(event.target.value as SortMode)}
            aria-label="排序方式"
          >
            <option value="activity">最近活动</option>
            <option value="name">名称</option>
            <option value="files">文件数</option>
          </select>
        </div>
      </section>

      {hasIncompleteSettings && (
        <Link
          to="/app/settings"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-sm transition-colors hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            {healthQuery.isError
              ? "系统状态读取失败。点击前往设置。"
              : `部分配置未完成：${incompleteItems.map((item) => item.label).join("、")}。点击前往设置。`}
          </span>
        </Link>
      )}

      {latestRecentJob && <ContinueWorkCard job={latestRecentJob} />}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section>
          {projectsQuery.isLoading ? (
            <LoadingSkeleton variant={projectViewMode === "card" ? "card" : "list"} />
          ) : projectsQuery.isError ? (
            <ErrorPanel message="项目加载失败" onRetry={() => projectsQuery.refetch()} />
          ) : projects.length === 0 && !onboardingComplete && !onboardingDismissed ? (
            <FirstRunGuide
              steps={onboardingSteps}
              onDismiss={() => setOnboardingDismissed(true)}
            />
          ) : projects.length === 0 ? (
            <EmptyState
              icon={<FolderPlus className="h-5 w-5" />}
              title="还没有项目"
              description="创建一个项目，把同一组课程、访谈或会议录音放在一起处理。"
              action={
                <Button asChild>
                  <Link to="/app/projects/new">创建第一个项目</Link>
                </Button>
              }
              secondaryAction={<a href="#tips">查看使用提示</a>}
            />
          ) : filteredProjects.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title="没有匹配的项目"
              description="换一个关键词，或把状态筛选切回全部。"
              action={
                <Button type="button" variant="outline" onClick={() => setSearchQuery("")}>
                  清空搜索
                </Button>
              }
            />
          ) : projectViewMode === "card" ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredProjects.map((project) => (
                <ProjectOverviewCard
                  key={project.id}
                  project={project}
                  onDelete={(project) => {
                    setProjectDeleteTarget(project);
                    setProjectDeleteConfirm("");
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="grid border-b border-border bg-muted/40 px-5 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground lg:grid-cols-[minmax(0,1.3fr)_150px_150px_150px_auto]">
                <span>名称</span>
                <span className="hidden lg:block">类型</span>
                <span className="hidden lg:block">文件</span>
                <span className="hidden lg:block">最近活动</span>
                <span className="hidden text-right lg:block">操作</span>
              </div>
              {filteredProjects.map((project) => (
                <ProjectOverviewListRow
                  key={project.id}
                  project={project}
                  onDelete={(project) => {
                    setProjectDeleteTarget(project);
                    setProjectDeleteConfirm("");
                  }}
                />
              ))}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section className="panel overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">最近转写</h2>
                <p className="text-xs text-muted-foreground">继续工作之外的最近 3 条</p>
              </div>
              <Clock3 className="h-4 w-4 text-muted-foreground" />
            </div>
            {recentJobsQuery.isLoading ? (
              <LoadingSkeleton className="border-0 shadow-none" />
            ) : recentJobs.length === 0 ? (
              <p className="px-4 py-8 text-sm text-muted-foreground">上传音视频后，这里会显示最近任务。</p>
            ) : visibleRecentJobs.length === 0 ? (
              <p className="px-4 py-8 text-sm text-muted-foreground">没有更多最近任务。</p>
            ) : (
              <div className="divide-y divide-border">
                {visibleRecentJobs.map((job) => (
                  <RecentJobRow key={job.id} job={job} />
                ))}
              </div>
            )}
          </section>

          <section id="tips" className="panel p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Lightbulb className="h-4 w-4 text-amber-500" />
              使用提示
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              {projectTips[Math.abs(new Date().getDate()) % projectTips.length]}
            </p>
            <div className="mt-4 flex items-center gap-1 text-xs text-muted-foreground">
              <span>打开搜索：</span>
              <ModKey />
              <Kbd>K</Kbd>
            </div>
          </section>
        </aside>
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
    </div>
  );
}

function getOnboardingProgress(steps: OnboardingStep[]) {
  const completed = steps.filter((step) => step.done).length;
  return { completed, percent: Math.round((completed / steps.length) * 100) };
}

function FirstRunGuide({ steps, onDismiss }: { steps: OnboardingStep[]; onDismiss: () => void }) {
  const progress = getOnboardingProgress(steps);

  return (
    <section id="setup" className="flex min-h-[560px] items-center justify-center rounded-2xl border bg-card p-6 shadow-sm">
      <div className="w-full max-w-4xl">
        <p className="text-sm font-medium text-primary">第一次使用 · {progress.completed}/4</p>
        <h2 className="mt-2 text-3xl font-semibold">欢迎使用听课记</h2>
        <p className="mt-3 max-w-2xl text-base leading-7 text-muted-foreground">
          按下面 4 步走就能完成第一次转写。不会弄坏数据，后面每一步都可以返回重来。
        </p>
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress.percent}%` }} />
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          {steps.map((step, index) => (
            <div key={step.title} className="rounded-xl border bg-background p-4">
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold",
                    step.done ? "border-emerald-500 bg-emerald-500 text-white" : "border-primary/30 bg-primary/10 text-primary"
                  )}
                >
                  {step.done ? <CheckCircle2 className="h-5 w-5" /> : index + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{step.description}</p>
                  {!step.done && step.to && step.actionLabel && (
                    <Button asChild size="sm" variant="outline" className="mt-3">
                      <Link to={step.to}>{step.actionLabel}</Link>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to="/app/settings">立即配置</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/app/projects/new">先新建项目</Link>
          </Button>
          <Button type="button" size="lg" variant="ghost" onClick={onDismiss}>
            暂时隐藏
          </Button>
        </div>
      </div>
    </section>
  );
}

function OnboardingPanel({ steps, onDismiss }: { steps: OnboardingStep[]; onDismiss: () => void }) {
  const progress = getOnboardingProgress(steps);

  return (
    <section id="setup" className="rounded-xl border border-primary/20 bg-primary/5 p-5 shadow-sm dark:bg-primary/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-primary">第一次使用 · {progress.completed}/4</p>
          <h2 className="mt-1 text-lg font-semibold">按 4 步跑通第一次转写</h2>
          <p className="mt-1 text-sm text-muted-foreground">每一步完成后会自动打勾，全完成后这张卡会隐藏；暂时隐藏不会把它标记为完成。</p>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onDismiss} aria-label="关闭新手引导">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-background">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress.percent}%` }} />
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-4">
        {steps.map((step, index) => (
          <div key={step.title} className="rounded-lg border bg-card p-4">
            <div className="flex items-start gap-3">
              <span
                className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                  step.done ? "border-emerald-500 bg-emerald-500 text-white" : "border-border bg-muted text-muted-foreground"
                )}
              >
                {step.done ? <CheckCircle2 className="h-4 w-4" /> : index + 1}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{step.title}</h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{step.description}</p>
                {!step.done && step.to && step.actionLabel && (
                  <Button asChild size="sm" variant="outline" className="mt-3">
                    <Link to={step.to}>{step.actionLabel}</Link>
                  </Button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function RecentJobRow({ job }: { job: RecentTranscriptJob }) {
  const target = `/app/jobs/${job.id}`;
  return (
    <div className="grid gap-3 px-4 py-4 transition-colors hover:bg-accent/40 md:grid-cols-[1fr_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{job.projectName}</span>
          <span className="text-xs text-muted-foreground">/</span>
          <span className="truncate text-sm text-muted-foreground">{job.mediaName}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <JobStatusPill status={job.status} />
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

function ContinueWorkCard({ job }: { job: RecentTranscriptJob }) {
  const target = `/app/jobs/${job.id}`;
  const done = job.status === "succeeded";
  return (
    <section className="rounded-xl border bg-card px-5 py-4 shadow-sm">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">继续上次工作</Badge>
            <JobStatusPill status={job.status} />
            <span className="text-xs text-muted-foreground">更新于 {formatRelativeTime(job.updatedAt)}</span>
          </div>
          <h2 className="mt-2 truncate text-lg font-semibold">{job.mediaName}</h2>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            {job.projectName} · {job.durationSec === null ? "时长待解析" : formatDuration(job.durationSec)} · {formatTransportName(job.transport)}
          </p>
        </div>
        <Button asChild>
          <Link to={target}>{done ? "打开工作台" : "查看进度"}</Link>
        </Button>
      </div>
    </section>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4 backdrop-blur-sm" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg animate-scale-in rounded-xl border bg-card p-5 shadow-xl">
        <h2 className="text-lg font-semibold">确认删除项目「{project.name}」？</h2>
        {sameNameCount > 1 ? (
          <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            注意：你有 {sameNameCount} 个项目叫这个名字，请确认 ID 后 6 位是 {idSuffix}
          </div>
        ) : null}
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          此操作会一并删除：{mediaCount} 个媒体文件、{jobCount} 个转写记录、{revisionCount} 个 AI 整理稿。该操作不可恢复。
        </p>
        <div className="mt-3 grid gap-2 rounded-lg border bg-muted/20 p-3 text-sm">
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
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">项目 ID 后 6 位</span>
            <span className="font-mono">{idSuffix}</span>
          </div>
        </div>
        <label className="mt-4 block">
          <span className="text-sm font-medium">请输入完整项目名确认删除</span>
          <input
            className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition focus:ring-2 focus:ring-destructive/40"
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
            {busy ? "正在删除..." : "确认删除"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProjectOverviewCard({
  project,
  onDelete,
}: {
  project: ProjectListItem;
  onDelete: (project: ProjectListItem) => void;
}) {
  const action = getProjectAction(project);
  const status = getProjectStatus(project);
  const segmentPercent =
    project.segmentCount && project.segmentCount > 0
      ? Math.min(100, Math.round(((project.editedSegmentCount ?? 0) / project.segmentCount) * 100))
      : 0;

  return (
    <article
      className="rounded-xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-accent/30 hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            to={`/app/projects/${project.id}`}
            className="text-lg font-semibold tracking-normal hover:text-primary hover:underline"
          >
            {project.name}
          </Link>
          <div className="mt-3 flex flex-wrap gap-2">
            {project.projectType && <Badge variant="outline">{project.projectType}</Badge>}
            {project.speaker && <Badge variant="outline">主讲人：{project.speaker}</Badge>}
            <Badge variant="secondary">{project.mediaCount ?? 0} 个文件</Badge>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => {
            onDelete(project);
          }}
          aria-label="删除项目"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <p className="mt-3 line-clamp-2 text-sm leading-6 text-muted-foreground">{project.description || "暂无描述"}</p>

      <div className="mt-5 space-y-3 rounded-lg border bg-muted/20 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">最近状态</span>
          <ProjectStatusPill status={status} />
          {project.latestDurationSec !== null && project.latestDurationSec !== undefined && (
            <span className="text-xs text-muted-foreground">{formatDuration(project.latestDurationSec)}</span>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {project.latestMediaName ? `最近媒体：${project.latestMediaName}` : "还没有上传媒体"}
        </p>
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted-foreground">
            <span>校对进度</span>
            <span>{segmentPercent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-background">
            <div className="h-full rounded-full bg-primary" style={{ width: `${segmentPercent}%` }} />
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">更新于 {formatRelativeTime(project.latestJobUpdatedAt ?? project.updatedAt)}</span>
        <Button asChild size="sm">
          <Link to={action.to}>{action.label}</Link>
        </Button>
      </div>
    </article>
  );
}

function ProjectOverviewListRow({
  project,
  onDelete,
}: {
  project: ProjectListItem;
  onDelete: (project: ProjectListItem) => void;
}) {
  const action = getProjectAction(project);
  const status = getProjectStatus(project);

  return (
    <article
      className="grid gap-3 border-b border-border px-5 py-4 transition-colors last:border-b-0 hover:bg-accent/40 lg:grid-cols-[minmax(0,1.3fr)_150px_150px_150px_auto] lg:items-center"
    >
      <div className="min-w-0">
        <Link
          to={`/app/projects/${project.id}`}
          className="truncate font-medium hover:text-primary hover:underline"
        >
          {project.name}
        </Link>
        <p className="mt-1 truncate text-sm text-muted-foreground">{project.description || project.latestMediaName || "暂无描述"}</p>
      </div>
      <div className="hidden text-sm text-muted-foreground lg:block">
        {project.projectType || "未分类"}
        {project.speaker && <p className="mt-1 truncate text-xs">主讲人：{project.speaker}</p>}
      </div>
      <div className="hidden text-sm text-muted-foreground lg:block">
        {project.mediaCount ?? 0} 个文件
        {project.latestDurationSec !== null && project.latestDurationSec !== undefined && (
          <p className="mt-1 text-xs">{formatDuration(project.latestDurationSec)}</p>
        )}
      </div>
      <div className="hidden lg:block">
        <ProjectStatusPill status={status} />
        <p className="mt-2 text-xs text-muted-foreground">{formatRelativeTime(project.latestJobUpdatedAt ?? project.updatedAt)}</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button asChild size="sm">
          <Link to={action.to}>{action.label}</Link>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => {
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

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
      <h2 className="font-semibold text-destructive">{message}</h2>
      <p className="mt-2 text-sm text-muted-foreground">请确认后端服务正在运行，然后重试。</p>
      <Button type="button" variant="outline" className="mt-4" onClick={onRetry}>
        重试
      </Button>
    </div>
  );
}

function getProjectAction(project: ProjectListItem) {
  if ((project.mediaCount ?? 0) === 0) {
    return { label: "上传文件", to: `/app/projects/${project.id}` };
  }
  if (project.latestJobId && project.latestJobStatus === "succeeded" && (project.editedSegmentCount ?? 0) > 0) {
    return { label: "打开工作台", to: `/app/jobs/${project.latestJobId}` };
  }
  if (project.latestJobId && project.latestJobStatus === "succeeded") {
    return { label: "开始校对", to: `/app/jobs/${project.latestJobId}` };
  }
  if (project.latestJobId) {
    return { label: "查看进度", to: `/app/jobs/${project.latestJobId}` };
  }
  return { label: "查看项目", to: `/app/projects/${project.id}` };
}

function getProjectStatus(project: ProjectListItem): ProjectStatus {
  if ((project.mediaCount ?? 0) === 0) {
    return "empty";
  }
  if (project.latestJobStatus === "failed") {
    return "failed";
  }
  if (project.latestJobStatus === "running" || project.latestJobStatus === "pending") {
    return "running";
  }
  if (project.latestJobStatus === "succeeded") {
    return "done";
  }
  return "empty";
}

function ProjectStatusPill({ status }: { status: ProjectStatus }) {
  if (status === "done") {
    return <StatusPill tone="success">已完成</StatusPill>;
  }
  if (status === "failed") {
    return <StatusPill tone="danger">失败</StatusPill>;
  }
  if (status === "running") {
    return <StatusPill tone="warning">处理中</StatusPill>;
  }
  return <StatusPill tone="neutral">未上传</StatusPill>;
}

function JobStatusPill({ status }: { status: string }) {
  if (status === "succeeded") {
    return <StatusPill tone="success">已完成</StatusPill>;
  }
  if (status === "failed") {
    return <StatusPill tone="danger">失败</StatusPill>;
  }
  if (status === "running") {
    return <StatusPill tone="warning">转写中</StatusPill>;
  }
  return <StatusPill tone="neutral">等待中</StatusPill>;
}

function buildSystemStatusItems(health: HealthResponse | undefined) {
  if (!health) {
    return [];
  }

  return [
    { label: "本地数据库", ok: health.db === "ok" },
    { label: "音视频处理器 (FFmpeg)", ok: health.ffmpegAvailable },
    { label: "豆包语音识别 (ASR)", ok: health.asrConfigured },
    { label: "火山云盘 (TOS)", ok: health.tosConfigured },
  ];
}
