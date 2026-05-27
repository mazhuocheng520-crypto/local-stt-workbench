import { Link } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileAudio,
  Github,
  PencilLine,
  ShieldCheck,
  Sparkles,
  Upload,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarketingLayout } from "@/components/marketing-layout";
import { useDisplayMode } from "@/lib/display-mode-core";
import { useDocumentTitle } from "./_shared";

const capabilities = [
  {
    icon: FileAudio,
    title: "保真转写",
    text: "上传音频或视频，先转成稳定的 MP3，再用豆包语音识别生成逐字稿。",
  },
  {
    icon: PencilLine,
    title: "边听边校",
    text: "按片段回听、改字、补术语，适合长课程和访谈慢慢打磨。",
  },
  {
    icon: Sparkles,
    title: "AI 整理",
    text: "逐字稿确认后，再生成重点、提纲、复习笔记和导出稿。",
  },
] as const;

const workflowSteps = [
  { icon: Upload, title: "上传", text: "音视频文件进入本机项目" },
  { icon: Workflow, title: "转写", text: "音视频处理器 (FFmpeg) + 豆包语音识别自动处理" },
  { icon: PencilLine, title: "校对", text: "边听边改，自动沉淀错词本" },
  { icon: Download, title: "导出", text: "笔记格式 (.md) / TXT 直接拿走" },
] as const;

const featureBlocks = [
  {
    title: "参考资料 + 个人记忆",
    text: "把品牌词、人名、地名、业务背景和常用表达放进记忆中心，校对和 AI 整理时更贴近你的真实语境。",
    image: "/marketing/feature-memory.png",
    alt: "记忆中心里的参考资料和个人记忆示例",
    aspect: "aspect-[754/239]",
  },
  {
    title: "项目分组管理",
    text: "每组课程、访谈或会议都能单独建项目，资料、音频、术语和转写历史不会混在一起。",
    image: "/marketing/feature-projects.png",
    alt: "项目列表和项目分组管理界面示例",
    aspect: "aspect-[754/239]",
  },
  {
    title: "工作台式校对",
    text: "转写结果按片段显示，当前播放段高亮，改过的内容保留历史，适合长时间认真处理。",
    image: "/marketing/feature-proofread.png",
    alt: "边听边改的转写工作台界面示例",
    aspect: "aspect-[754/318]",
  },
  {
    title: "本地数据可控",
    text: "项目元数据保存在本机 SQLite，上传文件留在本机项目目录；只有转写所需音频会按配置走你的服务商。",
    image: "/marketing/feature-local.png",
    alt: "本地数据保存和项目文件管理示意图",
    aspect: "aspect-[754/318]",
  },
] as const;

const faqItems = [
  ["数据存在哪？", "默认在项目根目录的 data/ 下，数据库是本机 SQLite，项目文件按项目 ID 分目录保存。"],
  ["需要联网吗？", "本机界面和数据库不需要公网服务；调用豆包语音识别、火山云盘和 AI 服务时需要联网。"],
  ["一小时录音大约多少钱？", "费用取决于你自己的豆包语音识别和 AI 服务配置，本工具不内置收费或额度系统。"],
  ["转写失败怎么办？", "先看设置页的语音识别 / 火山云盘测试，再看操作历史和后端日志。失败任务不会删除原始文件。"],
  ["能用 OpenAI Whisper 吗？", "当前主线是豆包语音识别。后续可以扩展 Whisper 或本地模型。"],
] as const;

