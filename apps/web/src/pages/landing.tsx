import { Link } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Database,
  Download,
  FileAudio,
  FileText,
  Github,
  HardDrive,
  PencilLine,
  ShieldCheck,
  Sparkles,
  Upload,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarketingLayout } from "@/components/marketing-layout";
import { StatusPill } from "@/components/status-pill";
import { useDocumentTitle } from "./_shared";

const capabilities = [
  {
    icon: FileAudio,
    title: "保真转写",
    text: "上传音频或视频，先转成稳定的 MP3，再走豆包 ASR 生成逐字稿。",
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
  { icon: Workflow, title: "转写", text: "FFmpeg + 豆包 ASR 自动处理" },
  { icon: PencilLine, title: "校对", text: "边听边改，自动沉淀错词本" },
  { icon: Download, title: "导出", text: "Markdown / TXT 直接拿走" },
] as const;

const featureBlocks = [
  {
    title: "专业词典 + 个人记忆",
    text: "把品牌词、人名、地名、业务背景和常用表达放进记忆中心，校对和 AI 整理时更贴近你的真实语境。",
    icon: BookOpen,
  },
  {
    title: "项目分组管理",
    text: "每组课程、访谈或会议都能单独建项目，资料、音频、术语和转写历史不会混在一起。",
    icon: Database,
  },
  {
    title: "工作台式校对",
    text: "转写结果按片段显示，当前播放段高亮，改过的内容保留历史，适合长时间认真处理。",
    icon: FileText,
  },
  {
    title: "本地数据可控",
    text: "项目元数据保存在本机 SQLite，上传文件留在本机项目目录；只有转写所需音频会按配置走你的服务商。",
    icon: HardDrive,
  },
] as const;

const faqItems = [
  ["数据存在哪？", "默认在项目根目录的 data/ 下，数据库是本机 SQLite，项目文件按项目 ID 分目录保存。"],
  ["需要联网吗？", "本机界面和数据库不需要公网服务；调用豆包 ASR、TOS、LLM 时需要联网。"],
  ["一小时录音大约多少钱？", "费用取决于你自己的豆包 ASR 和大模型配置，本工具不内置收费或额度系统。"],
  ["转写失败怎么办？", "先看设置页的 ASR / TOS 测试，再看操作历史和后端日志。失败任务不会删除原始文件。"],
  ["能用 OpenAI Whisper 吗？", "当前主线是豆包 ASR。后续可以在 provider 层扩展 Whisper 或本地模型。"],
] as const;

function ProductMockup() {
  return (
    <div className="rounded-2xl border border-border bg-card p-2 shadow-2xl shadow-zinc-900/10 dark:shadow-black/40">
      <div className="rounded-xl border border-border bg-background">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="h-3 w-3 rounded-full bg-rose-400" />
          <span className="h-3 w-3 rounded-full bg-amber-400" />
          <span className="h-3 w-3 rounded-full bg-emerald-400" />
          <span className="ml-3 text-xs text-muted-foreground">本地工作台</span>
        </div>
        <div className="grid gap-0 md:grid-cols-[180px_minmax(0,1fr)]">
          <div className="hidden border-r border-border bg-muted/30 p-4 md:block">
            <div className="mb-5 h-8 w-28 rounded-lg bg-primary/15" />
            {["项目", "记忆", "设置"].map((item, index) => (
              <div
                key={item}
                className={`mb-2 h-9 rounded-lg ${index === 0 ? "bg-primary text-primary-foreground" : "bg-background"}`}
              />
            ))}
          </div>
          <div className="p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="h-6 w-40 rounded bg-foreground/12" />
                <div className="mt-3 h-3 w-64 max-w-full rounded bg-muted" />
              </div>
              <div className="h-9 w-24 rounded-lg bg-primary" />
            </div>
            <div className="mt-6 grid gap-3">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="rounded-xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="h-4 w-48 max-w-full rounded bg-foreground/12" />
                      <div className="mt-3 h-3 w-72 max-w-full rounded bg-muted" />
                    </div>
                    <StatusPill tone={index === 0 ? "info" : index === 1 ? "success" : "neutral"}>
                      {index === 0 ? "处理中" : index === 1 ? "已完成" : "待处理"}
                    </StatusPill>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  useDocumentTitle("听课记 · 本地版");

  return (
    <MarketingLayout>
      <main>
        <section id="product" className="relative overflow-hidden">
          <div className="brand-grid pointer-events-none absolute inset-0 opacity-70" />
          <div className="relative mx-auto grid min-h-[calc(100vh-4rem)] w-full max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)] lg:px-8">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-sm text-muted-foreground shadow-sm">
                <ShieldCheck className="h-4 w-4 text-primary" />
                本地运行 · 数据不出本机
              </div>
              <h1 className="mt-7 max-w-4xl text-4xl font-semibold leading-[1.08] tracking-normal text-foreground sm:text-5xl lg:text-6xl">
                把录音变成可以慢慢校对的逐字稿
              </h1>
              <p className="mt-6 max-w-2xl text-lg leading-8 text-muted-foreground">
                课程、访谈、会议录音上传到本机，自动转 MP3、走豆包 ASR、边听边改、AI 整理。全程在你电脑上完成。
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg" className="h-11 bg-gradient-to-b from-indigo-500 to-indigo-600 shadow-inner hover:from-indigo-600 hover:to-indigo-700">
                  <Link to="/app">
                    进入工作台
                    <ArrowRight className="h-5 w-5" />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="h-11">
                  <a href="#tech">
                    <Github className="h-5 w-5" />
                    查看技术栈
                  </a>
                </Button>
              </div>
              <div className="mt-7 flex flex-wrap gap-3 text-sm text-muted-foreground">
                {["单机部署", "数据本地 SQLite", "开源 MIT"].map((item) => (
                  <span key={item} className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    {item}
                  </span>
                ))}
              </div>
            </div>
            <ProductMockup />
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

        <section className="mx-auto w-full max-w-7xl space-y-24 px-4 py-28 sm:px-6 lg:px-8">
          {featureBlocks.map((item, index) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="grid items-center gap-8 lg:grid-cols-2">
                <div className={index % 2 === 1 ? "lg:order-2" : undefined}>
                  <p className="text-sm font-medium text-primary">能力 {index + 1}</p>
                  <h2 className="mt-3 text-3xl font-semibold tracking-normal">{item.title}</h2>
                  <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground">{item.text}</p>
                </div>
                <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                    <Icon className="h-8 w-8" />
                  </div>
                  <div className="mt-8 space-y-3">
                    {Array.from({ length: 4 }).map((_, lineIndex) => (
                      <div key={lineIndex} className="h-3 rounded-full bg-muted" style={{ width: `${92 - lineIndex * 12}%` }} />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </section>

        <section id="tech" className="border-y border-border bg-muted/30">
          <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
            <p className="text-sm font-medium text-muted-foreground">技术栈</p>
            <div className="mt-5 flex flex-wrap gap-3">
              {["React", "Vite", "Fastify", "SQLite", "豆包 ASR", "TOS", "FFmpeg"].map((item) => (
                <span key={item} className="rounded-full border border-border bg-card px-4 py-2 text-sm font-medium shadow-sm">
                  {item}
                </span>
              ))}
            </div>
          </div>
        </section>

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
