import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cancelBatchJob, listBatchJobs, retryBatchJob } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { useDocumentTitle } from "./_shared";

export function BatchJobsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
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

  const jobs = jobsQuery.data ?? [];

  return (
    <div className="space-y-4 animate-fade-in">
      <header className="rounded-lg border bg-card p-4">
        <h1 className="text-2xl font-semibold">批处理任务</h1>
        <p className="mt-1 text-sm text-muted-foreground">查看批量转写、导出和删除的进度。</p>
      </header>

      <section className="rounded-lg border bg-card">
        {jobs.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">暂无批处理任务。</p>
        ) : (
          <div className="divide-y">
            {jobs.map((job) => {
              const percent = job.total > 0 ? Math.round(((job.done + job.failed) / job.total) * 100) : 0;
              return (
                <article key={job.id} className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_220px] md:items-center">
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
                    <div className="mt-3 h-2 rounded-full bg-muted">
                      <div className="h-2 rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-start gap-2 md:justify-end">
                    {(job.status === "pending" || job.status === "running") && (
                      <Button type="button" variant="outline" size="sm" onClick={() => cancelMutation.mutate(job.id)}>
                        取消
                      </Button>
                    )}
                    {(job.status === "failed" || job.status === "cancelled") && (
                      <Button type="button" size="sm" onClick={() => retryMutation.mutate(job.id)}>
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
  return "有失败";
}
