import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenText,
  CheckCircle2,
  Clock3,
  Database,
  FileAudio,
  FolderKanban,
  FolderPlus,
  HardDrive,
  Layers,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import type { HealthResponse, ProjectListItem, RecentTranscriptJob } from "@local-stt/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { cn } from "@/lib/utils";
import { getHealth, listProjects, listRecentTranscriptJobs } from "@/lib/api";
import { buildLandingBackendStatus } from "./landing-backend-status";
import { appTitle, formatDuration, formatRelativeTime, formatTransportName, useDocumentTitle } from "./_shared";

const navItems = [
  { label: "项目", to: "/app" },
  { label: "批量任务", to: "/app/batch-jobs" },
  { label: "词典", to: "/app/dictionaries" },
  { label: "设置", to: "/app/settings" },
] as const;

const quickActions = [
  {
    icon: Upload,
    tone: "bg-indigo-600 text-white",
    label: "上传音视频",
    title: "新录音进项目",
    text: "新建项目后上传音频或视频，自动进入转写流程。",
    to: "/app/projects/new",
    cta: "开始",
  },
  {
    icon: FolderKanban,
    tone: "bg-cyan-500 text-white",
    label: "继续处理",
    title: "回到最近工作",
    text: "继续上次转写、校对或 AI 整理任务。",
    to: "/app",
    cta: "打开",
  },
  {
    icon: BookOpenText,
    tone: "bg-amber-400 text-amber-950",
    label: "资料语境",
    title: "先整理术语",
    text: "把人名、地名、品牌词沉淀进词典和项目资料。",
    to: "/app/dictionaries",
    cta: "维护",
  },
] as const;

const systemHighlights = [
  { icon: HardDrive, label: "本地 SQLite", text: "项目数据留在本机" },
  { icon: Layers, label: "项目语境", text: "资料、术语、录音分组管理" },
  { icon: Sparkles, label: "AI 成稿", text: "摘要、提纲、复习笔记可导出" },
] as const;

const demoRecent = [
  {
    title: "农业访谈转写",
    tags: ["土地托管", "农业金融", "合作社"],
    duration: "57:54",
    time: "示例",
  },
  {
    title: "课程录音校对",
    tags: ["复习笔记", "术语", "重点"],
    duration: "33:47",
    time: "示例",
  },
  {
    title: "会议纪要整理",
    tags: ["摘要", "待办", "导出"],
    duration: "18:20",
    time: "示例",
  },
] as const;

type LandingRecentCard = {
  title: string;
  tags: readonly string[];
  duration: string;
  time: string;
  to?: string;
};

