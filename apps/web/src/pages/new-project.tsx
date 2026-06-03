import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import { createProject } from "@/lib/api";
import { toUserErrorMessage } from "@/lib/error-messages";
import { appTitle, useDocumentTitle } from "./_shared";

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
      navigate(`/app/projects/${project.id}`);
    },
  });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "项目", to: "/app" }, { label: "新建项目" }]}
        title="新建项目"
        description="为一组课程、访谈或会议录音建立独立工作空间。"
      />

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
              "mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40",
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
          {nameError && <p className="mt-2 text-sm text-destructive">{nameError}</p>}
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">项目类型</span>
            <input
              className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40"
              value={projectType}
              onChange={(event) => setProjectType(event.target.value)}
              placeholder="例如：课程、直播复盘、会议、访谈"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">主讲人</span>
            <input
              className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40"
              value={speaker}
              onChange={(event) => setSpeaker(event.target.value)}
              placeholder="例如：王老师、马卓成"
            />
          </label>
        </div>
        <label className="block">
          <span className="text-sm font-medium">项目描述</span>
          <textarea
            className="mt-2 min-h-28 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40"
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
          <Button type="button" variant="outline" onClick={() => navigate("/app")}>
            返回
          </Button>
        </div>
      </form>
    </div>
  );
}
