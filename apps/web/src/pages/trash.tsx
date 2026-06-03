import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { PageHeader } from "@/components/page-header";
import { StrongTextConfirmDialog } from "@/components/shared-dialogs";
import {
  listTrash,
  permanentlyDeleteTrashMedia,
  permanentlyDeleteTrashProject,
  restoreTrashMedia,
  restoreTrashProject,
  type TrashMediaFile,
  type TrashProject,
} from "@/lib/api";
import { useToast } from "@/lib/toast";
import { toErrorToast } from "@/lib/error-messages";
import { appTitle, formatDate, formatDuration, useDocumentTitle } from "./_shared";

type PermanentTarget =
  | { type: "project"; item: TrashProject }
  | { type: "media"; item: TrashMediaFile }
  | null;

export function TrashPage() {
  useDocumentTitle(`回收站 · ${appTitle}`);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const trashQuery = useQuery({ queryKey: ["trash"], queryFn: listTrash });
  const [permanentTarget, setPermanentTarget] = useState<PermanentTarget>(null);
  const [permanentConfirmText, setPermanentConfirmText] = useState("");

  const restoreProjectMutation = useMutation({
    mutationFn: restoreTrashProject,
    onSuccess: async () => {
      toast({ tone: "success", message: "项目已恢复" });
      await refreshLists(queryClient);
    },
    onError: (error) => toast(toErrorToast(error, "恢复项目失败")),
  });
  const restoreMediaMutation = useMutation({
    mutationFn: restoreTrashMedia,
    onSuccess: async () => {
      toast({ tone: "success", message: "媒体文件已恢复" });
      await refreshLists(queryClient);
    },
    onError: (error) => toast(toErrorToast(error, "恢复媒体失败")),
  });
  const deleteProjectMutation = useMutation({
    mutationFn: permanentlyDeleteTrashProject,
    onSuccess: async () => {
      setPermanentTarget(null);
      setPermanentConfirmText("");
      toast({ tone: "success", message: "项目已永久删除" });
      await refreshLists(queryClient);
    },
    onError: (error) => toast(toErrorToast(error, "永久删除项目失败")),
  });
  const deleteMediaMutation = useMutation({
    mutationFn: permanentlyDeleteTrashMedia,
    onSuccess: async () => {
      setPermanentTarget(null);
      setPermanentConfirmText("");
      toast({ tone: "success", message: "媒体文件已永久删除" });
      await refreshLists(queryClient);
    },
    onError: (error) => toast(toErrorToast(error, "永久删除媒体失败")),
  });

  const projects = trashQuery.data?.projects ?? [];
  const mediaFiles = trashQuery.data?.mediaFiles ?? [];
  const permanentTargetName = permanentTarget ? (permanentTarget.type === "project" ? permanentTarget.item.name : permanentTarget.item.originalName) : "";
  const busy =
    restoreProjectMutation.isPending ||
    restoreMediaMutation.isPending ||
    deleteProjectMutation.isPending ||
    deleteMediaMutation.isPending;
  const openPermanentConfirm = (target: Exclude<PermanentTarget, null>) => {
    setPermanentConfirmText("");
    setPermanentTarget(target);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "项目", to: "/app" }, { label: "回收站" }]}
        title="回收站"
        description="删除的项目和媒体文件会在这里保留 30 天。恢复前不会真正清理文件。"
        actions={
          <Button asChild variant="outline">
            <Link to="/app">
              <ArrowLeft className="h-4 w-4" />
              返回项目
            </Link>
          </Button>
        }
      />

      {trashQuery.isLoading ? (
        <LoadingSkeleton variant="detail" />
      ) : projects.length === 0 && mediaFiles.length === 0 ? (
        <EmptyState icon={<Trash2 className="h-5 w-5" />} title="回收站是空的" description="删除项目或媒体文件后，会先出现在这里，30 天后才会自动清理。" />
      ) : (
        <>
          <TrashSection title="已删除项目" count={projects.length}>
            {projects.map((project) => (
              <div key={project.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-base font-semibold">{project.name}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {project.mediaCount} 个媒体文件 · 删除时间 {formatDate(project.deletedAt ?? project.updatedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => restoreProjectMutation.mutate(project.id)}>
                    <RotateCcw className="h-4 w-4" />
                    恢复
                  </Button>
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => openPermanentConfirm({ type: "project", item: project })}>
                    <Trash2 className="h-4 w-4" />
                    永久删除
                  </Button>
                </div>
              </div>
            ))}
          </TrashSection>

          <TrashSection title="已删除媒体文件" count={mediaFiles.length}>
            {mediaFiles.map((media) => (
              <div key={media.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-base font-semibold">{media.originalName}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {media.projectName} · {media.durationSec === null ? "未知时长" : formatDuration(media.durationSec)} · 删除时间 {formatDate(media.deletedAt ?? media.updatedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => restoreMediaMutation.mutate(media.id)}>
                    <RotateCcw className="h-4 w-4" />
                    恢复
                  </Button>
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => openPermanentConfirm({ type: "media", item: media })}>
                    <Trash2 className="h-4 w-4" />
                    永久删除
                  </Button>
                </div>
              </div>
            ))}
          </TrashSection>
        </>
      )}

      {permanentTarget && (
        <StrongTextConfirmDialog
          title="确认永久删除？"
          description="这会直接清理文件和记录，操作不可恢复。请输入下方完整名称后再确认。"
          expectedValue={permanentTargetName}
          value={permanentConfirmText}
          busy={deleteProjectMutation.isPending || deleteMediaMutation.isPending}
          confirmLabel="永久删除"
          inputLabel="输入完整名称"
          onValueChange={setPermanentConfirmText}
          onCancel={() => {
            setPermanentTarget(null);
            setPermanentConfirmText("");
          }}
          onConfirm={() => {
            if (permanentTarget.type === "project") {
              deleteProjectMutation.mutate(permanentTarget.item.id);
            } else {
              deleteMediaMutation.mutate(permanentTarget.item.id);
            }
          }}
        />
      )}
    </div>
  );
}

function TrashSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) {
    return null;
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <span className="rounded-full border px-3 py-1 text-sm text-muted-foreground">{count} 项</span>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function refreshLists(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["trash"] }),
    queryClient.invalidateQueries({ queryKey: ["projects"] }),
    queryClient.invalidateQueries({ queryKey: ["projects", "sidebar"] }),
    queryClient.invalidateQueries({ queryKey: ["recent-transcript-jobs"] }),
    queryClient.invalidateQueries({ queryKey: ["recent-jobs", "sidebar"] }),
  ]);
}
