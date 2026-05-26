import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Database, Eye, EyeOff, History, KeyRound, Mic2, ServerCog, Settings2, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import type { PromptTemplate } from "@local-stt/shared";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { PageHeader } from "@/components/page-header";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useToast } from "@/lib/toast";
import {
  clearErrorReports,
  createPromptTemplate,
  deletePromptTemplate,
  duplicatePromptTemplate,
  getMetrics,
  getSettings,
  listErrorReports,
  listPromptTemplates,
  saveSettings,
  testAsrSettings,
  testLlmSettings,
  testTosSettings,
  updatePromptTemplate,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { toUserErrorMessage } from "@/lib/error-messages";
import { appTitle, useDocumentTitle } from "./_shared";

type SettingField = {
  key: string;
  label: string;
  secret?: boolean;
  checkbox?: boolean;
  help?: string;
  placeholder?: string;
};

type SettingGroup = {
  id: string;
  navKey: "llm" | "asr" | "tos";
  title: string;
  description: string;
  test?: "asr" | "tos" | "llm";
  fields: SettingField[];
};

const navItems = [
  { key: "general", label: "通用", icon: Settings2 },
  { key: "llm", label: "AI 大模型", icon: Sparkles },
  { key: "prompt-templates", label: "AI 整理模板", icon: Sparkles },
  { key: "asr", label: "语音识别", icon: Mic2 },
  { key: "tos", label: "对象存储", icon: ServerCog },
  { key: "data", label: "数据", icon: Database },
  { key: "errors", label: "最近错误", icon: AlertTriangle },
  { key: "about", label: "关于", icon: ShieldCheck },
] as const;

const settingGroups: SettingGroup[] = [
  {
    id: "llm",
    navKey: "llm",
    title: "AI 大模型",
    description: "用于校对、摘要、复习笔记和导出稿整理。",
    test: "llm",
    fields: [
      { key: "llm.active", label: "大模型服务商（LLM Provider）", placeholder: "volcengine" },
      { key: "volcengine.llm.apiKey", label: "API 密钥（API Key）", secret: true, help: "在火山方舟控制台创建；只保存在本机 SQLite，不会写入 .env。" },
      {
        key: "volcengine.llm.model",
        label: "模型代码（Model）",
        placeholder: "doubao-seed-1-6-251015",
        help: "短稿可用 doubao-seed-1-6-flash-250828，更快更便宜。",
      },
      {
        key: "volcengine.llm.endpoint",
        label: "接口地址（Endpoint）",
        placeholder: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
      },
      {
        key: "volcengine.llm.thinkingEnabled",
        label: "启用深度思考",
        checkbox: true,
        help: "校对默认不需要深度思考，关闭更省 token。",
      },
    ],
  },
  {
    id: "asr-basic",
    navKey: "asr",
    title: "豆包 ASR · 通用凭证",
    description: "标准转写需要这些凭证；长录音建议优先使用标准转写。",
    test: "asr",
    fields: [
      { key: "volcengine.asr.appId", label: "应用 ID（App ID）", secret: true, help: "豆包 ASR 控制台里的应用 ID，用于标准转写鉴权。" },
      { key: "volcengine.asr.appKey", label: "应用密钥（App Key）", secret: true, help: "与 App ID 配套，填错会导致 ASR 测试失败。" },
      { key: "volcengine.asr.accessKey", label: "访问密钥（Access Key）", secret: true, help: "火山引擎访问密钥，不要粘贴到聊天或截图里。" },
      { key: "volcengine.asr.resourceId", label: "资源 ID（Resource ID）", help: "控制台分配的 ASR 资源 ID。没有它，标准转写无法创建任务。" },
      { key: "volcengine.asr.engineType", label: "引擎类型（Engine Type）", help: "通常使用控制台给出的默认引擎类型；不确定时先留空测试。" },
    ],
  },
  {
    id: "asr-flash",
    navKey: "asr",
    title: "豆包 ASR · 新版 API Key",
    description: "极速转写优先使用新版 API Key，适合较短 MP3。",
    fields: [
      {
        key: "volcengine.asr.flashApiKey",
        label: "极速版 API 密钥（X-Api-Key）",
        secret: true,
        help: "新版控制台 API Key。填写后标准转写和极速转写都会优先使用它。",
      },
    ],
  },
  {
    id: "tos",
    navKey: "tos",
    title: "TOS 对象存储",
    description: "标准转写会把音频临时上传到你配置的 TOS bucket。",
    test: "tos",
    fields: [
      { key: "volcengine.tos.accessKey", label: "访问密钥（Access Key）", secret: true, help: "用于把转码后的 MP3 临时上传到你的 TOS bucket。" },
      { key: "volcengine.tos.secretKey", label: "访问密钥 Secret（Secret Key）", secret: true, help: "与 Access Key 配套，保存后会脱敏显示。" },
      { key: "volcengine.tos.region", label: "地域（Region）", help: "例如 cn-beijing。要和 bucket 所在地域一致。" },
      { key: "volcengine.tos.bucket", label: "存储桶名称（Bucket）", help: "标准转写会读取这里的临时音频文件。" },
      { key: "volcengine.tos.endpoint", label: "访问域名（Endpoint）", placeholder: "留空使用 tos-{region}.volces.com", help: "如果你的 bucket 使用特殊 endpoint，再填写这里。" },
    ],
  },
];

export function SettingsPage() {
  useDocumentTitle(`设置 · ${appTitle}`);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const promptTemplatesQuery = useQuery({ queryKey: ["prompt-templates"], queryFn: listPromptTemplates });
  const errorReportsQuery = useQuery({ queryKey: ["error-reports"], queryFn: () => listErrorReports(20) });
  const metricsQuery = useQuery({ queryKey: ["metrics"], queryFn: getMetrics });
  const [form, setForm] = useState<Record<string, string>>({});
  const [testMessage, setTestMessage] = useState("");

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => saveSettings(form),
    onSuccess: async (data) => {
      setForm(data.settings);
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      setTestMessage("设置已保存");
      toast({ tone: "success", message: "设置已保存" });
    },
    onError: (error) => toast({ tone: "error", message: toUserErrorMessage(error, "设置保存失败，请稍后重试") }),
  });

  const asrTestMutation = useMutation({
    mutationFn: testAsrSettings,
    onSuccess: (result) => {
      const message = result.message ?? (result.ok ? "ASR 测试成功" : "ASR 测试失败");
      setTestMessage(message);
      toast({ tone: result.ok ? "success" : "warning", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "ASR 测试失败");
      setTestMessage(message);
      toast({ tone: "error", message });
    },
  });

  const tosTestMutation = useMutation({
    mutationFn: testTosSettings,
    onSuccess: (result) => {
      const message = result.message ?? (result.ok ? "TOS 测试成功" : "TOS 测试失败");
      setTestMessage(message);
      toast({ tone: result.ok ? "success" : "warning", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "TOS 测试失败");
      setTestMessage(message);
      toast({ tone: "error", message });
    },
  });

  const llmTestMutation = useMutation({
    mutationFn: testLlmSettings,
    onSuccess: (result) => {
      const message = result.message ?? (result.ok ? "AI 大模型测试成功" : "AI 大模型测试失败");
      setTestMessage(message);
      toast({ tone: result.ok ? "success" : "warning", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "AI 大模型测试失败");
      setTestMessage(message);
      toast({ tone: "error", message });
    },
  });

  const clearErrorReportsMutation = useMutation({
    mutationFn: clearErrorReports,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["error-reports"] });
      toast({ tone: "success", message: "最近错误已清空" });
    },
    onError: (error) => toast({ tone: "error", message: toUserErrorMessage(error, "清空最近错误失败") }),
  });

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "工作区", to: "/app" }, { label: "设置" }]}
        title="设置"
        description="连接你的 ASR、TOS 和 AI 大模型。敏感字段保存在本机 SQLite，不放在 .env 文件里。"
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => window.dispatchEvent(new CustomEvent("open-history"))}>
              <History className="h-4 w-4" />
              操作历史
            </Button>
            <Button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? "正在保存..." : "保存设置"}
            </Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-8 lg:self-start">
          <nav className="panel p-2" aria-label="设置分组">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.key}
                  href={`#${item.key}`}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </a>
              );
            })}
          </nav>
        </aside>

        <div className="space-y-5">
          {settingsQuery.isLoading ? (
            <LoadingSkeleton variant="detail" />
          ) : settingsQuery.isError ? (
            <section className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
              <h2 className="font-semibold text-destructive">设置加载失败</h2>
              <p className="mt-2 text-sm text-muted-foreground">请确认后端服务正在运行，然后重试。</p>
              <Button type="button" variant="outline" className="mt-4" onClick={() => settingsQuery.refetch()}>
                重试
              </Button>
            </section>
          ) : (
            <>
              <SettingsSection id="general" title="通用" description="基础偏好和全局快捷入口。" icon={<Settings2 className="h-5 w-5" />}>
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <p className="text-sm font-medium">主题</p>
                    <p className="mt-1 text-sm text-muted-foreground">默认跟随系统，也可以手动切换浅色或深色模式。</p>
                  </div>
                  <ThemeSwitcher />
                </div>
              </SettingsSection>

              {settingGroups.map((group) => (
                <SettingsGroup
                  key={group.id}
                  group={group}
                  form={form}
                  onFieldChange={(key, value) => setForm((current) => ({ ...current, [key]: value }))}
                  testButton={renderTestButton(group.test, asrTestMutation.isPending, tosTestMutation.isPending, llmTestMutation.isPending, {
                    asr: () => asrTestMutation.mutate(),
                    tos: () => tosTestMutation.mutate(),
                    llm: () => llmTestMutation.mutate(),
                  })}
                />
              ))}

              <PromptTemplatesPanel
                templates={promptTemplatesQuery.data ?? []}
                loading={promptTemplatesQuery.isLoading}
                onChanged={() => queryClient.invalidateQueries({ queryKey: ["prompt-templates"] })}
              />

              <SettingsSection id="data" title="数据" description="本地数据位置和审计入口。" icon={<Database className="h-5 w-5" />}>
                <div className="grid gap-3 text-sm md:grid-cols-2">
                  <InfoCard label="数据库" value="data/app.db" />
                  <InfoCard label="项目文件" value="data/projects/<project-id>" />
                  <InfoCard label="数据目录" value={metricsQuery.data?.system.dataDir ?? "读取中..."} />
                  <InfoCard label="data 占用" value={formatBytes(metricsQuery.data?.disk.totalBytes ?? 0)} />
                  <InfoCard label="项目数" value={String(metricsQuery.data?.database.projects ?? 0)} />
                  <InfoCard label="转写任务" value={formatJobStats(metricsQuery.data?.jobs)} />
                  <InfoCard label="Node" value={metricsQuery.data?.system.nodeVersion ?? "读取中..."} />
                  <InfoCard label="运行时间" value={formatUptime(metricsQuery.data?.system.uptimeSec ?? 0)} />
                </div>
                <Button type="button" variant="outline" className="mt-4" onClick={() => window.dispatchEvent(new CustomEvent("open-history"))}>
                  查看操作历史
                </Button>
              </SettingsSection>

              <SettingsSection
                id="errors"
                title="最近错误"
                description="最近 20 条前端和后端错误，方便排查转写卡住、页面崩溃等问题。"
                icon={<AlertTriangle className="h-5 w-5" />}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    disabled={clearErrorReportsMutation.isPending || (errorReportsQuery.data?.items.length ?? 0) === 0}
                    onClick={() => clearErrorReportsMutation.mutate()}
                  >
                    <Trash2 className="h-4 w-4" />
                    清空
                  </Button>
                }
              >
                {errorReportsQuery.isLoading ? (
                  <LoadingSkeleton variant="list" />
                ) : (errorReportsQuery.data?.items.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">暂无错误记录。</p>
                ) : (
                  <div className="space-y-3">
                    {errorReportsQuery.data?.items.map((report) => (
                      <div key={report.id} className="rounded-xl border border-border bg-muted/30 p-4">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="rounded-full bg-background px-2 py-1 font-medium text-foreground">{report.source}</span>
                          <span>{new Date(report.occurredAt).toLocaleString()}</span>
                          {report.userAction && <span>{report.userAction}</span>}
                        </div>
                        <p className="mt-2 text-sm font-medium text-foreground">{report.message}</p>
                        {report.stack && <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{report.stack}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </SettingsSection>

              <SettingsSection id="about" title="关于" description="当前本地版本信息。" icon={<ShieldCheck className="h-5 w-5" />}>
                <div className="grid gap-3 text-sm md:grid-cols-2">
                  <InfoCard label="项目" value="local-stt-workbench" />
                  <InfoCard label="版本" value="0.1.0" />
                  <InfoCard label="运行方式" value="本机 Vite + Fastify + SQLite" />
                  <InfoCard label="开源协议" value="MIT" />
                </div>
              </SettingsSection>
            </>
          )}

          {testMessage && (
            <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm">{testMessage}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function PromptTemplatesPanel({
  templates,
  loading,
  onChanged,
}: {
  templates: PromptTemplate[];
  loading: boolean;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [editing, setEditing] = useState<PromptTemplate | null>(null);
  const [draft, setDraft] = useState({ name: "", description: "", content: "" });

  const resetDraft = (template?: PromptTemplate | null) => {
    setEditing(template ?? null);
    setDraft({
      name: template?.name ?? "",
      description: template?.description ?? "",
      content: template?.content ?? "",
    });
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      editing
        ? updatePromptTemplate(editing.id, draft)
        : createPromptTemplate(draft),
    onSuccess: () => {
      resetDraft(null);
      onChanged();
      toast({ tone: "success", message: "模板已保存" });
    },
    onError: (error) => toast({ tone: "error", message: toUserErrorMessage(error, "模板保存失败") }),
  });

  const duplicateMutation = useMutation({
    mutationFn: duplicatePromptTemplate,
    onSuccess: () => {
      onChanged();
      toast({ tone: "success", message: "模板已复制" });
    },
    onError: (error) => toast({ tone: "error", message: toUserErrorMessage(error, "模板复制失败") }),
  });

  const deleteMutation = useMutation({
    mutationFn: deletePromptTemplate,
    onSuccess: () => {
      onChanged();
      toast({ tone: "success", message: "模板已删除" });
    },
    onError: (error) => toast({ tone: "error", message: toUserErrorMessage(error, "模板删除失败") }),
  });

  return (
    <SettingsSection
      id="prompt-templates"
      title="AI 整理模板"
      description="内置模板可查看和编辑，不能删除；自定义模板会出现在工作台整理下拉里。"
      icon={<Sparkles className="h-5 w-5" />}
      action={
        <Button type="button" variant="outline" onClick={() => resetDraft(null)}>
          新建
        </Button>
      }
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-3">
          {loading ? (
            <LoadingSkeleton variant="list" />
          ) : (
            templates.map((template) => (
              <div key={template.id} className="rounded-lg border bg-background p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {template.name}
                      {template.isBuiltIn ? <span className="ml-2 text-xs text-muted-foreground">内置</span> : null}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{template.description || "无描述"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => resetDraft(template)}>
                      编辑
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => duplicateMutation.mutate(template.id)}>
                      复制
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={template.isBuiltIn || deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(template.id)}
                    >
                      删除
                    </Button>
                  </div>
                </div>
                <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs leading-5">
                  {template.content}
                </pre>
              </div>
            ))
          )}
        </div>
        <div className="rounded-lg border bg-background p-4">
          <p className="font-medium">{editing ? `编辑：${editing.name}` : "新建模板"}</p>
          <label className="mt-3 block">
            <span className="text-sm font-medium">名称</span>
            <input
              className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={draft.name}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            />
          </label>
          <label className="mt-3 block">
            <span className="text-sm font-medium">描述</span>
            <input
              className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={draft.description}
              onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
            />
          </label>
          <label className="mt-3 block">
            <span className="text-sm font-medium">Prompt 内容</span>
            <textarea
              className="mt-2 min-h-56 w-full resize-y rounded-md border bg-background px-3 py-2 text-sm leading-6"
              value={draft.content}
              onChange={(event) => setDraft((current) => ({ ...current, content: event.target.value }))}
            />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => resetDraft(null)}>
              清空
            </Button>
            <Button type="button" disabled={saveMutation.isPending || !draft.name.trim() || !draft.content.trim()} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? "保存中..." : "保存模板"}
            </Button>
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}

function SettingsGroup({
  group,
  form,
  onFieldChange,
  testButton,
}: {
  group: SettingGroup;
  form: Record<string, string>;
  onFieldChange: (key: string, value: string) => void;
  testButton: ReactNode;
}) {
  const icon = group.navKey === "llm" ? <Sparkles className="h-5 w-5" /> : group.navKey === "asr" ? <Mic2 className="h-5 w-5" /> : <ServerCog className="h-5 w-5" />;
  const missingFields = group.fields.filter((field) => !field.checkbox && !(form[field.key] ?? "").trim());

  return (
    <SettingsSection id={group.id} title={group.title} description={group.description} icon={icon} action={testButton}>
      {missingFields.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
          待补充：{missingFields.map((field) => field.label).join("、")}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {group.fields.map((field) => (
          <SettingFieldControl
            key={field.key}
            field={field}
            value={form[field.key] ?? ""}
            onChange={(value) => onFieldChange(field.key, value)}
          />
        ))}
      </div>
    </SettingsSection>
  );
}

function SettingsSection({
  id,
  title,
  description,
  icon,
  action,
  children,
}: {
  id: string;
  title: string;
  description: string;
  icon: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="panel scroll-mt-8 overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</div>
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
          </div>
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function SettingFieldControl({
  field,
  value,
  onChange,
}: {
  field: SettingField;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{field.label}</span>
      {field.secret ? (
        <SecretInput value={value} placeholder={field.placeholder} onChange={onChange} />
      ) : field.checkbox ? (
        <span className="mt-3 flex items-center gap-2 text-sm">
          <input
            className="h-4 w-4 rounded border-input text-primary focus:ring-primary/40"
            type="checkbox"
            checked={(value || "false") === "true"}
            onChange={(event) => onChange(event.target.checked ? "true" : "false")}
          />
          开启
        </span>
      ) : (
        <input
          className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition focus:ring-2 focus:ring-primary/40"
          value={value}
          placeholder={field.placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {field.help && <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{field.help}</p>}
    </label>
  );
}

function SecretInput({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="mt-2 flex h-10 items-center rounded-md border border-input bg-background transition focus-within:ring-2 focus-within:ring-primary/40">
      <input
        className="h-full min-w-0 flex-1 rounded-l-md bg-transparent px-3 text-sm outline-none"
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-9 w-9 shrink-0"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? "隐藏" : "显示"}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
    </div>
  );
}

function InfoCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted/30 p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 break-all font-mono text-sm text-foreground">{value}</p>
    </div>
  );
}

function formatBytes(value: number) {
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function formatUptime(value: number) {
  if (value < 60) {
    return `${value} 秒`;
  }
  if (value < 3600) {
    return `${Math.floor(value / 60)} 分钟`;
  }
  return `${Math.floor(value / 3600)} 小时 ${Math.floor((value % 3600) / 60)} 分钟`;
}

function formatJobStats(jobs?: { total: number; running: number; succeeded: number; failed: number }) {
  if (!jobs) {
    return "读取中...";
  }
  return `总 ${jobs.total} / 进行中 ${jobs.running} / 成功 ${jobs.succeeded} / 失败 ${jobs.failed}`;
}

function renderTestButton(
  test: SettingGroup["test"],
  asrPending: boolean,
  tosPending: boolean,
  llmPending: boolean,
  actions: Record<NonNullable<SettingGroup["test"]>, () => void>
) {
  if (!test) {
    return null;
  }
  const pending = test === "asr" ? asrPending : test === "tos" ? tosPending : llmPending;
  return (
    <Button type="button" variant="outline" disabled={pending} onClick={actions[test]}>
      <KeyRound className={cn("h-4 w-4", pending && "animate-spin")} />
      {pending ? "正在测试..." : "测试连接"}
    </Button>
  );
}
