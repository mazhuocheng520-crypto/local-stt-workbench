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
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type Table } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import type {
  CreateDictEntryRequest,
  CreateDictionaryRequest,
  DictEntry,
  Dictionary,
  FrequentTerm,
  MediaFile,
  MediaStatus,
  ProjectAsset,
  TranscriptJob,
  ProjectListItem,
  ProjectTerm,
  RecentTranscriptJob,
  TranscriptRevision,
  TranscriptSegment,
  TranscriptRevisionDiffItem,
  TranscriptRevisionMode,
  TranscriptSummaryResult,
  TranscriptTransport,
} from "@local-stt/shared";
import { Link, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  BadgeCheck,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  Keyboard,
  LayoutGrid,
  List,
  Loader2,
  MessageSquareText,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  RotateCw,
  Upload,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  createProject,
  createDictionary,
  applyRevision,
  bulkProjectTermsToDictionary,
  batchReplaceJobTerm,
  bulkCreateDictionaryEntries,
  createFullRevision,
  createDictionaryEntry,
  createSegmentRevision,
  deleteDictionary,
  deleteDictionaryEntry,
  deleteProjectAsset,
  deleteProjectTerm,
  dryRunDictionaryEntries,
  dryRunImportDictionaryCsv,
  deleteProject,
  exportDictionaryCsv,
  exportJobFile,
  estimateJobRevision,
  getDictionary,
  getJob,
  getJobSegments,
  getFrequentTerms,
  getMedia,
  getProject,
  getPersonalMemory,
  getSettings,
  listProjectAssets,
  listProjectTerms,
  listRecentTranscriptJobs,
  listJobRevisions,
  importDictionaryCsv,
  listDictionaries,
  listDictionaryEntries,
  listProjects,
  saveSettings,
  savePersonalMemory,
  createProjectTerms,
  reextractProjectAsset,
  testAsrSettings,
  testLlmSettings,
  testTosSettings,
  transcribeMediaWithDictionaries,
  updateDictionary,
  updateDictionaryEntry,
  updateProjectTerm,
  updateRevisionDiff,
  updateSegment,
  uploadMedia,
  uploadProjectAsset,
  type DictionaryImportDryRun,
} from "@/lib/api";
import { toUserErrorMessage } from "@/lib/error-messages";

const flashMaxDurationSec = 90 * 60;
const flashMaxBytes = 80 * 1024 * 1024;
const flashTooltip = "极速转写返回更快，仅支持 ≤90分钟 且 ≤80MB 的 MP3；重要内容建议使用标准转写。";
const appTitle = "录音转写工作台";
const professionalWordLimit = 5000;
const professionalWordMaxLength = 10;
const professionalWordPunctuationPattern = /[\p{P}\p{S}]/u;
const suggestedDictionaryCategories = ["农资品牌词", "玉米品种词", "农药肥料词", "人名地名", "直播口头词"];
const personalMemorySections = [
  { key: "who", title: "我是谁 / 公司是谁", heading: "我是谁" },
  { key: "business", title: "我的业务领域", heading: "业务领域" },
  { key: "products", title: "常用产品 / 品种 / 品牌", heading: "常用产品、品种、品牌" },
  { key: "customers", title: "常见客户 / 地区", heading: "常见客户和地区" },
  { key: "style", title: "AI 整理时要注意的表达习惯", heading: "表达习惯" },
  { key: "protected", title: "不要乱改的词", heading: "不要乱改的词" },
  { key: "free", title: "自由补充", heading: "自由补充" },
] as const;
type PersonalMemorySectionKey = (typeof personalMemorySections)[number]["key"];
type PersonalMemoryForm = Record<PersonalMemorySectionKey, string>;

function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

function toFirstUserErrorMessage(errors: unknown[], fallback = "") {
  const first = errors.find(Boolean);
  return first ? toUserErrorMessage(first, fallback || "操作失败，请稍后重试") : fallback;
}

const RevisionCompareView = lazy(() =>
  import("@/components/revision-ui").then((module) => ({ default: module.RevisionCompareView }))
);
const RevisionEstimateDialog = lazy(() =>
  import("@/components/revision-ui").then((module) => ({ default: module.RevisionEstimateDialog }))
);

type SettingField = {
  key: string;
  label: string;
  secret?: boolean;
  checkbox?: boolean;
  help?: string;
  placeholder?: string;
};

type SettingGroup = {
  title: string;
  test?: "asr" | "tos" | "llm";
  fields: SettingField[];
};

const settingGroups: SettingGroup[] = [
  {
    title: "AI 大模型",
    test: "llm" as const,
    fields: [
      { key: "llm.active", label: "大模型服务商（LLM Provider）", placeholder: "volcengine" },
      { key: "volcengine.llm.apiKey", label: "API 密钥（API Key）", secret: true },
      {
        key: "volcengine.llm.model",
        label: "模型代码（Model）",
        placeholder: "doubao-seed-1-6-251015",
        help: "短稿可用 doubao-seed-1-6-flash-250828，更快更便宜。",
      },
      {
        key: "volcengine.llm.endpoint",
        label: "接口地址（Endpoint）",
        placeholder: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
      },
      {
        key: "volcengine.llm.thinkingEnabled",
        label: "启用深度思考",
        checkbox: true,
        help: "校对默认不需要深度思考，关闭更省 token。",
      },
    ],
  },
  {
    title: "豆包 ASR · 通用凭证",
    test: "asr" as const,
    fields: [
      { key: "volcengine.asr.appId", label: "应用 ID（App ID）", secret: true },
      { key: "volcengine.asr.appKey", label: "应用密钥（App Key）", secret: true },
      { key: "volcengine.asr.accessKey", label: "访问密钥（Access Key）", secret: true },
      { key: "volcengine.asr.resourceId", label: "资源 ID（Resource ID）" },
      { key: "volcengine.asr.engineType", label: "引擎类型（Engine Type）" },
    ],
  },
  {
    title: "豆包 ASR · 新版 API Key",
    fields: [
      {
        key: "volcengine.asr.flashApiKey",
        label: "极速版 API 密钥（X-Api-Key）",
        secret: true,
        help: "新版控制台 API Key。填写后标准转写和极速转写都会优先使用它。",
      },
    ],
  },
  {
    title: "TOS 对象存储",
    test: "tos" as const,
    fields: [
      { key: "volcengine.tos.accessKey", label: "访问密钥（Access Key）", secret: true },
      { key: "volcengine.tos.secretKey", label: "访问密钥 Secret（Secret Key）", secret: true },
      { key: "volcengine.tos.region", label: "地域（Region）" },
      { key: "volcengine.tos.bucket", label: "存储桶名称（Bucket）" },
      { key: "volcengine.tos.endpoint", label: "访问域名（Endpoint）", placeholder: "留空使用 tos-{region}.volces.com" },
    ],
  },
];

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
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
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
  const uploadTarget = projects[0]?.id ? `/projects/${projects[0].id}` : "/projects/new";
  const settings = settingsQuery.data?.settings ?? {};
  const systemItems = buildSystemStatusItems(settings);
  const hasIncompleteSettings = systemItems.some((item) => !item.ok);

  const changeProjectViewMode = (mode: "list" | "card") => {
    setProjectViewMode(mode);
    localStorage.setItem("projectList.viewMode", mode);
  };

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#f6f8fb] text-slate-950">
      <header className="border-b border-slate-200 bg-white/95">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-6 py-4">
          <Link to="/" className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-950 text-sm font-semibold text-white">
              听
            </span>
            <span className="text-lg font-semibold tracking-normal">听课记</span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm text-slate-600 md:flex">
            <a href="#features" className="hover:text-slate-950">
              产品能力
            </a>
            <a href="#pricing" className="hover:text-slate-950">
              价格
            </a>
            <a href="#workspace" className="hover:text-slate-950">
              工作台
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" className="hidden border-slate-300 bg-white sm:inline-flex">
              <Link to="/settings">
                <Settings className="mr-2 h-4 w-4" />
                设置
              </Link>
            </Button>
          <Button
            type="button"
            className="hidden bg-slate-950 text-white hover:bg-slate-800 sm:inline-flex"
            onClick={() => setInviteDialogOpen(true)}
          >
            申请内测
          </Button>
          </div>
        </div>
      </header>

      <section className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-10 px-6 py-12 lg:grid-cols-[minmax(0,1fr)_520px] lg:items-center lg:py-16">
        <div className="min-w-0 lg:max-w-none" style={{ width: "min(100%, calc(100vw - 48px))" }}>
          <div className="inline-flex items-center gap-2 rounded-md border border-cyan-200 bg-cyan-50 px-3 py-1 text-sm font-medium text-cyan-900">
            <BadgeCheck className="h-4 w-4" />
            内测开放，注册送 500 分钟
          </div>
          <h1 className="mt-6 text-3xl font-semibold leading-tight tracking-normal text-slate-950 sm:hidden">
            把老师讲过的话，
            <br />
            完整留下来
          </h1>
          <h1 className="mt-6 hidden max-w-3xl text-5xl font-semibold leading-tight tracking-normal text-slate-950 sm:block lg:text-6xl">
            把老师讲过的话，完整留下来
          </h1>
          <p className="mt-5 text-lg leading-8 text-slate-600 sm:hidden">
            网课、课程、培训录音，先转成保真逐字稿；原话、语气和上下文都留下，再用 AI 整理重点。
          </p>
          <p className="mt-5 hidden max-w-2xl text-lg leading-8 text-slate-600 sm:block">
            网课、课程、培训、会议录音，转成可校对、可整理、可导出的保真逐字稿。先保留原话、语气和上下文，再用 AI 帮你整理重点。
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button
              type="button"
              size="lg"
              className="h-12 bg-[#ff7a1a] px-6 text-base text-white shadow-sm hover:bg-[#ef6f15]"
              onClick={() => setInviteDialogOpen(true)}
            >
              申请内测邀请码
              <ArrowRight className="ml-2 h-5 w-5" />
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 border-slate-300 bg-white px-6 text-base">
              <a href="#workspace">进入当前工作台</a>
            </Button>
          </div>
          <div className="mt-8 grid max-w-2xl gap-3 sm:grid-cols-3">
            <CommercialMetric label="内测额度" value="500 分钟" />
            <CommercialMetric label="扣费方式" value="按分钟" />
            <CommercialMetric label="资料保留" value="半年" />
          </div>
        </div>

        <div
          className="hidden min-w-0 rounded-lg border border-slate-200 bg-white p-3 shadow-2xl shadow-slate-200/80 sm:block lg:max-w-none"
          style={{ width: "min(100%, calc(100vw - 48px))" }}
        >
          <div className="min-w-0 overflow-hidden rounded-md bg-slate-950 p-4 text-white">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <p className="text-sm text-cyan-200">听课记工作台</p>
                <h2 className="mt-1 text-xl font-semibold">课程逐字稿保真转写</h2>
              </div>
              <Badge className="bg-cyan-400 text-slate-950 hover:bg-cyan-400">正在转写</Badge>
            </div>
            <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-[170px_minmax(0,1fr)]">
              <div className="rounded-md bg-white/8 p-3">
                <p className="text-xs text-slate-300">剩余分钟</p>
                <p className="mt-1 text-3xl font-semibold">486</p>
                <div className="mt-4 h-2 rounded-full bg-white/10">
                  <div className="h-2 w-4/5 rounded-full bg-cyan-300" />
                </div>
                <div className="mt-5 space-y-2 text-xs text-slate-300">
                  <div className="flex items-center justify-between">
                    <span>本次课程</span>
                    <span>68 分钟</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>导出格式</span>
                    <span>MD / TXT</span>
                  </div>
                </div>
              </div>
              <div className="min-w-0 rounded-md bg-white p-4 text-slate-950">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-500">转写片段 12:36 - 13:48</p>
                    <p className="mt-1 text-sm font-semibold">老师原话逐字保留</p>
                  </div>
                  <MessageSquareText className="h-5 w-5 text-cyan-600" />
                </div>
                <div className="mt-4 space-y-3 text-sm leading-6 text-slate-700">
                  <p className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    “这个地方大家先不要急着背，先听我把逻辑讲完。你理解了以后，后面做题就会快很多。”
                  </p>
                  <p className="rounded-md border border-cyan-200 bg-cyan-50 p-3 text-cyan-950">
                    AI 整理：本段强调先理解逻辑，再记忆知识点。适合整理到课程重点。
                  </p>
                </div>
                <div className="mt-4 grid grid-cols-12 gap-1">
                  {Array.from({ length: 24 }).map((_, index) => (
                    <span
                      key={index}
                      className="rounded-sm bg-cyan-500"
                      style={{ height: `${12 + ((index * 7) % 26)}px` }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-xl shadow-slate-200/70 sm:hidden">
          <div className="rounded-md bg-slate-950 p-4 text-white">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm text-cyan-200">听课记工作台</p>
                <h2 className="mt-1 text-lg font-semibold">课程逐字稿</h2>
              </div>
              <Badge className="hidden bg-cyan-400 text-slate-950 hover:bg-cyan-400 xs:inline-flex">转写中</Badge>
            </div>
            <div className="mt-5 rounded-md bg-white p-4 text-slate-950">
              <p className="text-xs font-medium text-slate-500">转写片段 12:36 - 13:48</p>
              <p className="mt-2 text-sm font-semibold">老师原话逐字保留</p>
              <p className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-700">
                “先听我把逻辑讲完，理解以后，后面做题会快很多。”
              </p>
            </div>
            <div className="mt-4 grid grid-cols-12 gap-1">
              {Array.from({ length: 24 }).map((_, index) => (
                <span
                  key={index}
                  className="rounded-sm bg-cyan-400"
                  style={{ height: `${10 + ((index * 5) % 22)}px` }}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="border-y border-slate-200 bg-white">
        <div className="mx-auto grid w-full max-w-7xl gap-4 px-6 py-8 md:grid-cols-4">
          <ScenarioCard icon={<FileText className="h-5 w-5" />} title="保真逐字稿" text="优先留下老师原话、停顿和上下文，不先替你改写成摘要。" />
          <ScenarioCard icon={<Volume2 className="h-5 w-5" />} title="边听边校对" text="按片段回听、改字、补术语，适合课程和长录音慢慢打磨。" />
          <ScenarioCard icon={<Sparkles className="h-5 w-5" />} title="再做 AI 整理" text="逐字稿确认后，再生成重点、提纲、复习笔记和导出稿。" />
          <ScenarioCard icon={<ShieldCheck className="h-5 w-5" />} title="人工开通额度" text="内测阶段人工收款加分钟，先把真实付费用起来。" />
        </div>
      </section>

      <section id="pricing" className="mx-auto w-full max-w-7xl px-6 py-12">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="text-sm font-medium text-cyan-700">按分钟购买，不绑复杂月费</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-normal text-slate-950">先用内测额度跑通课程场景</h2>
          </div>
          <Button type="button" variant="outline" className="w-fit border-slate-300 bg-white" onClick={() => setInviteDialogOpen(true)}>
            联系开通额度
          </Button>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <PricingPlan title="内测体验" price="500 分钟" note="邀请码开通" items={["适合先试 3-5 节课程", "可导出 Markdown / TXT", "人工开通，暂不自动支付"]} featured />
          <PricingPlan title="标准包" price="1000 分钟" note="129 元" items={["适合个人学习和课程复盘", "按实际音频分钟扣除", "分钟长期有效"]} />
          <PricingPlan title="专业包" price="5000 分钟" note="499 元" items={["适合培训、课程团队", "统一平台 ASR 和 AI 配置", "需要时人工加量"]} />
        </div>
      </section>

      <section id="workspace" className="bg-white">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-10">
          <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-cyan-700">当前可用工作台</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-normal">继续处理你的录音项目</h2>
              <p className="mt-2 text-sm text-slate-600">M6 只改首页和商业表达，原来的上传、转写、校对、导出入口仍在这里。</p>
            </div>
            <div className="flex gap-2">
              <Button asChild variant="outline" className="border-slate-300 bg-white">
                <Link to="/dictionaries">
                  <BookOpen className="mr-2 h-4 w-4" />
                  记忆
                </Link>
              </Button>
              <Button asChild className="bg-slate-950 text-white hover:bg-slate-800">
                <Link to="/projects/new">
                  <Plus className="mr-2 h-4 w-4" />
                  新建项目
                </Link>
              </Button>
            </div>
          </div>

          {projectsQuery.isLoading && <p className="text-sm text-slate-500">正在加载项目...</p>}
          {projectsQuery.isError && <p className="text-sm text-destructive">项目加载失败</p>}

          <section className="grid gap-4 md:grid-cols-4">
            <QuickEntryCard
              title="上传音视频"
              description={projects.length > 0 ? "进入最近项目上传文件" : "先创建项目再上传文件"}
              icon={<Upload className="h-5 w-5" />}
              to={uploadTarget}
            />
            <QuickEntryCard
              title="新建项目"
              description="为一组课程或录音建档"
              icon={<Plus className="h-5 w-5" />}
              to="/projects/new"
            />
            <QuickEntryCard
              title="查看历史"
              description="查看最近转写和项目列表"
              icon={<Clock3 className="h-5 w-5" />}
              to="#recent"
            />
            <QuickEntryCard
              title="记忆词库"
              description="维护专业词和个人记忆"
              icon={<BookOpen className="h-5 w-5" />}
              to="/dictionaries"
            />
          </section>

          <section className={cn("grid gap-4", hasIncompleteSettings && "lg:grid-cols-[minmax(0,1fr)_320px]")}>
            <div id="recent" className="rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-lg font-medium">最近转写</h2>
                  <p className="text-xs text-slate-500">跨项目显示最近 3 条任务</p>
                </div>
                <a href="#projects" className="text-sm text-slate-500 hover:text-slate-950">
                  查看全部
                </a>
              </div>
              {recentJobsQuery.isLoading ? (
                <p className="p-5 text-sm text-slate-500">正在加载最近转写...</p>
              ) : recentJobs.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">暂无转写记录。上传音视频后这里会显示最新任务。</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {visibleRecentJobs.map((job) => (
                    <RecentJobRow key={job.id} job={job} />
                  ))}
                </div>
              )}
            </div>

            {hasIncompleteSettings && (
              <Link to="/settings" className="rounded-lg border border-slate-200 bg-white p-5 transition-colors hover:bg-slate-50">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-medium">系统状态</h2>
                    <p className="mt-1 text-xs text-slate-500">检查 ASR、TOS、AI 配置</p>
                  </div>
                  <Settings className="h-5 w-5 text-slate-500" />
                </div>
                <div className="mt-4 space-y-3">
                  {systemItems.map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                      <span>{item.label}</span>
                      <span className={cn("inline-flex items-center gap-1 text-xs", item.ok ? "text-green-700" : "text-slate-500")}>
                        <span className={cn("h-2 w-2 rounded-full", item.ok ? "bg-green-600" : "bg-slate-400")} />
                        {item.ok ? "已配置" : "未完整"}
                      </span>
                    </div>
                  ))}
                </div>
              </Link>
            )}
          </section>

          {projects.length === 0 && !projectsQuery.isLoading && (
            <section className="rounded-lg border border-dashed border-slate-300 p-8 text-center">
              <h2 className="text-lg font-medium">还没有项目</h2>
              <p className="mt-2 text-sm text-slate-500">先创建一个项目，再上传课程或录课视频。</p>
              <Button asChild className="mt-5 bg-slate-950 text-white hover:bg-slate-800">
                <Link to="/projects/new">创建第一个项目</Link>
              </Button>
            </section>
          )}

          <section id="projects" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium">项目列表</h2>
                <p className="text-sm text-slate-500">列表模式适合项目多的时候快速扫一遍。</p>
              </div>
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
            </div>
            {projectViewMode === "card" ? (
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
            )}
          </section>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-slate-950 px-6 py-8 text-white">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-lg font-semibold">听课记</p>
            <p className="mt-1 text-sm text-slate-400">先留下原话，再整理成知识。</p>
          </div>
          <Button type="button" className="w-fit bg-white text-slate-950 hover:bg-slate-100" onClick={() => setInviteDialogOpen(true)}>
            申请邀请码
          </Button>
        </div>
      </footer>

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
      {inviteDialogOpen && <InviteDialog onClose={() => setInviteDialogOpen(false)} />}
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

function CommercialMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-slate-950">{value}</p>
    </div>
  );
}

