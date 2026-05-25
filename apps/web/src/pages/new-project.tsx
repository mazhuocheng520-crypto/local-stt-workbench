import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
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
