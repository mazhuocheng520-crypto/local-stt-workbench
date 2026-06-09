import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiUrl, cancelBatchJob, listBatchJobs, retryBatchJob } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { useDocumentTitle } from "./_shared";

type BatchStatusFilter = "all" | "pending" | "running" | "succeeded" | "failed" | "cancelled";

const batchStatusFilters: Array<{ value: BatchStatusFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "pending", label: "等待中" },
  { value: "running", label: "进行中" },
  { value: "succeeded", label: "已完成" },
  { value: "failed", label: "失败" },
  { value: "cancelled", label: "已取消" },
];

export function BatchJobsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<BatchStatusFilter>("all");
  const jobsQuery = useQuery({
    queryKey: ["batch-jobs"],
    queryFn: listBatchJobs,
    refetchInterval: (query) => (query.state.data?.some((job) => job.status === "pending" || job.status === "running") ? 2000 : false),
  });
  useDocumentTitle("批处理任务");

  const cancelMutation = useMutation({
    mutationFn: cancelBatchJob,
    onSuccess: async () => {
      toast({ tone: "success", message: "批处理任务已取消" });
      await queryClient.invalidateQueries({ queryKey: ["batch-jobs"] });
    },
  });
  const retryMutation = useMutation({
    mutationFn: retryBatchJob,
    onSuccess: async () => {
      toast({ tone: "success", message: "已创建重试任务" });
      await queryClient.invalidateQueries({ queryKey: ["batch-jobs"] });
    },
  });

  const jobs = useMemo(() => jobsQuery.data ?? [], [jobsQuery.data]);
  const filteredJobs = useMemo(
    () => (statusFilter === "all" ? jobs : jobs.filter((job) => job.status === statusFilter)),
    [jobs, statusFilter]
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <header className="rounded-lg border bg-card p-4">
        <h1 className="text-2xl font-semibold">批处理任务</h1>
        <p className="mt-1 text-sm text-muted-foreground">查看批量转写、导出和删除的进度。</p>
      </header>

      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap gap-2 border-b p-4" aria-label="批处理任务状态筛选">
          {batchStatusFilters.map((filter) => {
            const active = statusFilter === filter.value;
            const count = filter.value === "all" ? jobs.length : jobs.filter((job) => job.status === filter.value).length;
            return (
              <button
                key={filter.value}
                type="button"
                className={[
                  "min-h-10 rounded-md border px-3 text-sm font-medium transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent",
                ].join(" ")}
                aria-pressed={active}
                onClick={() => setStatusFilter(filter.value)}
              >
                {filter.label}（{count}）
              </button>
            );
          })}
        </div>
        {jobs.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">暂无批处理任务。</p>
        ) : filteredJobs.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">这个状态下暂时没有任务。</p>
        ) : (
          <div className="divide-y">
            {filteredJobs.map((job) => {
              const percent = job.total > 0 ? Math.round(((job.done + job.failed) / job.total) * 100) : 0;
              const payload = parseBatchPayload(job.payloadJson);
              return (
                <article key={job.id} className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_240px] md:items-center">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-medium">{formatBatchType(job.type)}</h2>
                      <Badge variant={job.status === "failed" ? "destructive" : job.status === "succeeded" ? "success" : "outline"}>
                        {formatBatchStatus(job.status)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      已完成 {job.done} / 失败 {job.failed} / 总计 {job.total}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{describeBatchWait(job)}</p>
                    {payload.result && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        已生成 {payload.result.exportedFiles} 个文件的 zip：{payload.result.filename}（{formatBytes(payload.result.sizeBytes)}）
                      </p>
                    )}
                    {payload.failures && payload.failures.length > 0 && (
                      <details className="mt-2 rounded-md border bg-background p-3 text-sm">
                        <summary className="cursor-pointer font-medium">查看失败详情（{payload.failures.length} 条）</summary>
                        <ul className="mt-2 space-y-1 text-muted-foreground">
                          {payload.failures.slice(0, 10).map((failure) => (
                            <li key={failure.itemId}>
                              {failure.itemId}：{failure.message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    <div className="mt-3 h-2 rounded-full bg-muted">
                      <div className="h-2 rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-start gap-2 md:justify-end">
                    {job.type === "export" && payload.result && (
                      <Button asChild type="button" size="sm">
                        <a href={apiUrl(`/api/batch-jobs/${job.id}/download`)} download>
                          下载 zip
                        </a>
                      </Button>
                    )}
                    {(job.status === "pending" || job.status === "running") && (
                      <Button type="button" variant="outline" size="sm" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate(job.id)}>
                        取消
                      </Button>
                    )}
                    {(job.status === "failed" || job.status === "cancelled") && (
                      <Button type="button" size="sm" disabled={retryMutation.isPending} onClick={() => retryMutation.mutate(job.id)}>
                        重试
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function formatBatchType(type: string) {
  if (type === "transcribe") return "批量转写";
  if (type === "export") return "批量导出";
  if (type === "delete") return "批量删除";
  return "批量上传";
}

function formatBatchStatus(status: string) {
  if (status === "pending") return "等待中";
  if (status === "running") return "进行中";
  if (status === "succeeded") return "已完成";
  if (status === "cancelled") return "已取消";
  return "失败";
}

function describeBatchWait(job: { status: string; type: string; createdAt: string; done: number; failed: number; total: number }) {
  if (job.status === "succeeded") {
    return "任务已完成，导出任务可以在右侧下载结果。";
  }
  if (job.status === "failed") {
    return "任务有失败项，可以展开失败详情后重试。";
  }
  if (job.status === "cancelled") {
    return "任务已取消，没有继续处理。";
  }

  const processed = job.done + job.failed;
  const elapsedSec = Math.max(0, Math.round((Date.now() - Date.parse(job.createdAt)) / 1000));
  const hint =
    job.type === "transcribe"
      ? "转写要看音频长度，长音频可能需要几分钟。"
      : job.type === "export"
        ? "导出通常 1 分钟内生成 zip 文件。"
        : job.type === "delete"
          ? "删除通常几十秒内完成。"
          : "上传速度取决于文件大小和网络。";

  return `正在处理 ${processed}/${job.total}，已等待 ${formatElapsed(elapsedSec)}。${hint}`;
}

type BatchPayloadView = {
  result?: {
    filename: string;
    sizeBytes: number;
    exportedFiles: number;
  };
  failures?: Array<{
    itemId: string;
    message: string;
  }>;
};

function parseBatchPayload(payloadJson: string): BatchPayloadView {
  try {
    return JSON.parse(payloadJson) as BatchPayloadView;
  } catch {
    return {};
  }
}

function formatBytes(bytes: number) {
  if (bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(value >= 10 || exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

function formatElapsed(seconds: number) {
  if (seconds < 60) {
    return `${Math.max(1, seconds)} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  return remain > 0 ? `${minutes} 分 ${remain} 秒` : `${minutes} 分钟`;
}