function ScenarioCard({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="flex h-10 w-10 items-center justify-center rounded-md bg-cyan-50 text-cyan-700">{icon}</div>
      <h3 className="mt-4 text-base font-semibold text-slate-950">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-slate-600">{text}</p>
    </div>
  );
}

function PricingPlan({
  title,
  price,
  note,
  items,
  featured,
}: {
  title: string;
  price: string;
  note: string;
  items: string[];
  featured?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border bg-white p-6 shadow-sm",
        featured ? "border-cyan-300 ring-1 ring-cyan-200" : "border-slate-200"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
          <p className="mt-1 text-sm text-slate-500">{note}</p>
        </div>
        {featured && <Badge className="bg-cyan-100 text-cyan-900 hover:bg-cyan-100">推荐试用</Badge>}
      </div>
      <p className="mt-5 text-3xl font-semibold text-slate-950">{price}</p>
      <div className="mt-5 space-y-3">
        {items.map((item) => (
          <div key={item} className="flex gap-2 text-sm leading-6 text-slate-600">
            <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-cyan-600" />
            <span>{item}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex h-11 w-11 items-center justify-center rounded-md bg-cyan-50 text-cyan-700">
          <BadgeCheck className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-semibold tracking-normal text-slate-950">申请听课记内测邀请码</h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          当前版本先采用人工开通。联系运营人员获取邀请码，开通后默认赠送 500 分钟转写额度。
        </p>
        <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          <p className="font-medium text-slate-950">M7 会接入：</p>
          <p className="mt-1">邀请码注册、用户数据隔离、手机号登录入口。</p>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" className="border-slate-300 bg-white" onClick={onClose}>
            先看看
          </Button>
          <Button type="button" className="bg-slate-950 text-white hover:bg-slate-800" onClick={onClose}>
            我知道了
          </Button>
        </div>
      </div>
    </div>
  );
}

function QuickEntryCard({
  title,
  description,
  icon,
  to,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="rounded-lg border bg-card p-5 transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-primary">{icon}</div>
      <h2 className="mt-4 text-lg font-medium">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </Link>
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

function SimpleConfirmDialog({
  title,
  description,
  busy,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  busy: boolean;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={busy}>
            {busy ? "删除中..." : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function StrongNumberConfirmDialog({
  count,
  value,
  busy,
  onValueChange,
  onCancel,
  onConfirm,
}: {
  count: number;
  value: string;
  busy: boolean;
  onValueChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const canConfirm = value.trim() === String(count) && count > 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">确认批量删除 {count} 个词？</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">请输入数字 {count} 才能确认。删除后这些词不会再作为热词参考。</p>
        <input
          className="mt-4 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={String(count)}
        />
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={!canConfirm || busy}>
            {busy ? "删除中..." : "确认批量删除"}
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

export function NewProjectPage() {
  useDocumentTitle(`新建项目 · ${appTitle}`);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [description, setDescription] = useState("");
  const [projectType, setProjectType] = useState("");
  const [speaker, setSpeaker] = useState("");

  const createMutation = useMutation({
    mutationFn: createProject,
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      navigate(`/projects/${project.id}`);
    },
  });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-6 py-8">
      <header className="border-b pb-5">
        <Link to="/" className="text-sm text-muted-foreground hover:underline">
          返回项目列表
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-normal">新建项目</h1>
      </header>

      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmedName = name.trim();
          if (!trimmedName) {
            setNameError("请填写项目名称");
            return;
          }
          setNameError("");
          createMutation.mutate({
            name: trimmedName,
            description: description.trim() || undefined,
            projectType: projectType.trim() || undefined,
            speaker: speaker.trim() || undefined,
          });
        }}
      >
        <label className="block">
          <span className="text-sm font-medium">项目名称</span>
          <input
            className={cn(
              "mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring",
              nameError && "border-destructive focus:ring-destructive"
            )}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (nameError) {
                setNameError("");
              }
            }}
            placeholder="例如：五月课程录音整理"
            aria-invalid={Boolean(nameError)}
          />
          {nameError && <p className="mt-2 text-sm text-destructive">请填写项目名称</p>}
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">项目类型</span>
            <input
              className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              value={projectType}
              onChange={(event) => setProjectType(event.target.value)}
              placeholder="例如：课程、直播复盘、会议、访谈"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">主讲人</span>
            <input
              className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              value={speaker}
              onChange={(event) => setSpeaker(event.target.value)}
              placeholder="例如：王老师、马卓成"
            />
          </label>
        </div>
        <label className="block">
          <span className="text-sm font-medium">项目描述</span>
          <textarea
            className="mt-2 min-h-28 w-full rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="可选，记录课程主题、讲师、用途等信息"
          />
        </label>
        {createMutation.isError && (
          <p className="text-sm text-destructive">{toUserErrorMessage(createMutation.error, "创建项目失败，请稍后重试")}</p>
        )}
        <div className="flex gap-3">
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "正在创建..." : "创建项目"}
          </Button>
          <Button type="button" variant="outline" onClick={() => navigate("/")}>
            返回
          </Button>
        </div>
      </form>
    </main>
  );
}

export function SettingsPage() {
  useDocumentTitle(`设置 · ${appTitle}`);
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const [form, setForm] = useState<Record<string, string>>({});
  const [testMessage, setTestMessage] = useState("");

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => saveSettings(form),
    onSuccess: async (data) => {
      setForm(data.settings);
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      setTestMessage("设置已保存");
    },
  });

  const asrTestMutation = useMutation({
    mutationFn: testAsrSettings,
    onSuccess: (result) => setTestMessage(result.message ?? (result.ok ? "ASR 测试成功" : "ASR 测试失败")),
    onError: (error) => setTestMessage(toUserErrorMessage(error, "ASR 测试失败")),
  });

  const tosTestMutation = useMutation({
    mutationFn: testTosSettings,
    onSuccess: (result) => setTestMessage(result.message ?? (result.ok ? "TOS 测试成功" : "TOS 测试失败")),
    onError: (error) => setTestMessage(toUserErrorMessage(error, "TOS 测试失败")),
  });

  const llmTestMutation = useMutation({
    mutationFn: testLlmSettings,
    onSuccess: (result) => setTestMessage(result.message ?? (result.ok ? "AI 大模型测试成功" : "AI 大模型测试失败")),
    onError: (error) => setTestMessage(toUserErrorMessage(error, "AI 大模型测试失败")),
  });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-6 px-6 py-8">
      <header className="flex items-start justify-between gap-4 border-b pb-5">
        <div>
          <Link to="/" className="text-sm text-muted-foreground hover:underline">
            返回项目列表
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-normal">设置</h1>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => window.dispatchEvent(new CustomEvent("open-history"))}>
            操作历史
          </Button>
          <Button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? "保存中..." : "保存"}
          </Button>
        </div>
      </header>

      {settingsQuery.isLoading && <p className="text-sm text-muted-foreground">正在加载设置...</p>}
      {settingsQuery.isError && <p className="text-sm text-destructive">设置加载失败</p>}

      {settingGroups.map((group) => (
        <section key={group.title} className="rounded-lg border">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
            <h2 className="text-lg font-medium">{group.title}</h2>
            {group.test === "asr" && (
              <Button
                type="button"
                variant="outline"
                disabled={asrTestMutation.isPending}
                onClick={() => asrTestMutation.mutate()}
              >
                {asrTestMutation.isPending ? "测试中..." : "测试连接"}
              </Button>
            )}
            {group.test === "tos" && (
              <Button
                type="button"
                variant="outline"
                disabled={tosTestMutation.isPending}
                onClick={() => tosTestMutation.mutate()}
              >
                {tosTestMutation.isPending ? "测试中..." : "测试连接"}
              </Button>
            )}
            {group.test === "llm" && (
              <Button
                type="button"
                variant="outline"
                disabled={llmTestMutation.isPending}
                onClick={() => llmTestMutation.mutate()}
              >
                {llmTestMutation.isPending ? "测试中..." : "测试连接"}
              </Button>
            )}
          </div>
          <div className="grid gap-4 p-5 md:grid-cols-2">
            {group.fields.map((field) => (
              <div key={field.key} className="block">
                <span className="text-sm font-medium">{field.label}</span>
                {field.secret ? (
                  <SecretInput
                    value={form[field.key] ?? ""}
                    placeholder={field.placeholder}
                    onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))}
                  />
                ) : field.checkbox ? (
                  <label className="mt-3 flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={(form[field.key] ?? "false") === "true"}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, [field.key]: event.target.checked ? "true" : "false" }))
                      }
                    />
                    开启
                  </label>
                ) : (
                  <input
                    className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                    value={form[field.key] ?? ""}
                    placeholder={field.placeholder}
                    onChange={(event) => setForm((current) => ({ ...current, [field.key]: event.target.value }))}
                  />
                )}
                {field.help && <p className="mt-1 text-xs text-muted-foreground">{field.help}</p>}
              </div>
            ))}
          </div>
        </section>
      ))}

      {(testMessage || saveMutation.isError) && (
        <p className={saveMutation.isError ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {saveMutation.isError ? toUserErrorMessage(saveMutation.error, "设置保存失败，请稍后重试") : testMessage}
        </p>
      )}
    </main>
  );
}