export function LandingPage() {
  useDocumentTitle(appTitle);
  const projectsQuery = useQuery({ queryKey: ["landing-projects"], queryFn: listProjects });
  const recentJobsQuery = useQuery({ queryKey: ["landing-recent-jobs"], queryFn: listRecentTranscriptJobs });
  const healthQuery = useQuery({ queryKey: ["landing-health"], queryFn: getHealth, retry: false });

  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const recentJobs = useMemo(() => recentJobsQuery.data ?? [], [recentJobsQuery.data]);
  const recentCards = useMemo(() => buildRecentCards(projects, recentJobs), [projects, recentJobs]);
  const configuredCount = countConfiguredSystems(healthQuery.data);
  const totalMinutes = Math.round(projects.reduce((total, project) => total + (project.latestDurationSec ?? 0), 0) / 60);
  const backendStatus = buildLandingBackendStatus({
    isError: healthQuery.isError,
    isFetching: healthQuery.isFetching,
    error: healthQuery.error,
  });

  return (
    <main className="min-h-screen overflow-hidden bg-[#f6f8fb] text-slate-950 dark:bg-zinc-950 dark:text-white">
      <header className="sticky top-0 z-30 border-b border-white/70 bg-white/[0.82] backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/80">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-slate-200 dark:bg-zinc-900 dark:ring-white/10">
              <img src="/marketing/brand-mark.png" alt="听课记" className="h-full w-full object-cover" />
            </span>
            <span className="truncate text-sm font-semibold sm:text-base">听课记</span>
          </Link>
          <nav className="hidden items-center gap-1 text-sm text-slate-600 md:flex dark:text-zinc-300">
            {navItems.map((item) => (
              <Link key={item.label} to={item.to} className="rounded-md px-3 py-2 transition-colors hover:bg-slate-100 hover:text-slate-950 dark:hover:bg-white/10 dark:hover:text-white">
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <ThemeSwitcher compact />
            <Button asChild size="sm" className="hidden h-10 bg-slate-950 hover:bg-slate-800 sm:inline-flex dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200">
              <Link to="/app">
                工作台
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden border-b border-slate-200/70 dark:border-white/10">
        <img
          src="/marketing/hero-workspace-v2.png"
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-left opacity-95 sm:object-center"
        />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,#f8fafc_0%,rgba(248,250,252,0.98)_34%,rgba(248,250,252,0.72)_56%,rgba(248,250,252,0.16)_100%)] dark:bg-[linear-gradient(90deg,#09090b_0%,rgba(9,9,11,0.95)_36%,rgba(9,9,11,0.70)_60%,rgba(9,9,11,0.22)_100%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(246,248,251,0)_0%,rgba(246,248,251,0.18)_66%,#f6f8fb_100%)] dark:bg-[linear-gradient(180deg,rgba(9,9,11,0)_0%,rgba(9,9,11,0.32)_66%,#09090b_100%)]" />

        <div className="relative mx-auto grid min-h-[620px] w-full max-w-7xl items-center gap-8 px-4 pb-28 pt-12 sm:px-6 lg:grid-cols-[minmax(0,0.9fr)_380px] lg:px-8 lg:pt-20">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/[0.86] px-3 py-1.5 text-sm text-slate-700 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/10 dark:text-zinc-200">
              <FileAudio className="h-4 w-4 text-cyan-600 dark:text-cyan-300" />
              本地录音转写工作台
            </div>
            <h1 className="mt-7 max-w-[36rem] text-[2.2rem] font-semibold leading-[1.08] tracking-normal text-slate-950 sm:text-5xl lg:text-[4rem] dark:text-white">
              把录音整理成可以直接使用的稿。
            </h1>
            <p className="mt-6 max-w-xl text-base leading-8 text-slate-600 sm:text-lg dark:text-zinc-300">
              上传课程、访谈或会议录音，转写、校对、术语沉淀和 AI 成稿都在同一个本地工作区完成。
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg" className="h-11 bg-indigo-600 hover:bg-indigo-700">
                <Link to="/app/projects/new">
                  <FolderPlus className="h-5 w-5" />
                  新建项目
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="h-11 border-white bg-white/[0.86] hover:bg-white dark:border-white/10 dark:bg-white/10">
                <Link to="/app">
                  打开工作台
                  <ArrowRight className="h-5 w-5" />
                </Link>
              </Button>
            </div>
            <div className="mt-7 flex flex-wrap gap-3 text-sm text-slate-600 dark:text-zinc-300">
              {["数据在本机", "项目分组", "词典增强", "AI 输出"].map((item) => (
                <span key={item} className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-300" />
                  {item}
                </span>
              ))}
            </div>
            {backendStatus ? (
              <div
                role="alert"
                className="mt-6 max-w-xl rounded-lg border border-amber-300 bg-amber-50/92 p-4 text-sm text-amber-950 shadow-sm backdrop-blur dark:border-amber-400/40 dark:bg-amber-950/35 dark:text-amber-100"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-300" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{backendStatus.title}</p>
                    <p className="mt-1 break-words leading-6">{backendStatus.detail}</p>
                    <p className="mt-1 leading-6 text-amber-800 dark:text-amber-100/80">{backendStatus.description}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={healthQuery.isFetching} onClick={() => void healthQuery.refetch()}>
                        {backendStatus.retryLabel}
                      </Button>
                      <Button asChild variant="secondary" size="sm">
                        <Link to="/app/settings">{backendStatus.settingsLabel}</Link>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <aside className="hidden rounded-lg border border-white/70 bg-white/[0.78] p-4 shadow-xl shadow-slate-900/5 backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.08] lg:block">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">今日工作区</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">项目、任务和配置状态</p>
              </div>
              <Badge variant={healthQuery.isError ? "destructive" : "secondary"}>
                {healthQuery.isError ? "后端不可用" : healthQuery.isSuccess ? `${configuredCount}/4 就绪` : "检查中"}
              </Badge>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2">
              <Metric label="项目" value={projectsQuery.isLoading ? "..." : String(projects.length)} />
              <Metric label="任务" value={recentJobsQuery.isLoading ? "..." : String(recentJobs.length)} />
              <Metric label="时长" value={formatMinutes(totalMinutes)} />
            </div>
            <div className="mt-4 rounded-lg border border-slate-200/70 bg-white/70 p-3 dark:border-white/10 dark:bg-white/5">
              <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">继续处理</p>
              <p className="mt-1 line-clamp-2 text-sm font-medium">
                {recentJobs[0]?.mediaName ?? projects[0]?.name ?? "先创建项目，再上传第一段录音"}
              </p>
              <Link to={recentJobs[0] ? `/app/jobs/${recentJobs[0].id}` : "/app/projects/new"} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-300">
                {recentJobs[0] ? "继续任务" : "开始创建"}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </aside>
        </div>
      </section>

      <section className="relative z-10 mx-auto -mt-16 grid w-full max-w-7xl gap-4 px-4 sm:px-6 md:grid-cols-3 lg:px-8">
        {quickActions.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.title}
              to={item.to}
              className="group rounded-lg border border-white/80 bg-white/[0.88] p-5 shadow-sm shadow-slate-900/5 backdrop-blur transition-all hover:-translate-y-0.5 hover:bg-white hover:shadow-lg dark:border-white/10 dark:bg-zinc-900/80 dark:hover:bg-zinc-900"
            >
              <div className="flex items-start justify-between gap-4">
                <span className={cn("flex h-11 w-11 items-center justify-center rounded-lg shadow-sm", item.tone)}>
                  <Icon className="h-5 w-5" />
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600 dark:bg-white/10 dark:text-zinc-300">{item.label}</span>
              </div>
              <h2 className="mt-5 text-lg font-semibold">{item.title}</h2>
              <p className="mt-2 min-h-[44px] text-sm leading-6 text-slate-600 dark:text-zinc-300">{item.text}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 group-hover:underline dark:text-indigo-300">
                {item.cta}
                <ArrowRight className="h-4 w-4" />
              </span>
            </Link>
          );
        })}
      </section>

      <section className="mx-auto grid w-full max-w-7xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-8">
        <div>
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-slate-500 dark:text-zinc-400">最近</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-normal">继续上次工作</h2>
            </div>
            <Link to="/app" className="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-300">
              查看全部
            </Link>
          </div>
          <div className="mt-5 grid gap-4 lg:grid-cols-3">
            {recentCards.map((card) => (
              <RecentCard key={card.title} card={card} />
            ))}
          </div>
        </div>

        <aside className="rounded-lg border border-slate-200/70 bg-white/80 p-5 shadow-sm dark:border-white/10 dark:bg-zinc-900/70">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-indigo-600 dark:text-indigo-300" />
            <h2 className="text-base font-semibold">本地能力</h2>
          </div>
          <div className="mt-4 space-y-3">
            {systemHighlights.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="flex items-start gap-3 rounded-lg border border-slate-100 bg-white p-3 dark:border-white/10 dark:bg-white/5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-indigo-600 dark:bg-white/10 dark:text-indigo-300">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-medium">{item.label}</p>
                    <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-zinc-400">{item.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
          <Link to="/app" className="mt-4 flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200 dark:hover:bg-white/10">
            <Search className="h-4 w-4" />
            进入工作台搜索
          </Link>
        </aside>
      </section>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200/70 bg-white/72 px-3 py-3 dark:border-white/10 dark:bg-white/5">
      <p className="text-lg font-semibold">{value}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{label}</p>
    </div>
  );
}

function RecentCard({ card }: { card: LandingRecentCard }) {
  const content = (
    <article className="h-full rounded-lg border border-slate-200/70 bg-white/82 p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-white hover:shadow-lg dark:border-white/10 dark:bg-zinc-900/70 dark:hover:bg-zinc-900">
      <div className="flex items-start justify-between gap-3">
        <h3 className="line-clamp-2 text-base font-semibold">{card.title}</h3>
        <FileAudio className="h-4 w-4 shrink-0 text-cyan-500" />
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {card.tags.map((tag) => (
          <span key={tag} className="rounded bg-slate-100 px-2 py-1 text-xs text-slate-600 dark:bg-white/10 dark:text-zinc-300">
            {tag}
          </span>
        ))}
      </div>
      <div className="mt-5 flex items-center justify-between gap-3 text-sm text-slate-500 dark:text-zinc-400">
        <span className="inline-flex items-center gap-1">
          <Clock3 className="h-4 w-4" />
          {card.duration}
        </span>
        <span>{card.time}</span>
      </div>
    </article>
  );

  return card.to ? <Link to={card.to}>{content}</Link> : content;
}

function buildRecentCards(projects: ProjectListItem[], jobs: RecentTranscriptJob[]): LandingRecentCard[] {
  const jobCards = jobs.slice(0, 3).map((job) => ({
    title: job.mediaName,
    tags: [job.projectName, formatTransportName(job.transport), formatJobStatus(job.status)],
    duration: job.durationSec === null ? "待解析" : formatDuration(job.durationSec),
    time: formatRelativeTime(job.updatedAt),
    to: `/app/jobs/${job.id}`,
  }));

  if (jobCards.length >= 3) {
    return jobCards;
  }

  const projectCards = projects
    .filter((project) => !jobCards.some((card) => card.title === project.latestMediaName))
    .slice(0, 3 - jobCards.length)
    .map((project) => ({
      title: project.name,
      tags: [project.projectType || "项目", `${project.mediaCount ?? 0} 个文件`, project.speaker || "本地资料"],
      duration: project.latestDurationSec ? formatDuration(project.latestDurationSec) : "未上传",
      time: formatRelativeTime(project.latestJobUpdatedAt ?? project.updatedAt),
      to: `/app/projects/${project.id}`,
    }));

  const cards = [...jobCards, ...projectCards];
  return cards.length > 0 ? cards : [...demoRecent];
}

function formatJobStatus(status: string) {
  if (status === "succeeded") return "已完成";
  if (status === "running") return "转写中";
  if (status === "failed") return "失败";
  if (status === "pending") return "等待中";
  return status;
}

function countConfiguredSystems(health: HealthResponse | undefined) {
  if (!health) return 0;
  return [health.db === "ok", health.ffmpegAvailable, health.asrConfigured, health.tosConfigured].filter(Boolean).length;
}

function formatMinutes(minutes: number) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "--";
  if (minutes >= 60) return `${(minutes / 60).toFixed(1)}h`;
  return `${minutes}m`;
}
