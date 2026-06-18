import type { TranscriptRevision } from "@local-stt/shared";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getFailedBatchCategoryStats, revisionErrorCategoryClasses, revisionErrorCategoryLabels } from "./shared";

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
              {revision.estimatedRemainingSeconds != null ? `预计剩余 ${formatRemainingSeconds(revision.estimatedRemainingSeconds)}` : "正在估时"}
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
          {currentStep && <p className="text-muted-foreground">进行中：{currentStep}</p>}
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

export function RevisionErrorCategoryBadges({ revision }: { revision: TranscriptRevision }) {
  const stats = getFailedBatchCategoryStats(revision);
  if (stats.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {stats.map(({ category, count }) => (
        <Badge key={category} variant="outline" className={cn("rounded-md", revisionErrorCategoryClasses[category])}>
          {revisionErrorCategoryLabels[category]} x {count}
        </Badge>
      ))}
    </div>
  );
}