function SecretInput({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="mt-2 flex h-10 items-center rounded-md border focus-within:ring-2 focus-within:ring-ring">
      <input
        className="h-full min-w-0 flex-1 rounded-l-md px-3 text-sm outline-none"
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-9 w-9"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? "隐藏" : "显示"}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
    </div>
  );
}

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [expandedMediaId, setExpandedMediaId] = useState<string | null>(null);
  const [projectTab, setProjectTab] = useState<"media" | "assets">("media");

  const projectQuery = useQuery({
    queryKey: ["project", id],
    queryFn: () => getProject(id!),
    enabled: Boolean(id),
  });
  useDocumentTitle(projectQuery.data ? `${projectQuery.data.name} · ${appTitle}` : `项目详情 · ${appTitle}`);

  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const dictionariesQuery = useQuery({ queryKey: ["dictionaries"], queryFn: () => listDictionaries() });
  const projectTermsQuery = useQuery({
    queryKey: ["project", id, "terms", "enabled-count"],
    queryFn: () => listProjectTerms(id!, { enabled: true, size: 1 }),
    enabled: Boolean(id),
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadMedia(id!, file, setUploadProgress),
    onSuccess: async () => {
      setUploadProgress(null);
      await queryClient.invalidateQueries({ queryKey: ["project", id] });
    },
    onError: () => setUploadProgress(null),
  });

  const mediaFiles = projectQuery.data?.mediaFiles ?? [];
  const standardReady = isStandardConfigured(settingsQuery.data?.settings ?? {});
  const referenceDictionaries = useMemo(
    () => (dictionariesQuery.data ?? []).filter((dictionary) => dictionary.scope === "global" && dictionary.enabled),
    [dictionariesQuery.data]
  );
  const projectTermCount = projectTermsQuery.data?.total ?? 0;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col gap-3 border-b pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Link to="/" className="text-sm text-muted-foreground hover:underline">
            返回项目列表
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-normal">{projectQuery.data?.name ?? "项目详情"}</h1>
          {(projectQuery.data?.projectType || projectQuery.data?.speaker) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {projectQuery.data.projectType && <Badge variant="outline">{projectQuery.data.projectType}</Badge>}
              {projectQuery.data.speaker && <Badge variant="outline">主讲人：{projectQuery.data.speaker}</Badge>}
            </div>
          )}
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            {projectQuery.data?.description || "暂无描述"}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link to="/dictionaries">记忆</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/settings">设置</Link>
          </Button>
        </div>
      </header>

      {projectQuery.isLoading && <p className="text-sm text-muted-foreground">正在加载项目...</p>}
      {projectQuery.isError && <p className="text-sm text-destructive">项目加载失败</p>}

      {projectQuery.data && (
        <>
          <div className="flex w-fit rounded-lg border bg-muted/30 p-1">
            <button
              className={cn("rounded-md px-4 py-2 text-sm", projectTab === "media" ? "bg-background shadow-sm" : "text-muted-foreground")}
              onClick={() => setProjectTab("media")}
            >
              媒体文件
            </button>
            <button
              className={cn("rounded-md px-4 py-2 text-sm", projectTab === "assets" ? "bg-background shadow-sm" : "text-muted-foreground")}
              onClick={() => setProjectTab("assets")}
            >
              参考资料
            </button>
          </div>
          {projectTab === "assets" && <ProjectAssetsPanel projectId={id!} dictionaries={referenceDictionaries} />}
          {projectTab === "media" && (
            <>
          <MediaUploadArea
            disabled={uploadMutation.isPending}
            progress={uploadProgress}
            onUpload={(file) => uploadMutation.mutate(file)}
          />
          {uploadMutation.isError && (
            <p className="text-sm text-destructive">{toUserErrorMessage(uploadMutation.error, "上传失败，请稍后重试")}</p>
          )}

          <section className="rounded-lg border">
            <div className="border-b px-5 py-4">
              <h2 className="text-lg font-medium">媒体文件</h2>
            </div>
            {mediaFiles.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">还没有上传媒体文件。</p>
            ) : (
              <div className="divide-y">
                {mediaFiles.map((media) => (
                  <MediaRow
                    key={media.id}
                    media={media}
                    projectId={id!}
                    standardReady={standardReady}
                    referenceDictionaries={referenceDictionaries}
                    projectTermCount={projectTermCount}
                    expanded={expandedMediaId === media.id}
                    onTogglePreview={() => setExpandedMediaId((current) => (current === media.id ? null : media.id))}
                  />
                ))}
              </div>
            )}
          </section>
            </>
          )}
        </>
      )}
    </main>
  );
}

type DictionaryFormState = {
  name: string;
  scope: "global" | "project";
  projectId: string;
  description: string;
  priority: string;
  enabled: boolean;
};

type EntryDraft = {
  pattern: string;
  replacement: string;
  matchType: "exact" | "contains";
  caseSensitive: boolean;
  priority: string;
  enabled: boolean;
  note: string;
};

type PendingWordSave = {
  entries: CreateDictEntryRequest[];
  dryRun: DictionaryImportDryRun;
};

const emptyDictionaryForm: DictionaryFormState = {
  name: "",
  scope: "global",
  projectId: "",
  description: "",
  priority: "100",
  enabled: true,
};

const emptyEntryDraft: EntryDraft = {
  pattern: "",
  replacement: "",
  matchType: "exact",
  caseSensitive: true,
  priority: "100",
  enabled: true,
  note: "",
};