export function LandingPage() {
  useDocumentTitle("听课记 · 本地版");
  const { mode } = useDisplayMode();
  const showTechnicalStack = mode !== "simple";

  return (
    <MarketingLayout>
      <main>
        <section id="product" className="relative overflow-hidden border-b border-border bg-slate-950">
          <img
            src="/marketing/hero-poster.png"
            alt="听课记把录音转成可校对逐字稿的界面海报"
            className="absolute inset-y-0 right-0 h-full w-full object-cover opacity-45 sm:opacity-65 lg:w-[72%]"
          />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,#ffffff_0%,rgba(255,255,255,0.95)_34%,rgba(255,255,255,0.58)_58%,rgba(255,255,255,0.12)_100%)] dark:bg-[linear-gradient(90deg,hsl(var(--background))_0%,hsl(var(--background)/0.92)_34%,hsl(var(--background)/0.62)_58%,hsl(var(--background)/0.14)_100%)]" />
          <div className="brand-grid pointer-events-none absolute inset-0 opacity-45" />
          <div className="relative mx-auto grid min-h-[560px] w-full max-w-7xl items-start gap-10 px-4 py-16 sm:min-h-[620px] sm:px-6 sm:py-12 lg:grid-cols-[minmax(0,0.88fr)_minmax(360px,1.12fr)] lg:items-center lg:px-8">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200/80 bg-white/80 px-3 py-1 text-sm text-slate-600 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/10 dark:text-slate-200">
                <ShieldCheck className="h-4 w-4 text-cyan-600 dark:text-cyan-300" />
                本地运行 · 数据不出本机
              </div>
              <h1 className="mt-7 max-w-[19rem] break-words text-[2rem] font-semibold leading-[1.12] tracking-normal text-slate-950 [text-wrap:balance] [word-break:break-all] sm:max-w-none sm:text-5xl sm:leading-[1.08] lg:text-6xl dark:text-white">
                把录音变成可以慢慢校对的逐字稿
              </h1>
              <p className="mt-6 max-w-[21rem] break-words text-base leading-7 text-slate-600 sm:max-w-2xl sm:text-lg sm:leading-8 dark:text-slate-200">
                课程、访谈、会议录音上传到本机，自动转 MP3、用豆包语音识别、边听边改、AI 整理。全程在你电脑上完成。
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg" className="h-11 bg-gradient-to-b from-indigo-500 to-indigo-600 shadow-inner hover:from-indigo-600 hover:to-indigo-700">
                  <Link to="/app">
                    进入工作台
                    <ArrowRight className="h-5 w-5" />
                  </Link>
                </Button>
                {showTechnicalStack && (
                  <Button asChild size="lg" variant="outline" className="h-11">
                    <a href="#tech">
                      <Github className="h-5 w-5" />
                      查看技术栈
                    </a>
                  </Button>
                )}
              </div>
              <div className="mt-7 flex flex-wrap gap-3 text-sm text-slate-600 dark:text-slate-200">
                {["单机部署", "数据本地 SQLite", "开源 MIT"].map((item) => (
                  <span key={item} className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-300" />
                    {item}
                  </span>
                ))}
              </div>
            </div>
            <div className="hidden lg:block" aria-hidden="true" />
          </div>
        </section>

        <section className="mx-auto w-full max-w-7xl px-4 py-24 sm:px-6 lg:px-8">
          <div className="grid gap-4 md:grid-cols-3">
            {capabilities.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="rounded-2xl border border-border bg-card p-6 shadow-sm transition-colors hover:bg-accent/40">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h2 className="mt-5 text-lg font-semibold">{item.title}</h2>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.text}</p>
                </div>
              );
            })}
          </div>
        </section>

        <section id="flow" className="border-y border-border bg-muted/30">
          <div className="mx-auto w-full max-w-7xl px-4 py-24 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-primary">工作流</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-normal">从文件到可用稿，只走四步</h2>
            </div>
            <div className="mt-10 grid gap-4 md:grid-cols-4">
              {workflowSteps.map((item, index) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="relative rounded-2xl border border-border bg-card p-5 shadow-sm">
                    <span className="text-xs font-medium text-muted-foreground">0{index + 1}</span>
                    <div className="mt-6 flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-4 font-semibold">{item.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.text}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-7xl space-y-16 px-4 py-24 sm:px-6 lg:px-8">
          {featureBlocks.map((item, index) => {
            const imageOnLeft = index % 2 === 1;
            return (
              <div
                key={item.title}
                className="grid items-center gap-8 rounded-2xl border border-border bg-card/70 p-4 shadow-sm shadow-indigo-950/5 backdrop-blur sm:p-6 lg:grid-cols-2"
              >
                <div className={imageOnLeft ? "lg:order-2 lg:pl-6" : "lg:pr-6"}>
                  <p className="text-sm font-medium text-primary">能力 {index + 1}</p>
                  <h2 className="mt-3 text-3xl font-semibold tracking-normal">{item.title}</h2>
                  <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground">{item.text}</p>
                </div>
                <div className={imageOnLeft ? "lg:order-1" : undefined}>
                  <img
                    src={item.image}
                    alt={item.alt}
                    className={`${item.aspect} w-full rounded-xl border border-indigo-100/70 object-cover shadow-lg shadow-indigo-950/10 dark:border-white/10`}
                    loading="lazy"
                  />
                </div>
              </div>
            );
          })}
        </section>

        {showTechnicalStack && (
          <section id="tech" className="border-y border-border bg-muted/30">
            <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
              <p className="text-sm font-medium text-muted-foreground">技术栈</p>
              <div className="mt-5 flex flex-wrap gap-3">
                {["React", "Vite", "Fastify", "SQLite", "豆包语音识别 (ASR)", "火山云盘 (TOS)", "音视频处理器 (FFmpeg)"].map((item) => (
                  <span key={item} className="rounded-full border border-border bg-card px-4 py-2 text-sm font-medium shadow-sm">
                    {item}
                  </span>
                ))}
              </div>
            </div>
          </section>
        )}

        <section id="faq" className="mx-auto w-full max-w-4xl px-4 py-24 sm:px-6 lg:px-8">
          <div className="text-center">
            <p className="text-sm font-medium text-primary">FAQ</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-normal">使用前常见问题</h2>
          </div>
          <div className="mt-10 divide-y divide-border rounded-2xl border border-border bg-card shadow-sm">
            {faqItems.map(([question, answer]) => (
              <details key={question} className="group p-5">
                <summary className="cursor-pointer list-none font-medium group-open:text-primary">{question}</summary>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
    </MarketingLayout>
  );
}
