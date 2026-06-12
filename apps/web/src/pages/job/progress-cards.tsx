import type { TranscriptJob, TranscriptRevision } from "@local-stt/shared";
import { Link } from "react-router-dom";
import { Copy, Loader2, RotateCcw, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDuration, formatJobStatusName, formatTransportName } from "../_shared";
import type { PrecheckGuidance, WorkbenchProgressStep } from "../job-helpers";
import { formatProviderName, getFailedBatchCategoryStats, revisionErrorCategoryClasses, revisionErrorCategoryLabels } from "./shared";

export function WorkbenchProgressBar({
  steps,
  pendingPrecheckCount,
  precheckBusy,
  onRunPrecheck,
  onOpenPending,
  onStartRevision,
  onExport,
}: {
  steps: WorkbenchProgressStep[];
  pendingPrecheckCount: number;
  precheckBusy: boolean;
  onRunPrecheck: () => void;
  onOpenPending: () => void;
  onStartRevision: () => void;
  onExport: () => void;
}) {
  const precheckStep = steps.find((step) => step.id === "precheck");
  const revisionStep = steps.find((step) => step.id === "revision");
  const exportStep = steps.find((step) => step.id === "export");

  return (
    <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5 text-sm">
        {steps.map((step, index) => (
          <div key={step.id} className="flex items-center gap-1.5">
            <div
              className={cn(
                "flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs",
                step.status === "done" && "border-emerald-200 bg-emerald-50 text-emerald-900",
                step.status === "current" && "border-primary/40 bg-primary/10 text-primary",
                step.status === "pending" && "bg-muted/40 text-muted-foreground"
              )}
            >
              <span className="font-medium">{step.status === "done" ? "✓" : index + 1}</span>
              <span>{step.label}</span>
              {step.status === "current" ? <Badge variant="outline">进行中</Badge> : null}
            </div>
            {index < steps.length - 1 ? <span className="text-xs text-muted-foreground">→</span> : null}
          </div>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {pendingPrecheckCount > 0 ? (
            <span className="text-xs text-muted-foreground">{pendingPrecheckCount} 项待处理</span>
          ) : null}
          {precheckStep?.status === "current" ? (
            <Button
              type="button"
              size="sm"
              variant={precheckStep.action === "open_pending" ? "outline" : "default"}
              disabled={precheckBusy && precheckStep.action === "run_precheck"}
              onClick={precheckStep.action === "open_pending" ? onOpenPending : onRunPrecheck}
            >
              {precheckBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {precheckStep.action === "open_pending" ? "处理疑点" : "开始词组核对"}
            </Button>
          ) : null}
          {revisionStep?.status === "current" ? (
            <Button type="button" size="sm" onClick={onStartRevision}>
              开始整理
            </Button>
          ) : null}
          {exportStep?.status === "current" ? (
            <Button type="button" size="sm" title="格式可在右上「导出」菜单调整" onClick={onExport}>
              按偏好导出
            </Button>
          ) : null}
        </div>
    </div>
  );
}

export function PrecheckGuidanceDialog({
  guidance,
  busy,
  onPrimary,
  onSkip,
  onCancel,
}: {
  guidance: PrecheckGuidance;
  busy: boolean;
  onPrimary: () => void;
  onSkip: () => void;
  onCancel: () => void;
}) {
  const primaryBusy = busy && guidance.primaryAction === "start_precheck";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{guidance.title}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{guidance.description}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button type="button" variant="outline" onClick={onSkip}>
            跳过核对直接整理
          </Button>
          <Button type="button" disabled={primaryBusy} onClick={onPrimary}>
            {primaryBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {guidance.primaryLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}


export function RevisionProgressCard({
  revision,
  cancelBusy,
  onCancel,
}: {
  revision: TranscriptRevision;
  cancelBusy: boolean;
  onCancel: () => void;
}) {
  const detail = (revision.progressDetail ?? {}) as {
    totalBatches?: unknown;
    completedBatches?: unknown;
    currentBatch?: unknown;
    completedSteps?: unknown;
    pendingSteps?: unknown;
    streamContent?: unknown;
    streamContentTruncated?: unknown;
  };
  const completedSteps = Array.isArray(detail.completedSteps)
    ? detail.completedSteps.filter((item): item is string => typeof item === "string")
    : [];
  const pendingSteps = Array.isArray(detail.pendingSteps)
    ? detail.pendingSteps.filter((item): item is string => typeof item === "string")
    : [];
  const percent = Math.max(0, Math.min(100, revision.progressPercent ?? 0));
  const currentStep = revision.progressStep ?? "准备数据";
  const currentBatch = typeof detail.currentBatch === "number" ? detail.currentBatch : null;
  const totalBatches = typeof detail.totalBatches === "number" ? detail.totalBatches : null;
  const streamContent = typeof detail.streamContent === "string" ? detail.streamContent : "";
  const streamContentTruncated = detail.streamContentTruncated === true;

  return (
    <div className="p-4">
      <div className="rounded-lg border bg-muted/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <h3 className="font-semibold">AI 整理进行中</h3>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted-foreground">
              {revision.estimatedRemainingSeconds != null ? `预估剩余 ${formatRemainingSeconds(revision.estimatedRemainingSeconds)}` : "正在估时"}
            </span>
            <Button type="button" variant="outline" size="sm" disabled={cancelBusy} onClick={onCancel}>
              取消
            </Button>
          </div>
        </div>
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
        </div>
        <div className="mt-1 text-right text-sm text-muted-foreground">{percent}%</div>
        <div className="mt-3 space-y-2 text-sm">
          <p>
            当前步骤：{currentStep}
            {currentBatch && totalBatches ? `（第 ${currentBatch}/${totalBatches} 批）` : ""}
          </p>
          {completedSteps.length > 0 && <p className="text-muted-foreground">已完成：{completedSteps.map((step) => `✓ ${step}`).join("  ")}</p>}
          {currentStep && <p className="text-muted-foreground">进行中：⏳ {currentStep}</p>}
          {pendingSteps.length > 0 && <p className="text-muted-foreground">待处理：{pendingSteps.join(" / ")}</p>}
        </div>
        {streamContent && (
          <div className="mt-4 rounded-md border bg-background">
            <div className="flex items-center justify-between border-b px-3 py-2 text-xs text-muted-foreground">
              <span>LLM 实时输出</span>
              {streamContentTruncated && <span>仅显示最新部分</span>}
            </div>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-3 text-xs leading-relaxed text-foreground">
              {streamContent}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

function formatRemainingSeconds(value: number) {
  const safe = Math.max(0, Math.round(value));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}


export function JobFailureRecoveryPanel({ job, onCopyDetails }: { job: TranscriptJob; onCopyDetails: () => void }) {
  return (
    <section className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="destructive">转写失败</Badge>
            <span className="text-xs text-muted-foreground">
              {formatProviderName(job.provider)} / {formatTransportName(job.transport)}
            </span>
          </div>
          <h2 className="mt-3 font-semibold text-destructive">这次转写没有完成</h2>
          <p className="mt-2 break-words leading-6 text-muted-foreground">
            {job.errorMessage ?? "服务没有返回具体错误。请先检查设置，再回到项目重新发起转写。"}
          </p>
          {job.progressMessage && job.progressMessage !== job.errorMessage ? (
            <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">{job.progressMessage}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 lg:justify-end">
          <Button asChild variant="outline" size="sm">
            <Link to="/app/settings">
              <Settings className="mr-2 h-4 w-4" />
              检查设置
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={job.projectId ? `/app/projects/${job.projectId}` : "/app"}>
              <RotateCcw className="mr-2 h-4 w-4" />
              回项目重试
            </Link>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onCopyDetails}>
            <Copy className="mr-2 h-4 w-4" />
            复制诊断
          </Button>
        </div>
      </div>
    </section>
  );
}

export function RevisionErrorCategoryBadges({ revision }: { revision: TranscriptRevision }) {
  const stats = getFailedBatchCategoryStats(revision);
  if (stats.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {stats.map(({ category, count }) => (
        <Badge key={category} variant="outline" className={cn("rounded-md", revisionErrorCategoryClasses[category])}>
          {revisionErrorCategoryLabels[category]} × {count}
        </Badge>
      ))}
    </div>
  );
}

export function TranscriptionProgressCard({ job }: { job: TranscriptJob }) {
  const stageIndex = getTranscriptionStageIndex(job.status);
  const progress = getTranscriptionProgress(job);
  const elapsedBase = job.startedAt ?? job.createdAt;
  const elapsedSec = elapsedBase ? Math.max(0, Math.round((Date.now() - new Date(elapsedBase).getTime()) / 1000)) : 0;
  const steps = [
    "音频已转码",
    job.transport === "flash" ? "已提交极速转写" : "已提交标准转写",
    job.transport === "flash" ? "等待同步返回" : "云端识别中",
    "写入分段结果",
  ];

  const statusMessage = job.progressMessage ?? steps[stageIndex];
  const durationText = job.durationSec ? `音频总时长 ${formatDuration(job.durationSec)}；` : "";
  const estimateText = buildTranscriptionEstimate(job, elapsedSec);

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
          {job.status !== "failed" && (
            <p className="mt-1 text-xs text-muted-foreground">
              {statusMessage}；{durationText}已等待 {formatDuration(elapsedSec)}；{estimateText}
            </p>
          )}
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

function getTranscriptionProgress(job: TranscriptJob) {
  if (typeof job.progressPercent === "number") {
    return Math.max(0, Math.min(100, job.progressPercent));
  }
  if (job.status === "pending") {
    return 35;
  }
  if (job.status === "running") {
    return 70;
  }
  if (job.status === "failed") {
    return 70;
  }
  return 100;
}

function buildTranscriptionEstimate(job: TranscriptJob, elapsedSec: number) {
  if (job.status === "pending") {
    return "正在提交，通常 1 分钟内进入识别";
  }
  if (job.status === "running") {
    if (job.durationSec && job.durationSec <= 300) {
      return "短音频通常还需要 1-3 分钟";
    }
    if (job.durationSec && job.durationSec <= 3600) {
      return "一般还需要几分钟，请不要关闭后端服务";
    }
    return `长音频会更久，当前已等待 ${formatDuration(elapsedSec)}`;
  }
  return job.status === "succeeded" ? "已完成" : "失败后可回到项目页重新转写";
}