export function DictionaryListPage() {
  useDocumentTitle(`记忆 · ${appTitle}`);
  const queryClient = useQueryClient();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [memoryTab, setMemoryTab] = useState<"dictionary" | "personal">("dictionary");
  const [wordDraft, setWordDraft] = useState("");
  const [wordError, setWordError] = useState("");
  const [selectedDictionaryId, setSelectedDictionaryId] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [renamingDictionaryId, setRenamingDictionaryId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [personalMemoryForm, setPersonalMemoryForm] = useState<PersonalMemoryForm>(() => emptyPersonalMemoryForm());
  const [personalMemoryDraft, setPersonalMemoryDraft] = useState("");
  const [personalMemorySavedContent, setPersonalMemorySavedContent] = useState("");
  const [personalMemorySaveState, setPersonalMemorySaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [pendingWordSave, setPendingWordSave] = useState<PendingWordSave | null>(null);
  const [pendingCsvImport, setPendingCsvImport] = useState<{ file: File; dryRun: DictionaryImportDryRun } | null>(null);
  const [entryDeleteTarget, setEntryDeleteTarget] = useState<DictEntry | null>(null);
  const [categoryDeleteTarget, setCategoryDeleteTarget] = useState<Dictionary | null>(null);
  const [selectedEntryIds, setSelectedEntryIds] = useState<string[]>([]);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleteConfirmValue, setBatchDeleteConfirmValue] = useState("");
  const dictionariesQuery = useQuery({ queryKey: ["dictionaries"], queryFn: () => listDictionaries() });
  const personalMemoryQuery = useQuery({ queryKey: ["personal-memory"], queryFn: () => getPersonalMemory() });
  const globalDictionaries = useMemo(
    () => (dictionariesQuery.data ?? []).filter((dictionary) => dictionary.scope === "global"),
    [dictionariesQuery.data]
  );
  const defaultDictionary = globalDictionaries.find((dictionary) => dictionary.name === "通用词汇") ?? globalDictionaries[0] ?? null;
  const selectedDictionary =
    globalDictionaries.find((dictionary) => dictionary.id === selectedDictionaryId) ?? defaultDictionary;
  const commonEntriesQuery = useQuery({
    queryKey: ["dictionary", selectedDictionary?.id, "entries", "all"],
    queryFn: () => listDictionaryEntries(selectedDictionary!.id, { size: professionalWordLimit }),
    enabled: Boolean(selectedDictionary?.id),
  });
  const commonEntries = useMemo(() => commonEntriesQuery.data?.items ?? [], [commonEntriesQuery.data]);
  const selectedEntries = useMemo(
    () => commonEntries.filter((entry) => selectedEntryIds.includes(entry.id)),
    [commonEntries, selectedEntryIds]
  );

  useEffect(() => {
    if (!selectedDictionaryId && defaultDictionary?.id) {
      setSelectedDictionaryId(defaultDictionary.id);
      return;
    }
    if (selectedDictionaryId && !globalDictionaries.some((dictionary) => dictionary.id === selectedDictionaryId)) {
      setSelectedDictionaryId(defaultDictionary?.id ?? null);
    }
  }, [defaultDictionary?.id, globalDictionaries, selectedDictionaryId]);

  useEffect(() => {
    setSelectedEntryIds((current) => {
      const filtered = current.filter((entryId) => commonEntries.some((entry) => entry.id === entryId));
      return filtered.length === current.length && filtered.every((entryId, index) => entryId === current[index]) ? current : filtered;
    });
  }, [commonEntries]);

  useEffect(() => {
    if (personalMemoryQuery.data) {
      const parsed = parsePersonalMemoryMarkdown(personalMemoryQuery.data.content);
      const normalized = buildPersonalMemoryMarkdown(parsed);
      setPersonalMemoryForm(parsed);
      setPersonalMemoryDraft(normalized);
      setPersonalMemorySavedContent(normalized);
      setPersonalMemorySaveState("saved");
    }
  }, [personalMemoryQuery.data]);

  const invalidateCommonDictionary = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["dictionaries"] }),
      queryClient.invalidateQueries({ queryKey: ["dictionary", selectedDictionary?.id, "entries"] }),
    ]);
  };

  const bulkSaveMutation = useMutation({
    mutationFn: ({ entries, mode }: { entries: CreateDictEntryRequest[]; mode: "skip" | "overwrite" }) =>
      bulkCreateDictionaryEntries(selectedDictionary!.id, entries, mode),
    onSuccess: async () => {
      setPendingWordSave(null);
      setWordDraft("");
      await invalidateCommonDictionary();
    },
  });
  const dryRunWordMutation = useMutation({
    mutationFn: (entries: CreateDictEntryRequest[]) => dryRunDictionaryEntries(selectedDictionary!.id, entries),
    onSuccess: (dryRun, entries) => {
      if (dryRun.conflictCount > 0) {
        setPendingWordSave({ entries, dryRun });
        return;
      }
      bulkSaveMutation.mutate({ entries, mode: "skip" });
    },
  });
  const updateEntryMutation = useMutation({
    mutationFn: ({ entryId, input }: { entryId: string; input: Partial<CreateDictEntryRequest> }) =>
      updateDictionaryEntry(entryId, input),
    onSuccess: invalidateCommonDictionary,
  });
  const deleteEntryMutation = useMutation({
    mutationFn: deleteDictionaryEntry,
    onSuccess: async () => {
      setEntryDeleteTarget(null);
      await invalidateCommonDictionary();
    },
  });
  const batchDeleteEntriesMutation = useMutation({
    mutationFn: async (entryIds: string[]) => {
      for (const entryId of entryIds) {
        await deleteDictionaryEntry(entryId);
      }
      return entryIds.length;
    },
    onSuccess: async () => {
      setSelectedEntryIds([]);
      setBatchDeleteOpen(false);
      setBatchDeleteConfirmValue("");
      await invalidateCommonDictionary();
    },
  });
  const dryRunImportMutation = useMutation({
    mutationFn: (file: File) => dryRunImportDictionaryCsv(selectedDictionary!.id, file),
    onSuccess: (dryRun, file) => {
      if (dryRun.conflictCount > 0) {
        setPendingCsvImport({ file, dryRun });
        return;
      }
      importMutation.mutate({ file, mode: "skip" });
    },
  });
  const importMutation = useMutation({
    mutationFn: ({ file, mode }: { file: File; mode: "skip" | "overwrite" }) =>
      importDictionaryCsv(selectedDictionary!.id, file, mode),
    onSuccess: async () => {
      setPendingCsvImport(null);
      await invalidateCommonDictionary();
    },
  });
  const exportMutation = useMutation({
    mutationFn: () => exportDictionaryCsv(selectedDictionary!.id),
    onSuccess: (result) => triggerBrowserDownload(result.blob, result.filename),
  });
  const createCategoryMutation = useMutation({
    mutationFn: (name: string) =>
      createDictionary({
        name,
        scope: "global",
        description: "通用词汇分组",
        enabled: true,
        priority: 100,
      }),
    onSuccess: async (dictionary) => {
      setNewCategoryName("");
      setSelectedDictionaryId(dictionary.id);
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });
  const updateCategoryMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CreateDictionaryRequest> }) => updateDictionary(id, input),
    onSuccess: async (dictionary) => {
      setRenamingDictionaryId(null);
      setRenameDraft("");
      setSelectedDictionaryId(dictionary.id);
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });
  const deleteCategoryMutation = useMutation({
    mutationFn: deleteDictionary,
    onSuccess: async () => {
      setCategoryDeleteTarget(null);
      setSelectedDictionaryId(defaultDictionary?.id ?? null);
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });
  const personalMemoryMutation = useMutation({
    mutationFn: savePersonalMemory,
    onMutate: () => setPersonalMemorySaveState("saving"),
    onSuccess: async (saved) => {
      const parsed = parsePersonalMemoryMarkdown(saved.content);
      const normalized = buildPersonalMemoryMarkdown(parsed);
      setPersonalMemoryForm(parsed);
      setPersonalMemoryDraft(normalized);
      setPersonalMemorySavedContent(normalized);
      setPersonalMemorySaveState("saved");
      await queryClient.invalidateQueries({ queryKey: ["personal-memory"] });
    },
    onError: () => setPersonalMemorySaveState("error"),
  });

  useEffect(() => {
    if (memoryTab !== "personal" || personalMemoryQuery.isLoading) {
      return;
    }
    if (personalMemoryDraft === personalMemorySavedContent) {
      return;
    }
    const timer = window.setTimeout(() => {
      personalMemoryMutation.mutate(personalMemoryDraft);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [memoryTab, personalMemoryDraft, personalMemorySavedContent, personalMemoryQuery.isLoading, personalMemoryMutation]);

  const saveWords = () => {
    setWordError("");
    try {
      const entries = buildProfessionalWordEntriesFromText(wordDraft);
      dryRunWordMutation.mutate(entries);
    } catch (error) {
      setWordError(toUserErrorMessage(error, "专业词格式不正确"));
    }
  };

  const actionError =
    wordError ||
    toFirstUserErrorMessage(
      [
        dryRunWordMutation.error,
        bulkSaveMutation.error,
        updateEntryMutation.error,
        deleteEntryMutation.error,
        batchDeleteEntriesMutation.error,
        dryRunImportMutation.error,
        importMutation.error,
        exportMutation.error,
        createCategoryMutation.error,
        updateCategoryMutation.error,
        deleteCategoryMutation.error,
      ],
      ""
    );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1500px] flex-col gap-6 px-6 py-8">
      <header className="border-b pb-5">
        <Link to="/" className="text-sm text-muted-foreground hover:underline">
          返回项目列表
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-normal">记忆</h1>
        <p className="mt-2 text-sm text-muted-foreground">先维护词典里的通用词汇，错词本和项目词典会在后续里程碑自动生成。</p>
      </header>

      <div className="flex w-fit rounded-md border bg-background p-1">
        <button
          type="button"
          className={cn(
            "rounded px-4 py-2 text-sm",
            memoryTab === "dictionary" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
          )}
          onClick={() => setMemoryTab("dictionary")}
        >
          词典
        </button>
        <button
          type="button"
          className={cn(
            "rounded px-4 py-2 text-sm",
            memoryTab === "personal" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
          )}
          onClick={() => setMemoryTab("personal")}
        >
          个人记忆
        </button>
      </div>

      {dictionariesQuery.isLoading && <p className="text-sm text-muted-foreground">正在加载记忆...</p>}
      {dictionariesQuery.isError && <p className="text-sm text-destructive">记忆加载失败</p>}

      {memoryTab === "personal" && (
        <section className="rounded-lg border bg-card">
          <div className="border-b px-5 py-4">
            <h2 className="text-xl font-semibold">个人记忆</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              这里填写你的个人背景、业务领域、常用词汇，AI 校对和整理时会自动参考。例如：“我叫马卓成，做农资生意，公司叫久龙农资，主推状元398和京科271，客户主要是黑龙江巴彦县周边的种植大户。”
            </p>
          </div>
          <div className="p-5">
            <div className="grid gap-4 lg:grid-cols-2">
              {personalMemorySections.map((section) => (
                <label key={section.key} className={cn("block", section.key === "free" && "lg:col-span-2")}>
                  <span className="text-sm font-medium">{section.title}</span>
                  <textarea
                    className="mt-2 min-h-28 w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring"
                    value={personalMemoryForm[section.key]}
                    onChange={(event) => {
                      const next = { ...personalMemoryForm, [section.key]: event.target.value };
                      setPersonalMemoryForm(next);
                      setPersonalMemoryDraft(buildPersonalMemoryMarkdown(next));
                      setPersonalMemorySaveState("idle");
                    }}
                    placeholder={getPersonalMemoryPlaceholder(section.key)}
                  />
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                当前 {personalMemoryDraft.length} 字，800ms 后自动保存。建议写真实背景和常用名词，不要写账号密码。
              </p>
              <p
                className={cn(
                  "text-xs",
                  personalMemorySaveState === "error" ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {personalMemorySaveState === "saving"
                  ? "保存中..."
                  : personalMemorySaveState === "saved"
                    ? "已保存"
                    : personalMemorySaveState === "error"
                      ? toUserErrorMessage(personalMemoryMutation.error, "保存失败")
                      : personalMemoryDraft === personalMemorySavedContent
                        ? "已保存"
                        : "等待自动保存"}
              </p>
            </div>
          </div>
        </section>
      )}

      {memoryTab === "dictionary" && <section className="rounded-lg border bg-card">
        <div className="border-b px-5 py-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-3xl">
              <h2 className="text-xl font-semibold">词典 · 通用词汇分组</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                按场景自由分组管理专业词，转写前可以勾选要参考的分组。比如品牌词、品种词、直播口头词都可以分开管。
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                带数字或英文字母的词建议改成汉字表达，如“奥迪A4L → 奥迪A四L”，识别更准。
              </p>
            </div>
            <Badge variant="secondary">当前分组 {commonEntriesQuery.data?.total ?? selectedDictionary?.entryCount ?? 0} 个词，上限 5000</Badge>
          </div>
        </div>
        <div className="grid gap-5 p-5 xl:grid-cols-[300px_minmax(0,380px)_minmax(0,1fr)]">
          <aside className="rounded-lg border bg-background p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium">分组</h3>
              <Badge variant="outline">{globalDictionaries.length} 个</Badge>
            </div>
            {globalDictionaries.length <= 1 && (
              <div className="mt-3 rounded-md border border-dashed bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">建议按场景分组管理，点击下方按钮快速创建：</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {suggestedDictionaryCategories
                    .filter((name) => !globalDictionaries.some((dictionary) => dictionary.name === name))
                    .map((name) => (
                      <Button
                        key={name}
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={createCategoryMutation.isPending}
                        onClick={() => createCategoryMutation.mutate(name)}
                      >
                        {name}
                      </Button>
                    ))}
                </div>
              </div>
            )}
            <div className="mt-3 space-y-2">
              {globalDictionaries.map((dictionary) => {
                const isSelected = selectedDictionary?.id === dictionary.id;
                const isDefault = dictionary.name === "通用词汇";
                return (
                  <div
                    key={dictionary.id}
                    className={cn(
                      "rounded-md border p-2 text-sm",
                      isSelected ? "border-primary bg-primary/5" : "bg-card"
                    )}
                  >
                    {renamingDictionaryId === dictionary.id ? (
                      <div className="space-y-2">
                        <input
                          className="h-9 w-full rounded-md border px-2 text-sm"
                          value={renameDraft}
                          onChange={(event) => setRenameDraft(event.target.value)}
                          autoFocus
                        />
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={!renameDraft.trim() || updateCategoryMutation.isPending}
                            onClick={() => updateCategoryMutation.mutate({ id: dictionary.id, input: { name: renameDraft.trim() } })}
                          >
                            保存
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => setRenamingDictionaryId(null)}>
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="w-full text-left"
                          onClick={() => setSelectedDictionaryId(dictionary.id)}
                        >
                          <span className="block truncate font-medium">{dictionary.name}</span>
                          <span className="mt-1 block text-xs text-muted-foreground">{dictionary.entryCount ?? 0} 个词</span>
                        </button>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={dictionary.enabled}
                              onChange={(event) =>
                                updateCategoryMutation.mutate({ id: dictionary.id, input: { enabled: event.target.checked } })
                              }
                            />
                            启用
                          </label>
                          <div className="flex gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setRenamingDictionaryId(dictionary.id);
                                setRenameDraft(dictionary.name);
                              }}
                            >
                              改名
                            </Button>
                            {!isDefault && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-destructive"
                                onClick={() => setCategoryDeleteTarget(dictionary)}
                              >
                                删除
                              </Button>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex gap-2">
              <input
                className="h-10 min-w-0 flex-1 rounded-md border px-3 text-sm"
                value={newCategoryName}
                onChange={(event) => setNewCategoryName(event.target.value)}
                placeholder="新分组名称"
              />
              <Button
                type="button"
                disabled={!newCategoryName.trim() || createCategoryMutation.isPending}
                onClick={() => createCategoryMutation.mutate(newCategoryName.trim())}
              >
                新建
              </Button>
            </div>
          </aside>

          <div>
            <label className="block">
              <span className="text-sm font-medium">批量录入专业词</span>
              <textarea
                className="mt-2 min-h-48 w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring"
                value={wordDraft}
                onChange={(event) => setWordDraft(event.target.value)}
                placeholder={"每行一个专业词，例如：\n状元398\n久龙农资\n京科271"}
              />
            </label>
            <p className="mt-2 text-xs text-muted-foreground">
              单词长度 1-10 字；不能包含逗号、句号、括号等标点或符号；数字和英文字母允许。
            </p>
            {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" disabled={!selectedDictionary || dryRunWordMutation.isPending || bulkSaveMutation.isPending} onClick={saveWords}>
                {dryRunWordMutation.isPending || bulkSaveMutation.isPending ? "保存中..." : "保存到词典"}
              </Button>
              <Button type="button" variant="outline" disabled={!selectedDictionary || dryRunImportMutation.isPending || importMutation.isPending} onClick={() => importInputRef.current?.click()}>
                {dryRunImportMutation.isPending || importMutation.isPending ? "导入中..." : "导入 CSV"}
              </Button>
              <input
                ref={importInputRef}
                className="hidden"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    dryRunImportMutation.mutate(file);
                  }
                  event.currentTarget.value = "";
                }}
              />
            </div>
          </div>

          <div className="rounded-lg border bg-background">
            <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="font-medium">已保存的词</h3>
                <p className="mt-1 text-xs text-muted-foreground">可以临时停用，也可以删除。</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectedEntryIds.length > 0 && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={batchDeleteEntriesMutation.isPending}
                    onClick={() => {
                      setBatchDeleteOpen(true);
                      setBatchDeleteConfirmValue("");
                    }}
                  >
                    批量删除 {selectedEntryIds.length} 个
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!selectedDictionary || exportMutation.isPending}
                  onClick={() => exportMutation.mutate()}
                >
                  {exportMutation.isPending ? "导出中..." : "导出 CSV"}
                </Button>
              </div>
            </div>
            {commonEntriesQuery.isLoading ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">正在加载...</p>
            ) : commonEntries.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">当前分组还没有专业词。</p>
            ) : (
              <div className="max-h-[620px] divide-y overflow-auto">
                {commonEntries.map((entry) => (
                  <div key={entry.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                    <input
                      type="checkbox"
                      checked={selectedEntryIds.includes(entry.id)}
                      aria-label={`选择 ${entry.pattern}`}
                      onChange={(event) =>
                        setSelectedEntryIds((current) =>
                          event.target.checked
                            ? [...new Set([...current, entry.id])]
                            : current.filter((entryId) => entryId !== entry.id)
                        )
                      }
                    />
                    <input
                      type="checkbox"
                      checked={entry.enabled}
                      aria-label={`启用 ${entry.pattern}`}
                      onChange={(event) =>
                        updateEntryMutation.mutate({ entryId: entry.id, input: { enabled: event.target.checked } })
                      }
                    />
                    <span className={cn("min-w-0 flex-1 truncate", !entry.enabled && "text-muted-foreground line-through")}>
                      {entry.pattern}
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-destructive"
                      onClick={() => setEntryDeleteTarget(entry)}
                      aria-label={`删除 ${entry.pattern}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>}

      {memoryTab === "dictionary" && <section className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-dashed bg-muted/20 p-5">
          <Badge variant="outline">M8</Badge>
          <h2 className="mt-3 text-xl font-semibold">错词本</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            校对时你改过的错词会自动进入这里，确认后再加入词典。M8 实现。
          </p>
          <Button className="mt-4 w-full" variant="outline" disabled>
            校对后自动生成
          </Button>
        </section>

        <section className="rounded-lg border border-dashed bg-muted/20 p-5">
          <Badge variant="outline">M9</Badge>
          <h2 className="mt-3 text-xl font-semibold">项目词典</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            项目里上传课程资料后，系统会提取关键词并生成当前项目专用词典。M9 实现。
          </p>
          <Button className="mt-4 w-full" variant="outline" disabled>
            项目资料提取后生成
          </Button>
        </section>
      </section>}

      {entryDeleteTarget && (
        <SimpleConfirmDialog
          title={`确认删除「${entryDeleteTarget.pattern}」？`}
          description="删除后，这个词不会再作为热词参考。"
          busy={deleteEntryMutation.isPending}
          confirmLabel="删除"
          onCancel={() => setEntryDeleteTarget(null)}
          onConfirm={() => deleteEntryMutation.mutate(entryDeleteTarget.id)}
        />
      )}
      {categoryDeleteTarget && (
        <SimpleConfirmDialog
          title={`删除分组「${categoryDeleteTarget.name}」？`}
          description="此分组下的专业词会一并删除。该操作不可恢复。"
          busy={deleteCategoryMutation.isPending}
          confirmLabel="删除分组"
          onCancel={() => setCategoryDeleteTarget(null)}
          onConfirm={() => deleteCategoryMutation.mutate(categoryDeleteTarget.id)}
        />
      )}
      {batchDeleteOpen && (
        <StrongNumberConfirmDialog
          count={selectedEntries.length}
          value={batchDeleteConfirmValue}
          busy={batchDeleteEntriesMutation.isPending}
          onValueChange={setBatchDeleteConfirmValue}
          onCancel={() => {
            setBatchDeleteOpen(false);
            setBatchDeleteConfirmValue("");
          }}
          onConfirm={() => batchDeleteEntriesMutation.mutate(selectedEntries.map((entry) => entry.id))}
        />
      )}
      {pendingWordSave && (
        <ImportConflictDialog
          dryRun={pendingWordSave.dryRun}
          busy={bulkSaveMutation.isPending}
          onCancel={() => setPendingWordSave(null)}
          onSkip={() => bulkSaveMutation.mutate({ entries: pendingWordSave.entries, mode: "skip" })}
          onOverwrite={() => bulkSaveMutation.mutate({ entries: pendingWordSave.entries, mode: "overwrite" })}
        />
      )}
      {pendingCsvImport && (
        <ImportConflictDialog
          dryRun={pendingCsvImport.dryRun}
          busy={importMutation.isPending}
          onCancel={() => setPendingCsvImport(null)}
          onSkip={() => importMutation.mutate({ file: pendingCsvImport.file, mode: "skip" })}
          onOverwrite={() => importMutation.mutate({ file: pendingCsvImport.file, mode: "overwrite" })}
        />
      )}
    </main>
  );
}

export function NewDictionaryPage() {
  useDocumentTitle(`记忆 · ${appTitle}`);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-6 py-8">
      <header className="border-b pb-5">
        <Link to="/dictionaries" className="text-sm text-muted-foreground hover:underline">
          返回记忆
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-normal">新建词典</h1>
      </header>

      <section className="rounded-lg border p-6">
        <h2 className="text-lg font-medium">现在不需要手动新建词典</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          “通用词汇”会自动创建，你只要在记忆首页批量录入专业词，或导入单列“专业词”CSV。错词本会在 M8 自动生成，项目词典会在 M9 根据项目资料生成。
        </p>
        <Button asChild className="mt-5">
          <Link to="/dictionaries">回到记忆</Link>
        </Button>
      </section>
    </main>
  );
}

export function DictionaryDetailPage() {
  const { id } = useParams<{ id: string }>();
  useDocumentTitle(`记忆 · ${appTitle}`);
  const queryClient = useQueryClient();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [form, setForm] = useState<DictionaryFormState>(emptyDictionaryForm);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ file: File; dryRun: DictionaryImportDryRun } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entryDraft, setEntryDraft] = useState<EntryDraft>(emptyEntryDraft);
  const [entryDeleteTarget, setEntryDeleteTarget] = useState<DictEntry | null>(null);

  const dictionaryQuery = useQuery({
    queryKey: ["dictionary", id],
    queryFn: () => getDictionary(id!),
    enabled: Boolean(id),
  });
  const entriesQuery = useQuery({
    queryKey: ["dictionary", id, "entries", query, page],
    queryFn: () => listDictionaryEntries(id!, { q: query || undefined, page, size: 20 }),
    enabled: Boolean(id),
  });

  useEffect(() => {
    const dictionary = dictionaryQuery.data;
    if (!dictionary) {
      return;
    }
    setForm({
      name: dictionary.name,
      scope: dictionary.scope,
      projectId: dictionary.projectId ?? "",
      description: dictionary.description ?? "",
      priority: String(dictionary.priority),
      enabled: dictionary.enabled,
    });
  }, [dictionaryQuery.data]);

  const invalidateDictionary = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["dictionaries"] }),
      queryClient.invalidateQueries({ queryKey: ["dictionary", id] }),
      queryClient.invalidateQueries({ queryKey: ["dictionary", id, "entries"] }),
    ]);
  };

  const updateMetaMutation = useMutation({
    mutationFn: (input: Partial<CreateDictionaryRequest>) => updateDictionary(id!, input),
    onSuccess: invalidateDictionary,
  });
  const createEntryMutation = useMutation({
    mutationFn: (input: CreateDictEntryRequest) => createDictionaryEntry(id!, input),
    onSuccess: async () => {
      setAddOpen(false);
      await invalidateDictionary();
    },
  });
  const updateEntryMutation = useMutation({
    mutationFn: ({ entryId, input }: { entryId: string; input: Partial<CreateDictEntryRequest> }) =>
      updateDictionaryEntry(entryId, input),
    onSuccess: async () => {
      setEditingId(null);
      await invalidateDictionary();
    },
  });
  const deleteEntryMutation = useMutation({
    mutationFn: deleteDictionaryEntry,
    onSuccess: async () => {
      setEntryDeleteTarget(null);
      await invalidateDictionary();
    },
  });
  const dryRunImportMutation = useMutation({
    mutationFn: (file: File) => dryRunImportDictionaryCsv(id!, file),
    onSuccess: (result, file) => {
      if (result.conflictCount > 0) {
        setPendingImport({ file, dryRun: result });
        return;
      }
      importMutation.mutate({ file, mode: "skip" });
    },
  });
  const importMutation = useMutation({
    mutationFn: ({ file, mode }: { file: File; mode: "skip" | "overwrite" }) => importDictionaryCsv(id!, file, mode),
    onSuccess: async () => {
      setPendingImport(null);
      await invalidateDictionary();
    },
  });
  const exportMutation = useMutation({
    mutationFn: () => exportDictionaryCsv(id!),
    onSuccess: (result) => triggerBrowserDownload(result.blob, result.filename),
  });

  const startEditing = useCallback((entry: DictEntry) => {
    setEditingId(entry.id);
    setEntryDraft(entryToDraft(entry));
  }, []);
  const saveEditing = useCallback(() => {
    if (!editingId) {
      return;
    }
    updateEntryMutation.mutate({ entryId: editingId, input: buildEntryInput(entryDraft) });
  }, [editingId, entryDraft, updateEntryMutation]);

  const columns = useMemo<ColumnDef<DictEntry>[]>(
    () => [
      {
        header: "错词",
        accessorKey: "pattern",
        cell: ({ row }) =>
          renderEntryCell(row.original, editingId, entryDraft, setEntryDraft, "pattern", saveEditing, () =>
            setEditingId(null)
          ),
      },
      {
        header: "正确词",
        accessorKey: "replacement",
        cell: ({ row }) =>
          renderEntryCell(row.original, editingId, entryDraft, setEntryDraft, "replacement", saveEditing, () =>
            setEditingId(null)
          ),
      },
      {
        header: "启用",
        accessorKey: "enabled",
        cell: ({ row }) => (
          <input
            type="checkbox"
            checked={row.original.enabled}
            onChange={(event) => updateEntryMutation.mutate({ entryId: row.original.id, input: { enabled: event.target.checked } })}
          />
        ),
      },
      {
        header: "操作",
        cell: ({ row }) => (
          <div className="flex gap-2">
            {editingId === row.original.id ? (
              <>
                <Button size="sm" onClick={saveEditing}>
                  保存
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                  取消
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline" onClick={() => startEditing(row.original)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setEntryDeleteTarget(row.original)}
                >
                  删除
                </Button>
              </>
            )}
          </div>
        ),
      },
    ],
    [editingId, entryDraft, saveEditing, startEditing, updateEntryMutation]
  );
  const table = useReactTable({
    data: entriesQuery.data?.items ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  if (dictionaryQuery.isLoading) {
    return <main className="mx-auto min-h-screen max-w-6xl px-6 py-8 text-sm text-muted-foreground">正在加载记忆...</main>;
  }

  if (dictionaryQuery.isError || !dictionaryQuery.data) {
    return <main className="mx-auto min-h-screen max-w-6xl px-6 py-8 text-sm text-destructive">记忆加载失败</main>;
  }

  const totalPages = Math.max(1, Math.ceil((entriesQuery.data?.total ?? 0) / 20));
  const isDefaultGlobalDictionary =
    dictionaryQuery.data.scope === "global" && dictionaryQuery.data.name === "通用词汇";

  if (isDefaultGlobalDictionary) {
    return <Navigate to="/dictionaries" replace />;
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link to="/dictionaries" className="text-sm text-muted-foreground hover:underline">
            返回记忆
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-normal">{dictionaryQuery.data.name}</h1>
          <p className="mt-2 text-sm text-muted-foreground">条目数：{dictionaryQuery.data.entryCount ?? 0}</p>
        </div>
      </header>

      {!isDefaultGlobalDictionary && (
        <section className="rounded-lg border p-5">
          <h2 className="text-lg font-medium">词典信息</h2>
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              updateMetaMutation.mutate(buildDictionaryInput(form));
            }}
          >
            <DictionaryFormFields form={form} onChange={setForm} />
            {updateMetaMutation.isError && (
              <p className="text-sm text-destructive">{toUserErrorMessage(updateMetaMutation.error, "词库保存失败，请稍后重试")}</p>
            )}
            <Button type="submit" disabled={updateMetaMutation.isPending}>
              {updateMetaMutation.isPending ? "正在保存..." : "保存词典信息"}
            </Button>
          </form>
        </section>
      )}

      <section className="rounded-lg border">
        <div className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-medium">条目</h2>
            <p className="text-xs text-muted-foreground">双击行可行内编辑，Esc 取消，Enter 保存。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="h-10 w-56 rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="搜索错词"
            />
            <Button type="button" onClick={() => setAddOpen(true)}>
              新增条目
            </Button>
            <Button type="button" variant="outline" onClick={() => importInputRef.current?.click()}>
              导入 CSV
            </Button>
            <input
              ref={importInputRef}
              className="hidden"
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  dryRunImportMutation.mutate(file);
                }
                event.currentTarget.value = "";
              }}
            />
            <Button type="button" variant="outline" disabled={exportMutation.isPending} onClick={() => exportMutation.mutate()}>
              导出 CSV
            </Button>
          </div>
        </div>
        {(createEntryMutation.isError ||
          updateEntryMutation.isError ||
          deleteEntryMutation.isError ||
          dryRunImportMutation.isError ||
          importMutation.isError) && (
          <p className="px-5 pt-4 text-sm text-destructive">
            {toFirstUserErrorMessage(
              [createEntryMutation.error, updateEntryMutation.error, deleteEntryMutation.error, dryRunImportMutation.error, importMutation.error],
              ""
            )}
          </p>
        )}
        <DataTable
          table={table}
          emptyText={entriesQuery.isLoading ? "正在加载条目..." : "还没有条目"}
          onRowDoubleClick={(entry) => startEditing(entry as DictEntry)}
        />
        <div className="flex items-center justify-between border-t px-5 py-3 text-sm text-muted-foreground">
          <span>
            第 {page} / {totalPages} 页，共 {entriesQuery.data?.total ?? 0} 条
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
              上一页
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      </section>

      {addOpen && (
        <EntryDialog
          title="新增条目"
          submitLabel={createEntryMutation.isPending ? "正在保存..." : "保存"}
          onClose={() => setAddOpen(false)}
          onSubmit={(input) => createEntryMutation.mutate(input)}
        />
      )}
      {entryDeleteTarget && (
        <SimpleConfirmDialog
          title={`确认删除「${entryDeleteTarget.pattern}」？`}
          description="删除后，这个词不会再作为热词参考。"
          busy={deleteEntryMutation.isPending}
          confirmLabel="删除"
          onCancel={() => setEntryDeleteTarget(null)}
          onConfirm={() => deleteEntryMutation.mutate(entryDeleteTarget.id)}
        />
      )}
      {pendingImport && (
        <ImportConflictDialog
          dryRun={pendingImport.dryRun}
          busy={importMutation.isPending}
          onCancel={() => setPendingImport(null)}
          onSkip={() => importMutation.mutate({ file: pendingImport.file, mode: "skip" })}
          onOverwrite={() => importMutation.mutate({ file: pendingImport.file, mode: "overwrite" })}
        />
      )}
    </main>
  );
}

function ProjectAssetsPanel({ projectId, dictionaries }: { projectId: string; dictionaries: Dictionary[] }) {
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
            accept=".pptx,.docx,.pdf,.txt,.md,application/pdf,text/plain,text/markdown"
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
          <Upload className="mx-auto h-7 w-7 text-muted-foreground" />
          <p className="mt-3 font-medium">上传参考资料</p>
          <p className="mt-1 text-sm text-muted-foreground">支持 PPTX / Word / PDF / TXT / MD，单文件 50MB 内。</p>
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
                      <div className="rounded-lg border p-4">
                        <p className="font-medium">抽取的原文</p>
                        <p className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                          {asset.extractedTextPreview || "暂无原文预览"}
                        </p>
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
            <p className="text-xs text-muted-foreground">这里汇总本项目全部术语，可搜索、启用、编辑、删除或批量加入通用词汇。</p>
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
          <span className="text-sm text-muted-foreground">批量加入通用词汇分类</span>
          <select className="h-9 rounded-md border bg-background px-2 text-sm" value={bulkDictId} onChange={(event) => setBulkDictId(event.target.value)}>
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
            className="min-h-40 w-full rounded-md border px-3 py-2 text-sm leading-6"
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
            className="h-10 w-full rounded-md border px-3 text-sm"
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
        <input className="h-9 rounded-md border px-3 text-sm" placeholder="搜索术语" value={search} onChange={(event) => onSearchChange(event.target.value)} />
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
          <table className="w-full text-sm">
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
  onUpload,
}: {
  disabled: boolean;
  progress: number | null;
  onUpload: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = (file?: File) => {
    if (!file || disabled) {
      return;
    }
    onUpload(file);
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
        handleFile(event.dataTransfer.files[0]);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,video/mp4,video/quicktime"
        onChange={(event) => handleFile(event.target.files?.[0])}
      />
      <Upload className="mx-auto h-8 w-8 text-muted-foreground" />
      <h2 className="mt-4 text-lg font-medium">上传音视频文件</h2>
      <p className="mt-2 text-sm text-muted-foreground">支持 MP4、MOV、MP3、WAV、M4A，单文件上限 2GB。</p>
      <Button type="button" className="mt-5" disabled={disabled} onClick={() => inputRef.current?.click()}>
        {disabled ? "正在上传..." : "选择文件"}
      </Button>
      {progress !== null && (
        <div className="mx-auto mt-5 h-2 w-full max-w-md overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}
    </section>
  );
}

function MediaRow({
  media,
  projectId,
  standardReady,
  referenceDictionaries,
  projectTermCount,
  expanded,
  onTogglePreview,
}: {
  media: MediaFile;
  projectId: string;
  standardReady: boolean;
  referenceDictionaries: Dictionary[];
  projectTermCount: number;
  expanded: boolean;
  onTogglePreview: () => void;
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
      navigate(`/jobs/${job.id}`);
    },
  });

  useEffect(() => {
    if (liveMedia.status === "converted" && media.status !== "converted") {
      void queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    }
  }, [liveMedia.status, media.status, projectId, queryClient]);

  const startDisabled = liveMedia.status !== "converted" || !standardReady || transcribeMutation.isPending;
  const disabledTitle = !standardReady ? "请先到设置页填写豆包 ASR 和 TOS 凭证" : undefined;
  const latestJobIsFinished = latestJob?.status === "succeeded";
  const latestJobIsActive = latestJob?.status === "pending" || latestJob?.status === "running";
  const startTranscribe = (transport: TranscriptTransport) => {
    transcribeMutation.mutate({ transport, dictionaryIds: selectedDictionaryIds, includeProjectTerms });
  };

  return (
    <div>
      <div className="grid gap-3 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto] lg:items-center">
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
              <Link className="ml-1 underline" to={`/jobs/${latestJob.id}`}>
                {formatTransportName(latestJob.transport)} / {formatJobStatusName(latestJob.status)}
              </Link>
              {latestJob.errorMessage ? ` · ${latestJob.errorMessage}` : ""}
            </p>
          )}
        </div>
        <StatusBadge status={liveMedia.status} />
        <Button type="button" variant="outline" disabled={liveMedia.status !== "converted"} onClick={onTogglePreview}>
          {expanded ? "收起预览" : "▶ 预览"}
        </Button>
        {latestJobIsFinished ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" onClick={() => navigate(`/jobs/${latestJob.id}`)}>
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
                <DropdownMenuItem onSelect={() => setRetryPanelOpen(true)}>选择参考词库后重新转写</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : latestJobIsActive ? (
          <Button type="button" variant="outline" onClick={() => navigate(`/jobs/${latestJob.id}`)}>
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

function ReferenceDictionarySelector({
  dictionaries,
  projectTermCount,
  includeProjectTerms,
  selectedIds,
  disabled,
  onIncludeProjectTermsChange,
  onSelectedIdsChange,
}: {
  dictionaries: Dictionary[];
  projectTermCount: number;
  includeProjectTerms: boolean;
  selectedIds: string[];
  disabled: boolean;
  onIncludeProjectTermsChange: (checked: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
}) {
  const toggleDictionary = (id: string, checked: boolean) => {
    if (checked) {
      onSelectedIdsChange(Array.from(new Set([...selectedIds, id])));
      return;
    }
    onSelectedIdsChange(selectedIds.filter((selectedId) => selectedId !== id));
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">参考词库</p>
        <span className="text-xs text-muted-foreground">已选 {selectedIds.length} 个</span>
      </div>
      {dictionaries.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">暂无可用参考词库，转写时不会额外传热词。</p>
      ) : (
        <div className="mt-2 space-y-2">
          <label className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={includeProjectTerms}
                disabled={disabled}
                onChange={(event) => onIncludeProjectTermsChange(event.target.checked)}
              />
              <span className="truncate">本项目术语</span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{projectTermCount} 个词</span>
          </label>
          {dictionaries.map((dictionary) => (
            <label key={dictionary.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={selectedIds.includes(dictionary.id)}
                  disabled={disabled}
                  onChange={(event) => toggleDictionary(dictionary.id, event.target.checked)}
                />
                <span className="truncate">{dictionary.name}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{dictionary.entryCount ?? 0} 个词</span>
            </label>
          ))}
        </div>
      )}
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

const playbackRates = [0.75, 1, 1.25, 1.5, 2] as const;
const fullRevisionModes: Array<{ mode: TranscriptRevisionMode; label: string; description: string }> = [
  { mode: "verbatim", label: "逐句整理", description: "保留分段和口语原味，轻微修正错字和重复" },
  { mode: "fluent", label: "通顺流畅整理", description: "去口语和重复，顺语序，不总结不改意思" },
  { mode: "summary", label: "总结归纳", description: "生成主题、章节、要点、术语和待办" },
  { mode: "doubts", label: "疑点标注", description: "只标出不确定位置，交给你人工确认" },
];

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
};

export function JobPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const lastAutoScrollIndex = useRef(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<(typeof playbackRates)[number]>(1);
  const [volume, setVolume] = useState(1);
  const [focusedSegmentId, setFocusedSegmentId] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [toast, setToast] = useState<{ message: string; tone: "info" | "error" } | null>(null);
  const [estimateOpen, setEstimateOpen] = useState(false);
  const [pendingRevisionMode, setPendingRevisionMode] = useState<TranscriptRevisionMode>("fluent");
  const [selectedAiMode, setSelectedAiMode] = useState<TranscriptRevisionMode>("fluent");
  const [aiPromptDismissed, setAiPromptDismissed] = useState(false);
  const [segmentRevisionTarget, setSegmentRevisionTarget] = useState<string | null>(null);
  const [frequentPanelOpen, setFrequentPanelOpen] = useState(() => localStorage.getItem("workbench.frequentPanelOpen") !== "false");
  const [frequentThreshold, setFrequentThreshold] = useState(5);
  const [activeFrequentTerm, setActiveFrequentTerm] = useState<FrequentTerm | null>(null);
  const [batchReplacePrompt, setBatchReplacePrompt] = useState<BatchReplacePrompt>(null);
  const [frequentTermEditPrompt, setFrequentTermEditPrompt] = useState<FrequentTermEditPrompt>(null);
  const [audioCollapsed, setAudioCollapsed] = useState(false);
  const [transcriptViewMode, setTranscriptViewMode] = useState<"segments" | "continuous">(
    () => (localStorage.getItem("workbench.transcriptViewMode") === "continuous" ? "continuous" : "segments")
  );
  const [showProjectTermMarks, setShowProjectTermMarks] = useState(
    () => localStorage.getItem("workbench.showProjectTermMarks") !== "false"
  );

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
      query.state.data?.some((revision) => revision.status === "pending" || revision.status === "running") ? 3000 : false,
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

  const segments = useMemo(() => segmentsQuery.data ?? [], [segmentsQuery.data]);
  const projectTermMarks = useMemo(() => projectTermsQuery.data?.items ?? [], [projectTermsQuery.data]);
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
      setToast({ tone: "info", message: `已批量替换 ${result.updatedCount} 段` });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "frequent-terms"] });
    },
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "批量替换失败") }),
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
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "修改高频词失败") }),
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

  const exportMutation = useMutation({
    mutationFn: (format: "md" | "txt") => exportJobFile(id!, format),
    onSuccess: ({ blob, filename }) => {
      triggerBrowserDownload(blob, filename);
      setToast(null);
    },
    onError: (error) => {
      setToast({ tone: "error", message: toUserErrorMessage(error, "导出失败") });
    },
  });

  const estimateMutation = useMutation({
    mutationFn: (request: EstimateRequest) => estimateJobRevision(id!, request.mode),
    onMutate: () => setToast({ tone: "info", message: "正在估算 AI 校对费用..." }),
    onSuccess: (_estimate, request) => {
      if (request.confirm) {
        setEstimateOpen(true);
        setToast({ tone: "info", message: "费用估算完成，请确认是否开始。" });
      } else {
        setToast(null);
      }
    },
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "AI 校对估算失败") }),
  });

  const fullRevisionMutation = useMutation({
    mutationFn: (mode: TranscriptRevisionMode) => createFullRevision(id!, mode),
    onMutate: () => setToast({ tone: "info", message: "正在创建 AI 校对任务..." }),
    onSuccess: async () => {
      setEstimateOpen(false);
      setToast({ tone: "info", message: "AI 校对中，请稍等。完成后会自动显示修订对比。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "AI 校对创建失败") }),
  });

  const segmentRevisionMutation = useMutation({
    mutationFn: (input: { segmentId: string; mode: Exclude<TranscriptRevisionMode, "summary"> }) =>
      createSegmentRevision(input.segmentId, input.mode),
    onMutate: () => setToast({ tone: "info", message: "正在校对此段..." }),
    onSuccess: async () => {
      setSegmentRevisionTarget(null);
      setToast({ tone: "info", message: "单段校对中，请稍等。" });
      await queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] });
    },
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "单段校对失败") }),
  });

  const revisionDiffMutation = useMutation({
    mutationFn: (input: { revisionId: string; items: Array<Pick<TranscriptRevisionDiffItem, "segmentId" | "accepted">> }) =>
      updateRevisionDiff(input.revisionId, input.items),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] }),
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "修订状态保存失败") }),
  });

  const applyRevisionMutation = useMutation({
    mutationFn: (revisionId: string) => applyRevision(revisionId),
    onSuccess: async (result) => {
      setToast({ tone: "info", message: `已应用 ${result.applied} 条修订` });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["job", id, "segments"] }),
        queryClient.invalidateQueries({ queryKey: ["job", id, "revisions"] }),
      ]);
    },
    onError: (error) => setToast({ tone: "error", message: toUserErrorMessage(error, "应用修订失败") }),
  });

  const selectedRevisionCanApply = selectedRevision?.mode === "verbatim" || selectedRevision?.mode === "fluent";
  const anyRevisionBusy = (revisionsQuery.data ?? []).some(
    (revision) => revision.status === "pending" || revision.status === "running"
  );
  const beginFullRevision = useCallback(
    (mode: TranscriptRevisionMode, confirm = true) => {
      setSelectedAiMode(mode);
      setPendingRevisionMode(mode);
      estimateMutation.mutate({ mode, confirm });
    },
    [estimateMutation]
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
      localStorage.setItem("workbench.transcriptViewMode", "segments");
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

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.playbackRate = playbackRate;
    audio.volume = volume;
  }, [playbackRate, volume]);

  useEffect(() => {
    if (activeSegmentIndex < 0 || focusedSegmentId || activeSegmentIndex === lastAutoScrollIndex.current) {
      return;
    }
    lastAutoScrollIndex.current = activeSegmentIndex;
    rowVirtualizer.scrollToIndex(activeSegmentIndex, { align: "center", behavior: "smooth" });
  }, [activeSegmentIndex, focusedSegmentId, rowVirtualizer]);

  useEffect(() => {
    localStorage.setItem("workbench.frequentPanelOpen", frequentPanelOpen ? "true" : "false");
  }, [frequentPanelOpen]);

  useEffect(() => {
    localStorage.setItem("workbench.transcriptViewMode", transcriptViewMode);
  }, [transcriptViewMode]);

  useEffect(() => {
    localStorage.setItem("workbench.showProjectTermMarks", showProjectTermMarks ? "true" : "false");
  }, [showProjectTermMarks]);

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
    return <main className="mx-auto min-h-screen max-w-6xl px-6 py-8 text-sm text-muted-foreground">正在加载任务...</main>;
  }

  if (jobQuery.isError || !jobQuery.data) {
    return <main className="mx-auto min-h-screen max-w-6xl px-6 py-8 text-sm text-destructive">任务加载失败</main>;
  }

  const job = jobQuery.data;
  const audioDuration = audioDurationSec || job.durationSec || 0;
  const progressValue = audioDuration > 0 ? Math.min(currentTimeMs / 1000, audioDuration) : 0;
  const revisionBusy =
    fullRevisionMutation.isPending ||
    anyRevisionBusy;

  return (
    <main className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/95 px-6 py-3 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1500px] flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{job.mediaName ?? job.mediaFileId}</p>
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
              <Badge variant="outline" className="font-normal">
                自动保存
              </Badge>
            </div>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={exportMutation.isPending || segments.length === 0}>
                {exportMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <FileDown className="mr-2 h-4 w-4" />
                )}
                导出
                <ChevronDown className="ml-2 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => exportMutation.mutate("md")}>导出 Markdown</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => exportMutation.mutate("txt")}>导出 TXT</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="outline"
            disabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
            onClick={() => {
              beginFullRevision(selectedAiMode);
            }}
          >
            {estimateMutation.isPending || revisionBusy ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            {revisionBusy
              ? "AI 整理中..."
              : estimateMutation.isPending
                ? "正在估算..."
                : `生成整理稿（${formatRevisionModeName(selectedAiMode)}）`}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                disabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
                aria-label="选择 AI 整理模式"
              >
                <ChevronDown className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {fullRevisionModes.map((mode) => (
                <DropdownMenuItem
                  key={mode.mode}
                  onSelect={() => {
                    beginFullRevision(mode.mode);
                  }}
                >
                  <div>
                    <p className="font-medium">{mode.label}</p>
                    <p className="text-xs text-muted-foreground">{mode.description}</p>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" onClick={() => setShortcutsOpen(true)}>
            <Keyboard className="mr-2 h-4 w-4" />
            快捷键
          </Button>
          <Button asChild variant="outline">
            <Link to={job.projectId ? `/projects/${job.projectId}` : "/"}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              返回项目
            </Link>
          </Button>
        </div>
      </header>

      {job.errorMessage && (
        <div className="mx-auto mt-4 max-w-[1500px] px-6">
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {job.errorMessage}
          </p>
        </div>
      )}

      {job.status !== "succeeded" && (
        <div className="mx-auto mt-4 max-w-[1500px] px-6">
          <TranscriptionProgressCard job={job} />
        </div>
      )}

      {job.status === "succeeded" && (
        <div className="mx-auto mt-4 max-w-[1500px] px-6">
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
          />
        </div>
      )}

      <div className="mx-auto grid w-full max-w-[1500px] gap-6 px-6 py-6 lg:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
        <aside className="z-20 h-max lg:sticky lg:top-[92px] lg:col-span-2">
          <section className="rounded-lg border bg-card p-4">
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
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-sm font-medium">音频播放器</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setAudioCollapsed((current) => !current)}>
                {audioCollapsed ? "展开" : "折叠"}
              </Button>
            </div>
            <div className="flex items-center gap-3">
              <Button size="icon" onClick={togglePlayback} aria-label={isPlaying ? "暂停" : "播放"}>
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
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

            {!audioCollapsed && <div className="mt-4 grid grid-cols-[1fr_1.3fr] gap-3">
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
                <div className="mt-1 flex h-9 items-center gap-2 rounded-md border px-2">
                  <Volume2 className="h-4 w-4" />
                  <input
                    aria-label="音量"
                    className="w-full accent-primary"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={(event) => setVolume(Number(event.target.value))}
                  />
                </div>
              </label>
            </div>}
          </section>

          {!audioCollapsed && <section className="mt-4 rounded-lg border bg-card p-4">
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
          </section>}
        </aside>

        <section className="min-w-0 rounded-lg border bg-card">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div>
              <h2 className="text-base font-medium">分段列表</h2>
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
            <div ref={listRef} className="h-[calc(100vh-178px)] min-h-[520px] overflow-auto">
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

        <section className="min-w-0 rounded-lg border bg-card">
          <div className="border-b px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-medium">AI 整理结果</h2>
                <p className="text-xs text-muted-foreground">
                  {selectedRevision
                    ? `${formatRevisionModeName(selectedRevision.mode)} · ${formatJobStatusName(selectedRevision.status)}`
                    : "点击顶栏 AI 整理按钮生成"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
                  onClick={() => beginFullRevision(selectedAiMode)}
                >
                  {selectedRevision ? "重新生成此模式" : "生成此模式"}
                </Button>
                {selectedRevisionCanApply && selectedRevision && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      selectedRevision.status !== "succeeded" ||
                      applyRevisionMutation.isPending ||
                      !selectedRevision.diff.some((item) => item.accepted === true)
                    }
                    onClick={() => applyRevisionMutation.mutate(selectedRevision.id)}
                  >
                    应用修订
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
            <div className="mt-3 flex flex-wrap gap-2">
              {fullRevisionModes.map((mode) => (
                <button
                  key={mode.mode}
                  type="button"
                  title={mode.description}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-sm transition-colors",
                    selectedAiMode === mode.mode
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                  onClick={() => setSelectedAiMode(mode.mode)}
                >
                  {mode.label}
                  {revisionsByMode.has(mode.mode) && <span className="ml-1 text-xs opacity-80">●</span>}
                </button>
              ))}
            </div>
          </div>
          {!selectedRevision && !aiPromptDismissed ? (
            <div className="p-4">
              <div className="rounded-lg border bg-muted/20 p-4">
                <div className="flex items-start gap-3">
                  <Sparkles className="mt-1 h-5 w-5 text-primary" />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold">生成 AI 整理稿</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">
                      选择一种整理方式，点击生成后会先显示费用估算，确认后才会开始。不同模式会并存，方便来回对比。
                    </p>
                    <div className="mt-3 grid gap-2">
                      {fullRevisionModes.map((mode) => (
                        <button
                          key={mode.mode}
                          type="button"
                          className={cn(
                            "rounded-md border bg-background p-3 text-left text-sm",
                            selectedAiMode === mode.mode && "border-primary ring-1 ring-primary"
                          )}
                          onClick={() => setSelectedAiMode(mode.mode)}
                        >
                          <span className="font-medium">{mode.label}</span>
                          <span className="mt-1 block text-xs text-muted-foreground">{mode.description}</span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        disabled={job.status !== "succeeded" || segments.length === 0 || estimateMutation.isPending || revisionBusy}
                        onClick={() => beginFullRevision(selectedAiMode)}
                      >
                        {estimateMutation.isPending ? "正在估算..." : "生成 AI 整理稿"}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setAiPromptDismissed(true)}>
                        跳过
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : !selectedRevision ? (
            <p className="p-4 text-sm text-muted-foreground">点击顶栏 AI 整理按钮生成。</p>
          ) : (
            <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">正在加载 AI 整理结果...</p>}>
              <RevisionCompareView
                revision={selectedRevision}
                loading={revisionsQuery.isLoading}
                busy={revisionDiffMutation.isPending || applyRevisionMutation.isPending}
                onSetAccepted={(revision, items) => revisionDiffMutation.mutate({ revisionId: revision.id, items })}
                onApply={(revision) => applyRevisionMutation.mutate(revision.id)}
                onJumpToMs={seekToMs}
              />
            </Suspense>
          )}
        </section>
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
            onConfirm={() => fullRevisionMutation.mutate(pendingRevisionMode)}
          />
        </Suspense>
      )}
      {segmentRevisionTarget && (
        <SegmentRevisionModeDialog
          busy={segmentRevisionMutation.isPending}
          onClose={() => setSegmentRevisionTarget(null)}
          onSelect={(mode) => segmentRevisionMutation.mutate({ segmentId: segmentRevisionTarget, mode })}
        />
      )}
      {toast && (
        <div
          className={cn(
            "fixed bottom-5 right-5 z-50 max-w-sm rounded-md border bg-background px-4 py-3 text-sm shadow-lg",
            toast.tone === "error"
              ? "border-destructive/30 text-destructive"
              : "border-primary/30 text-foreground"
          )}
        >
          {toast.message}
        </div>
      )}
    </main>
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
  revisingSegmentId: string | null;
  projectTerms: ProjectTerm[];
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>, segment: TranscriptSegment) => void;
};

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
  revisingSegmentId,
  projectTerms,
  onContextMenu,
}: SegmentRowProps) {
  const [draft, setDraft] = useState(segmentText(segment));
  const [saveError, setSaveError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const saveMutation = useMutation({
    mutationFn: (value: string) => updateSegment(segment.id, value),
    onSuccess: (updated) => {
      setSaveError(null);
      onSaved(updated, segmentText(segment), draft);
    },
    onError: (error) => setSaveError(toUserErrorMessage(error, "保存失败")),
  });

  useEffect(() => {
    setDraft(segmentText(segment));
  }, [segment]);

  useLayoutEffect(() => {
    resizeTextarea(textareaRef.current);
  }, [draft]);

  useEffect(() => {
    const current = segmentText(segment);
    if (draft === current) {
      return;
    }
    const timer = window.setTimeout(() => {
      saveMutation.mutate(draft);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [draft, saveMutation, segment]);

  return (
    <div
      ref={measureElement}
      data-index={virtualIndex}
      className="px-3 py-2"
      style={style}
      onContextMenu={(event) => onContextMenu(event, segment)}
    >
      <div
        className={cn(
          "grid grid-cols-[84px_minmax(0,1fr)_86px] gap-3 rounded-md border bg-background px-3 py-3 transition-colors",
          isCurrent && "border-blue-200 bg-blue-50"
        )}
      >
        <button
          className="relative pt-2 text-left text-sm font-medium text-primary hover:underline"
          title={formatTimestamp(segment.startMs, true)}
          onClick={() => onJump(segment.startMs)}
        >
          {isCurrent && <span className="absolute -left-3 top-0 h-full w-1 rounded-full bg-blue-600" />}
          [{formatTimestamp(segment.startMs)}]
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
            onChange={(event) => setDraft(event.target.value)}
            onFocus={() => onFocusSegment(segment.id)}
            onBlur={() => onFocusSegment(null)}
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
        <div className="flex items-start justify-center gap-2 pt-3">
          <button
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="AI 校对此段"
            onClick={() => onRevise(segment.id)}
            disabled={revisingSegmentId === segment.id}
          >
            {revisingSegmentId === segment.id ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
          </button>
          {saveMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : saveError ? (
            <button title={saveError} onClick={() => saveMutation.mutate(draft)}>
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
    <div className="h-[calc(100vh-178px)] min-h-[520px] overflow-auto p-4">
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

function JobStatusBadge({ status }: { status: string }) {
  if (status === "succeeded") {
    return <Badge variant="success">已完成</Badge>;
  }
  if (status === "failed") {
    return <Badge variant="destructive">失败</Badge>;
  }
  if (status === "running") {
    return <Badge variant="info">转写中</Badge>;
  }
  return <Badge variant="secondary">等待中</Badge>;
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
}) {
  const [expandedTerm, setExpandedTerm] = useState<string | null>(null);
  return (
    <section className="rounded-lg border bg-card">
      <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={onToggle}>
        <div>
          <p className="font-medium">高频词检查</p>
          <p className="mt-1 text-xs text-muted-foreground">统计 2-4 字高频片段，方便快速发现反复识别错的词。</p>
        </div>
        <Badge variant="outline">{open ? "收起" : "展开"}</Badge>
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">出现次数阈值</span>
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
          <div className="mt-3 max-h-80 overflow-auto rounded-md border">
            {loading ? (
              <p className="p-3 text-sm text-muted-foreground">正在统计...</p>
            ) : terms.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">当前阈值下暂无高频词。</p>
            ) : (
              <div className="divide-y">
                {terms.map((term) => (
                  <div key={term.term} className={cn(activeTerm === term.term && "bg-blue-50")}>
                    <div className="grid grid-cols-[minmax(0,1fr)_80px_190px] items-center gap-3 px-3 py-2 text-sm">
                      <button
                        type="button"
                        className="truncate text-left font-medium hover:underline"
                        onClick={() => setExpandedTerm(expandedTerm === term.term ? null : term.term)}
                      >
                        {term.term}
                      </button>
                      <span className="text-muted-foreground">{term.count} 次</span>
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => onLocate(term)}>
                          定位第一处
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
  const progress = getTranscriptionProgress(job.status);
  const elapsedBase = job.startedAt ?? job.createdAt;
  const elapsedSec = elapsedBase ? Math.max(0, Math.round((Date.now() - new Date(elapsedBase).getTime()) / 1000)) : 0;
  const steps = [
    "音频已转码",
    job.transport === "flash" ? "已提交极速转写" : "已提交标准转写",
    job.transport === "flash" ? "等待同步返回" : "云端识别中",
    "写入分段结果",
  ];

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

function getTranscriptionProgress(status: string) {
  if (status === "pending") {
    return 35;
  }
  if (status === "running") {
    return 70;
  }
  if (status === "failed") {
    return 70;
  }
  return 100;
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

function DataTable<T>({
  table,
  emptyText,
  onRowDoubleClick,
}: {
  table: Table<T>;
  emptyText: string;
  onRowDoubleClick?: (row: T) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <th key={header.id} className="px-4 py-3 font-medium">
                  {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y">
          {table.getRowModel().rows.length === 0 ? (
            <tr>
              <td className="px-4 py-6 text-center text-muted-foreground" colSpan={table.getAllLeafColumns().length}>
                {emptyText}
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                className="hover:bg-accent/40"
                onDoubleClick={() => onRowDoubleClick?.(row.original)}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-4 py-3 align-middle">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function DictionaryFormFields({
  form,
  onChange,
}: {
  form: DictionaryFormState;
  onChange: (next: DictionaryFormState) => void;
}) {
  const patchForm = (patch: Partial<DictionaryFormState>) => onChange({ ...form, ...patch });
  return (
    <div className="grid gap-4">
      <label className="block md:col-span-2">
        <span className="text-sm font-medium">名称</span>
        <input
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={form.name}
          onChange={(event) => patchForm({ name: event.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 pt-7 text-sm">
        <input type="checkbox" checked={form.enabled} onChange={(event) => patchForm({ enabled: event.target.checked })} />
        启用
      </label>
      <label className="block md:col-span-2">
        <span className="text-sm font-medium">描述</span>
        <textarea
          className="mt-2 min-h-24 w-full rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={form.description}
          onChange={(event) => patchForm({ description: event.target.value })}
        />
      </label>
    </div>
  );
}

function EntryDialog({
  title,
  submitLabel,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (input: CreateDictEntryRequest) => void;
}) {
  const [draft, setDraft] = useState<EntryDraft>(emptyEntryDraft);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <form
        className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(buildEntryInput(draft));
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="mt-4 space-y-4">
          <EntryDraftFields draft={draft} onChange={setDraft} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit">{submitLabel}</Button>
        </div>
      </form>
    </div>
  );
}

function ImportConflictDialog({
  dryRun,
  busy,
  onCancel,
  onSkip,
  onOverwrite,
}: {
  dryRun: DictionaryImportDryRun;
  busy: boolean;
  onCancel: () => void;
  onSkip: () => void;
  onOverwrite: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">发现 {dryRun.conflictCount} 条重复</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          本次共 {dryRun.total} 个词。重复词可以跳过，也可以覆盖已有记录。
        </p>
        <div className="mt-4 max-h-56 overflow-auto rounded-md border">
          {dryRun.conflicts.slice(0, 20).map((conflict, index) => (
            <div key={`${conflict.pattern}-${index}`} className="border-b px-3 py-2 text-sm last:border-b-0">
              <p className="font-medium">{conflict.pattern}</p>
              <p className="text-xs text-muted-foreground">
                已有：{conflict.existingReplacement}；本次：{conflict.replacement}
              </p>
            </div>
          ))}
          {dryRun.conflictCount > 20 && (
            <p className="px-3 py-2 text-xs text-muted-foreground">只显示前 20 条，其余会按你的选择处理。</p>
          )}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="outline" onClick={onSkip} disabled={busy}>
            跳过重复
          </Button>
          <Button type="button" onClick={onOverwrite} disabled={busy}>
            覆盖已有
          </Button>
        </div>
      </div>
    </div>
  );
}

function EntryDraftFields({
  draft,
  onChange,
}: {
  draft: EntryDraft;
  onChange: (next: EntryDraft) => void;
}) {
  const patch = (next: Partial<EntryDraft>) => onChange({ ...draft, ...next });
  return (
    <>
      <label className="block">
        <span className="text-sm font-medium">错词</span>
        <input
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={draft.pattern}
          onChange={(event) => patch({ pattern: event.target.value })}
          autoFocus
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">正确词</span>
        <input
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={draft.replacement}
          onChange={(event) => patch({ replacement: event.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => patch({ enabled: event.target.checked })} />
        启用
      </label>
    </>
  );
}

function renderEntryCell(
  entry: DictEntry,
  editingId: string | null,
  draft: EntryDraft,
  setDraft: (updater: (current: EntryDraft) => EntryDraft) => void,
  field: "pattern" | "replacement" | "priority",
  onSave: () => void,
  onCancel: () => void
) {
  if (editingId !== entry.id) {
    return <span>{field === "priority" ? entry.priority : entry[field]}</span>;
  }
  return (
    <input
      className="h-9 w-full rounded-md border px-2 text-sm outline-none focus:ring-2 focus:ring-ring"
      type={field === "priority" ? "number" : "text"}
      value={draft[field]}
      onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))}
      onKeyDown={(event) =>
        handleEntryEditKey(event, onSave, () => {
          setDraft(() => entryToDraft(entry));
          onCancel();
        })
      }
      autoFocus={field === "pattern"}
    />
  );
}

function handleEntryEditKey(event: ReactKeyboardEvent, onSave: () => void, onCancel: () => void) {
  if (event.key === "Enter") {
    event.preventDefault();
    onSave();
  }
  if (event.key === "Escape") {
    event.preventDefault();
    onCancel();
  }
}

function buildDictionaryInput(form: DictionaryFormState): CreateDictionaryRequest {
  return {
    name: form.name.trim(),
    scope: form.scope,
    projectId: form.scope === "project" ? form.projectId || null : null,
    description: form.description.trim() || null,
    enabled: form.enabled,
    priority: Number.parseInt(form.priority || "100", 10),
  };
}

function buildEntryInput(draft: EntryDraft): CreateDictEntryRequest {
  return {
    pattern: draft.pattern.trim(),
    replacement: draft.replacement.trim(),
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled: draft.enabled,
    note: null,
  };
}

function buildProfessionalWordEntriesFromText(text: string): CreateDictEntryRequest[] {
  const words = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (words.length === 0) {
    throw new Error("请先输入专业词，每行一个。");
  }
  if (words.length > professionalWordLimit) {
    throw new Error(`一次最多保存 ${professionalWordLimit} 个专业词。`);
  }

  return words.map((word) => {
    validateProfessionalWordForUi(word);
    return toProfessionalWordEntry(word);
  });
}

function emptyPersonalMemoryForm(): PersonalMemoryForm {
  return Object.fromEntries(personalMemorySections.map((section) => [section.key, ""])) as PersonalMemoryForm;
}

function buildPersonalMemoryMarkdown(form: PersonalMemoryForm) {
  return personalMemorySections
    .map((section) => `## ${section.heading}\n${form[section.key].trim()}`)
    .join("\n\n")
    .trim();
}

function parsePersonalMemoryMarkdown(content: string): PersonalMemoryForm {
  const form = emptyPersonalMemoryForm();
  const trimmed = content.trim();
  if (!trimmed) {
    return form;
  }

  let matched = false;
  for (const section of personalMemorySections) {
    const match = trimmed.match(new RegExp(`##\\s*${escapeRegExp(section.heading)}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`));
    if (match) {
      form[section.key] = match[1]?.trim() ?? "";
      matched = true;
    }
  }

  if (!matched) {
    form.free = trimmed;
  }
  return form;
}

function getPersonalMemoryPlaceholder(key: PersonalMemorySectionKey) {
  switch (key) {
    case "who":
      return "例如：我叫马卓成，公司叫久龙农资，主要做农资生意。";
    case "business":
      return "例如：玉米品种、农药、肥料、种植户服务、直播讲课。";
    case "products":
      return "例如：状元398、京科271、2甲4氯、BB肥。";
    case "customers":
      return "例如：黑龙江巴彦县周边种植大户、农资零售店、合作社。";
    case "style":
      return "例如：整理时保留农民能听懂的话，不要写得太官方。";
    case "protected":
      return "例如：久龙农资、状元398、京科271这些词不要乱改。";
    case "free":
      return "其他你希望 AI 长期记住的背景。";
  }
}

function toProfessionalWordEntry(word: string, enabled = true): CreateDictEntryRequest {
  return {
    pattern: word,
    replacement: word,
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled,
    note: null,
  };
}

function validateProfessionalWordForUi(word: string) {
  const length = Array.from(word).length;
  if (length < 1 || length > professionalWordMaxLength) {
    throw new Error(`专业词“${word}”长度必须是 1-10 个字。`);
  }
  if (professionalWordPunctuationPattern.test(word)) {
    throw new Error(`专业词“${word}”不能包含标点或符号，只允许文字、数字、英文字母和空格。`);
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function entryToDraft(entry: DictEntry): EntryDraft {
  return {
    pattern: entry.pattern,
    replacement: entry.replacement,
    matchType: entry.matchType,
    caseSensitive: entry.caseSensitive,
    priority: String(entry.priority),
    enabled: entry.enabled,
    note: entry.note ?? "",
  };
}

function segmentText(segment: TranscriptSegment) {
  return segment.editedText ?? segment.originalText;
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

function formatTransportName(transport: string) {
  if (transport === "flash") {
    return "极速转写";
  }
  if (transport === "standard") {
    return "标准转写";
  }
  return transport;
}

function formatRevisionModeName(mode: string) {
  if (mode === "verbatim" || mode === "sentence") {
    return "逐句整理";
  }
  if (mode === "fluent" || mode === "smooth") {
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

function formatJobStatusName(status: string) {
  if (status === "succeeded") {
    return "已完成";
  }
  if (status === "failed") {
    return "失败";
  }
  if (status === "running") {
    return "转写中";
  }
  if (status === "pending") {
    return "等待中";
  }
  return status;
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

function resizeTextarea(node: HTMLTextAreaElement | null) {
  if (!node) {
    return;
  }
  node.style.height = "auto";
  node.style.height = `${node.scrollHeight}px`;
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "AI整理稿";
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
  const rows = revision.diff.map((item, index) => {
    if (revision.mode === "doubts") {
      return `## 疑点 ${index + 1}\n\n原文：${item.originalText}\n\n建议：${item.revisedText}\n\n说明：${item.note ?? "无"}\n`;
    }
    return `## 第 ${index + 1} 段\n\n原文：${item.originalText}\n\n整理后：${item.revisedText}\n`;
  });
  return `${title}\n\n${rows.join("\n")}`;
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

function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatRelativeTime(value: string) {
  const diffMs = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diffMs)) {
    return formatDate(value);
  }
  const minutes = Math.max(0, Math.floor(diffMs / 60000));
  if (minutes < 1) {
    return "刚刚";
  }
  if (minutes < 60) {
    return `${minutes} 分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days} 天前`;
  }
  return formatDate(value);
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

function formatDuration(value: number) {
  const totalSeconds = Math.max(0, Math.round(value));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<ProjectListPage />} />
      <Route path="/projects/new" element={<NewProjectPage />} />
      <Route path="/projects/:id" element={<ProjectDetailPage />} />
      <Route path="/dictionaries" element={<DictionaryListPage />} />
      <Route path="/dictionaries/new" element={<NewDictionaryPage />} />
      <Route path="/dictionaries/:id" element={<DictionaryDetailPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/jobs/:id" element={<JobPage />} />
    </Routes>
  );
}
