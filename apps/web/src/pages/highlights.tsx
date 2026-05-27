import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getJob, listJobHighlights, updateSegmentMark, exportJobHighlights } from "@/lib/api";
import { triggerBrowserDownload } from "@/lib/download";
import { useToast } from "@/lib/toast";
import { formatDuration, useDocumentTitle } from "./_shared";

export function HighlightsPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const jobQuery = useQuery({ queryKey: ["job", id], queryFn: () => getJob(id!), enabled: Boolean(id) });
  const highlightsQuery = useQuery({
    queryKey: ["job", id, "highlights"],
    queryFn: () => listJobHighlights(id!),
    enabled: Boolean(id),
  });

  useDocumentTitle(jobQuery.data?.mediaName ? `精华页 · ${jobQuery.data.mediaName}` : "精华页");

  const noteMutation = useMutation({
    mutationFn: (input: { segmentId: string; reviewerNote: string }) =>
      updateSegmentMark(input.segmentId, { reviewerNote: input.reviewerNote }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["job", id, "highlights"] });
    },
    onError: () => toast({ tone: "error", message: "批注保存失败" }),
  });

  const exportMutation = useMutation({
    mutationFn: () => exportJobHighlights(id!),
    onSuccess: (result) => {
      triggerBrowserDownload(result.blob, result.filename);
      toast({ tone: "success", message: "精华笔记格式 (.md) 已导出" });
    },
    onError: () => toast({ tone: "error", message: "精华导出失败" }),
  });

  const job = jobQuery.data;
  const highlights = highlightsQuery.data ?? [];

  return (
    <div className="space-y-4 animate-fade-in">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4">
        <div className="min-w-0">
          <Button asChild variant="outline" size="sm" className="mb-3">
            <Link to={id ? `/app/jobs/${id}` : "/app"}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              回到工作台
            </Link>
          </Button>
          <h1 className="truncate text-2xl font-semibold">精华页</h1>
          <p className="mt-1 truncate text-sm text-muted-foreground">{job?.mediaName ?? "当前录音"}</p>
        </div>
        <Button type="button" disabled={highlights.length === 0 || exportMutation.isPending} onClick={() => exportMutation.mutate()}>
          <Download className="mr-2 h-4 w-4" />
          导出精华笔记 (.md)
        </Button>
      </header>

      {highlightsQuery.isLoading ? (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">正在加载标记段...</p>
      ) : highlights.length === 0 ? (
        <div className="rounded-lg border bg-card p-6">
          <h2 className="text-lg font-semibold">还没有精华段</h2>
          <p className="mt-2 text-base leading-7 text-muted-foreground">
            回到工作台，看到重要内容时点每段右侧的星星按钮。点错也没关系，再点一次就能取消。
          </p>
          <Button asChild className="mt-4">
            <Link to={id ? `/app/jobs/${id}` : "/app"}>回到工作台标记精华</Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {highlights.map((segment) => (
            <article key={segment.id} className="rounded-lg border border-yellow-300 bg-yellow-50 p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge variant="outline">第 {segment.idx + 1} 段</Badge>
                <span className="text-xs text-muted-foreground">
                  {formatDuration(segment.startMs / 1000)} - {formatDuration(segment.endMs / 1000)}
                </span>
              </div>
              <p className="text-sm leading-7">{segment.editedText ?? segment.originalText}</p>
              <label className="mt-3 block text-sm font-medium">
                批注
                <textarea
                  className="mt-2 min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  defaultValue={segment.reviewerNote ?? ""}
                  onBlur={(event) => noteMutation.mutate({ segmentId: segment.id, reviewerNote: event.currentTarget.value })}
                />
              </label>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
