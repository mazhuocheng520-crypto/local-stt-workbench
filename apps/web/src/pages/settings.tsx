import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Database, Eye, EyeOff, Globe2, History, KeyRound, Mic2, ServerCog, Settings2, ShieldCheck, Sparkles, Trash2, Upload } from "lucide-react";
import type { PromptTemplate } from "@local-stt/shared";
import { Button } from "@/components/ui/button";
import { HelpHint } from "@/components/help-hint";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { PageHeader } from "@/components/page-header";
import { SimpleConfirmDialog } from "@/components/shared-dialogs";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useToast } from "@/lib/toast";
import { IfMode } from "@/lib/display-mode";
import { useDisplayMode, type DisplayMode } from "@/lib/display-mode-core";
import { useFontScalePreference, useHighContrastPreference, type FontScaleOption } from "@/lib/display-preferences";
import { useUnsavedChangesPrompt } from "@/lib/use-unsaved-changes";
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
  testUrlImportCookies,
  updatePromptTemplate,
  uploadUrlImportCookies,
  type UrlImportCookiesSource,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { toErrorToast, toUserErrorMessage } from "@/lib/error-messages";
import { appTitle, useDocumentTitle } from "./_shared";

type SettingField = {
  key: string;
  label: string;
  technicalTerm?: string;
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
  stage: "required" | "advanced";
  test?: "asr" | "tos" | "llm";
  fields: SettingField[];
};

const navItems = [
  { key: "general", label: "通用", icon: Settings2 },
  { key: "llm", label: "AI 服务", icon: Sparkles },
  { key: "prompt-templates", label: "AI 整理模板", icon: Sparkles },
  { key: "asr", label: "语音识别", icon: Mic2 },
  { key: "tos", label: "火山云盘", icon: ServerCog },
  { key: "data", label: "数据", icon: Database },
  { key: "errors", label: "最近错误", icon: AlertTriangle },
  { key: "about", label: "关于", icon: ShieldCheck },
] as const;

const settingGroups: SettingGroup[] = [
  {
    id: "llm",
    navKey: "llm",
    title: "AI 大模型 · 必填",
    description: "只填服务商和接入密码，模型和接口网址会使用默认值。",
    stage: "required",
    test: "llm",
    fields: [
      { key: "llm.active", label: "AI 服务商", technicalTerm: "LLM Provider", placeholder: "volcengine" },
      { key: "volcengine.llm.apiKey", label: "接入密码", technicalTerm: "API Key", secret: true, help: "在火山方舟控制台创建；只保存在本机 SQLite，不会写入 .env。" },
    ],
  },
  {
    id: "llm-advanced",
    navKey: "llm",
    title: "AI 大模型 · 高级选项",
    description: "不确定就保持默认；只有需要切换模型或接口时再展开。",
    stage: "advanced",
    fields: [
      {
        key: "volcengine.llm.model",
        label: "模型代码（Model）",
        placeholder: "doubao-seed-1-6-251015",
        help: "短稿可用 doubao-seed-1-6-flash-250828，更快更便宜。",
      },
      {
        key: "volcengine.llm.endpoint",
        label: "接口网址",
        technicalTerm: "Endpoint",
        placeholder: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
      },
      {
        key: "volcengine.llm.thinkingEnabled",
        label: "慢想模式（更准但更慢）",
        technicalTerm: "thinking",
        checkbox: true,
        help: "校对通常不用打开；关闭会更快，也更省费用。",
      },
    ],
  },
  {
    id: "asr-basic",
    navKey: "asr",
    title: "豆包语音识别 · 必填",
    description: "标准转写先填这 3 项；其他字段放在高级选项里。",
    stage: "required",
    test: "asr",
    fields: [
      { key: "volcengine.asr.appKey", label: "应用密码", technicalTerm: "App Key", secret: true, help: "和应用编号配套，填错会导致语音识别测试失败。" },
      { key: "volcengine.asr.accessKey", label: "访问密码", technicalTerm: "Access Key", secret: true, help: "火山引擎访问密码，不要粘贴到聊天或截图里。" },
      { key: "volcengine.asr.resourceId", label: "资源编号", technicalTerm: "Resource ID", help: "控制台分配的语音识别资源编号。没有它，标准转写无法创建任务。" },
    ],
  },
  {
    id: "asr-advanced",
    navKey: "asr",
    title: "豆包语音识别 · 高级选项",
    description: "应用编号、识别引擎和极速版接入密码；不确定就先不填。",
    stage: "advanced",
    fields: [
      { key: "volcengine.asr.appId", label: "应用编号", technicalTerm: "App ID", secret: true, help: "豆包语音识别控制台里的应用编号，用于标准转写登录。" },
      { key: "volcengine.asr.engineType", label: "识别引擎", technicalTerm: "Engine Type", help: "通常使用控制台给出的默认识别引擎；不确定时先留空测试。" },
      {
        key: "volcengine.asr.flashApiKey",
        label: "极速版接入密码",
        technicalTerm: "X-Api-Key",
        secret: true,
        help: "新版控制台接入密码。填写后标准转写和极速转写都会优先使用它。",
      },
    ],
  },
  {
    id: "tos",
    navKey: "tos",
    title: "火山云盘 · 必填",
    description: "标准转写会把音频临时上传到你配置的火山云盘，先填这 3 项。",
    stage: "required",
    test: "tos",
    fields: [
      { key: "volcengine.tos.accessKey", label: "访问密码", technicalTerm: "Access Key", secret: true, help: "用于把转码后的 MP3 临时上传到你的火山云盘。" },
      { key: "volcengine.tos.secretKey", label: "访问密码 Secret", technicalTerm: "Secret Key", secret: true, help: "和访问密码配套，保存后会脱敏显示。" },
      { key: "volcengine.tos.bucket", label: "云盘名称", technicalTerm: "Bucket", help: "标准转写会读取这里的临时音频文件。" },
    ],
  },
  {
    id: "tos-advanced",
    navKey: "tos",
    title: "火山云盘 · 高级选项",
    description: "数据中心地区默认是 cn-beijing，只有你的云盘不在默认地区时再改。",
    stage: "advanced",
    fields: [
      { key: "volcengine.tos.region", label: "数据中心地区", technicalTerm: "Region", help: "例如 cn-beijing。要和云盘所在地区一致。" },
      { key: "volcengine.tos.endpoint", label: "云盘网址", technicalTerm: "Endpoint", placeholder: "留空使用 tos-{region}.volces.com", help: "如果你的云盘使用特殊网址，再填写这里。" },
    ],
  },
];

const simpleHiddenSettingKeys = new Set([
  "volcengine.llm.model",
  "volcengine.llm.endpoint",
  "volcengine.llm.thinkingEnabled",
  "volcengine.asr.engineType",
  "volcengine.asr.flashApiKey",
  "volcengine.tos.endpoint",
]);

type LlmProviderKind = "volcengine" | "deepseek" | "kimi" | "openai" | "custom";

const llmProviderOptions: Array<{
  value: LlmProviderKind;
  label: string;
  description: string;
  defaultEndpoint?: string;
  defaultModel?: string;
  docsUrl?: string;
}> = [
  {
    value: "volcengine",
    label: "豆包（火山引擎）",
    description: "沿用当前火山方舟配置，兼容原来的 AI 整理流程。",
    defaultEndpoint: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
    defaultModel: "doubao-seed-1-6-251015",
  },
  {
    value: "deepseek",
    label: "DeepSeek",
    description: "OpenAI 兼容接口，适合低成本文本整理。",
    defaultEndpoint: "https://api.deepseek.com/v1/chat/completions",
    defaultModel: "deepseek-chat",
    docsUrl: "https://platform.deepseek.com/api-docs",
  },
  {
    value: "kimi",
    label: "Kimi（月之暗面，长上下文）",
    description: "OpenAI 兼容接口，长稿优先推荐使用 128K 或 256K 模型。",
    defaultEndpoint: "https://api.moonshot.cn/v1/chat/completions",
    defaultModel: "moonshot-v1-128k",
    docsUrl: "https://platform.moonshot.cn/docs",
  },
  {
    value: "openai",
    label: "OpenAI（GPT-4o 等）",
    description: "OpenAI 官方 Chat Completions 接口。",
    defaultEndpoint: "https://api.openai.com/v1/chat/completions",
    defaultModel: "gpt-4o-mini",
    docsUrl: "https://platform.openai.com/docs/api-reference",
  },
  {
    value: "custom",
    label: "自定义 OpenAI 兼容接口",
    description: "用于本地模型网关、代理服务或其他兼容 Chat Completions 的厂商。",
    defaultEndpoint: "",
    defaultModel: "",
  },
];

function normalizeLlmProviderKind(value: string | undefined): LlmProviderKind {
  return value === "deepseek" || value === "kimi" || value === "openai" || value === "custom" ? value : "volcengine";
}

export function SettingsPage() {
  useDocumentTitle(`设置 · ${appTitle}`);
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const displayMode = useDisplayMode();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const promptTemplatesQuery = useQuery({ queryKey: ["prompt-templates"], queryFn: listPromptTemplates });
  const errorReportsQuery = useQuery({ queryKey: ["error-reports"], queryFn: () => listErrorReports(20) });
  const metricsQuery = useQuery({ queryKey: ["metrics"], queryFn: getMetrics });
  const [form, setForm] = useState<Record<string, string>>({});
  const [testMessage, setTestMessage] = useState("");
  const [cookiesTestUrl, setCookiesTestUrl] = useState("");
  const [confirmClearErrors, setConfirmClearErrors] = useState(false);
  const visibleNavItems = useMemo(
    () => (displayMode.mode === "simple" ? navItems.filter((item) => item.key !== "prompt-templates") : [...navItems]),
    [displayMode.mode]
  );
  const visibleSettingGroups = useMemo(
    () =>
      settingGroups
        .filter((group) => group.navKey !== "llm")
        .filter((group) => displayMode.mode !== "simple" || group.stage !== "advanced")
        .map((group) => ({
          ...group,
          fields: displayMode.mode === "simple" ? group.fields.filter((field) => !simpleHiddenSettingKeys.has(field.key)) : group.fields,
        }))
      .filter((group) => group.fields.length > 0),
    [displayMode.mode]
  );
  const activeLlmProvider = normalizeLlmProviderKind(form["llm.active"]);
  const settingsDirty = useMemo(
    () => Boolean(settingsQuery.data?.settings) && !areRecordValuesEqual(form, settingsQuery.data?.settings ?? {}),
    [form, settingsQuery.data?.settings]
  );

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
    onError: (error) => toast(toErrorToast(error, "设置保存失败，请稍后重试")),
  });

  useUnsavedChangesPrompt(settingsDirty && !saveMutation.isPending);

  const asrTestMutation = useMutation({
    mutationFn: testAsrSettings,
    onSuccess: (result) => {
      const message = result.message ?? (result.ok ? "语音识别测试成功" : "语音识别测试失败");
      setTestMessage(message);
      toast({ tone: result.ok ? "success" : "warning", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "语音识别测试失败");
      setTestMessage(message);
      toast({ ...toErrorToast(error, "语音识别测试失败"), message });
    },
  });

  const tosTestMutation = useMutation({
    mutationFn: testTosSettings,
    onSuccess: (result) => {
      const message = result.message ?? (result.ok ? "火山云盘测试成功" : "火山云盘测试失败");
      setTestMessage(message);
      toast({ tone: result.ok ? "success" : "warning", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "火山云盘测试失败");
      setTestMessage(message);
      toast({ ...toErrorToast(error, "火山云盘测试失败"), message });
    },
  });

  const llmTestMutation = useMutation({
    mutationFn: testLlmSettings,
    onSuccess: (result) => {
      const message = result.message ?? (result.ok ? "AI 服务测试成功" : "AI 服务测试失败");
      setTestMessage(message);
      toast({ tone: result.ok ? "success" : "warning", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "AI 服务测试失败");
      setTestMessage(message);
      toast({ ...toErrorToast(error, "AI 服务测试失败"), message });
    },
  });

  const uploadCookiesMutation = useMutation({
    mutationFn: uploadUrlImportCookies,
    onSuccess: async () => {
      setForm((current) => ({ ...current, "urlImport.cookiesSource": "file", "urlImport.cookiesFile": "已配置" }));
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      toast({ tone: "success", message: "cookies.txt 已保存" });
    },
    onError: (error) => toast(toErrorToast(error, "cookies.txt 上传失败")),
  });

  const testCookiesMutation = useMutation({
    mutationFn: () =>
      testUrlImportCookies({
        url: cookiesTestUrl.trim(),
        cookiesSource: normalizeCookiesSource(form["urlImport.cookiesSource"]),
      }),
    onSuccess: (result) => {
      const title = result.title || "链接可访问";
      const message = `cookies 测试成功：${title}`;
      setTestMessage(message);
      toast({ tone: "success", message });
    },
    onError: (error) => {
      const message = toUserErrorMessage(error, "cookies 测试失败");
      setTestMessage(message);
      toast({ ...toErrorToast(error, "cookies 测试失败"), message });
    },
  });

  const clearErrorReportsMutation = useMutation({
    mutationFn: clearErrorReports,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["error-reports"] });
      toast({ tone: "success", message: "最近错误已清空" });
    },
    onError: (error) => toast(toErrorToast(error, "清空最近错误失败")),
  });

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "工作区", to: "/app" }, { label: "设置" }]}
        title="设置"
        description="连接你的语音识别、火山云盘和 AI 服务。敏感字段只保存在本机数据库里。"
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
            {visibleNavItems.map((item) => {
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
                <DisplayModeSelector mode={displayMode.mode} onChange={displayMode.setMode} />
                <HighContrastToggle />
                <FontScaleSelector />
              </SettingsSection>

              <LlmSettingsSection
                active={activeLlmProvider}
                form={form}
                onFieldChange={(key, value) => setForm((current) => ({ ...current, [key]: value }))}
                testButton={renderTestButton("llm", asrTestMutation.isPending, tosTestMutation.isPending, llmTestMutation.isPending, {
                  asr: () => asrTestMutation.mutate(),
                  tos: () => tosTestMutation.mutate(),
                  llm: () => llmTestMutation.mutate(),
                }, t)}
              />

              <UrlImportSettingsSection
                form={form}
                testUrl={cookiesTestUrl}
                uploadPending={uploadCookiesMutation.isPending}
                testPending={testCookiesMutation.isPending}
                onFieldChange={(key, value) => setForm((current) => ({ ...current, [key]: value }))}
                onTestUrlChange={setCookiesTestUrl}
                onUpload={(file) => uploadCookiesMutation.mutate(file)}
                onTest={() => testCookiesMutation.mutate()}
              />

              {visibleSettingGroups.map((group) => (
                <SettingsGroup
                  key={group.id}
                  group={group}
                  form={form}
                  onFieldChange={(key, value) => setForm((current) => ({ ...current, [key]: value }))}
                  testButton={renderTestButton(group.test, asrTestMutation.isPending, tosTestMutation.isPending, llmTestMutation.isPending, {
                    asr: () => asrTestMutation.mutate(),
                    tos: () => tosTestMutation.mutate(),
                    llm: () => llmTestMutation.mutate(),
                  }, t)}
                />
              ))}

              <IfMode mode="standard">
                <PromptTemplatesPanel
                  templates={promptTemplatesQuery.data ?? []}
                  loading={promptTemplatesQuery.isLoading}
                  onChanged={() => queryClient.invalidateQueries({ queryKey: ["prompt-templates"] })}
                />
              </IfMode>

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
                    onClick={() => setConfirmClearErrors(true)}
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
          {confirmClearErrors && (
            <SimpleConfirmDialog
              title="确认清空最近错误？"
              description="清空后，这些错误记录不会再出现在设置页。正在排查问题时，建议先确认已经看完。"
              busy={clearErrorReportsMutation.isPending}
              confirmLabel="清空"
              onCancel={() => setConfirmClearErrors(false)}
              onConfirm={() => {
                setConfirmClearErrors(false);
                clearErrorReportsMutation.mutate();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function DisplayModeSelector({ mode, onChange }: { mode: DisplayMode; onChange: (mode: DisplayMode) => void }) {
  const options: Array<{ value: DisplayMode; label: string; description: string }> = [
    { value: "simple", label: "简单", description: "少看高级选项，先完成基础转写。" },
    { value: "standard", label: "标准", description: "默认显示当前常用功能。" },
    { value: "expert", label: "专家", description: "显示全部高级入口。" },
  ];

  return (
    <div className="border-t pt-4">
      <div className="mb-3">
        <p className="text-sm font-medium">显示模式</p>
        <p className="mt-1 text-sm text-muted-foreground">简单模式会隐藏自定义模板、批量操作和高级语音识别字段，功能不会被删除。</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="显示模式">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={mode === option.value}
            className={cn(
              "min-h-11 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
              mode === option.value ? "border-primary bg-primary text-primary-foreground" : "bg-background"
            )}
            onClick={() => onChange(option.value)}
          >
            <span className="block font-medium">{option.label}</span>
            <span className={cn("mt-1 block text-sm", mode === option.value ? "text-primary-foreground/85" : "text-muted-foreground")}>
              {option.description}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function HighContrastToggle() {
  const highContrast = useHighContrastPreference();
  return (
    <div className="border-t pt-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm font-medium">高对比度文字</p>
          <p className="mt-1 text-sm text-muted-foreground">开启后只把文字改成纯黑或纯白，背景、边框和品牌色保持不变。</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={highContrast.enabled}
          className={cn(
            "inline-flex min-h-11 min-w-28 items-center justify-center rounded-md border px-4 text-sm font-medium transition-colors",
            highContrast.enabled ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
          )}
          onClick={() => highContrast.setEnabled(!highContrast.enabled)}
        >
          {highContrast.enabled ? "已开启" : "未开启"}
        </button>
      </div>
    </div>
  );
}

function FontScaleSelector() {
  const fontScale = useFontScalePreference();
  const options: Array<{ value: FontScaleOption; label: string; description: string }> = [
    { value: "small", label: "小 14", description: "适合屏幕空间少的情况" },
    { value: "medium", label: "中 16", description: "默认大小" },
    { value: "large", label: "大 18", description: "适合看不清小字时使用" },
  ];

  return (
    <div className="border-t pt-4">
      <div className="mb-3">
        <p className="text-sm font-medium">字体大小</p>
        <p className="mt-1 text-sm text-muted-foreground">调大后，页面里的正文、按钮和提示文字会一起变大。</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="字体大小">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={fontScale.option === option.value}
            className={cn(
              "min-h-11 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
              fontScale.option === option.value ? "border-primary bg-primary text-primary-foreground" : "bg-background"
            )}
            onClick={() => fontScale.setOption(option.value)}
          >
            <span className="block font-medium">{option.label}</span>
            <span className={cn("mt-1 block text-sm", fontScale.option === option.value ? "text-primary-foreground/85" : "text-muted-foreground")}>
              {option.description}
            </span>
          </button>
        ))}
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
  const [deleteTarget, setDeleteTarget] = useState<PromptTemplate | null>(null);
  const [draft, setDraft] = useState({ name: "", description: "", content: "" });
  const draftDirty = useMemo(() => isTemplateDraftDirty(editing, draft), [draft, editing]);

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
    onError: (error) => toast(toErrorToast(error, "模板保存失败")),
  });

  useUnsavedChangesPrompt(draftDirty && !saveMutation.isPending, "模板还没保存，确定离开吗？");

  const duplicateMutation = useMutation({
    mutationFn: duplicatePromptTemplate,
    onSuccess: () => {
      onChanged();
      toast({ tone: "success", message: "模板已复制" });
    },
    onError: (error) => toast(toErrorToast(error, "模板复制失败")),
  });

  const deleteMutation = useMutation({
    mutationFn: deletePromptTemplate,
    onSuccess: () => {
      onChanged();
      toast({ tone: "success", message: "模板已删除" });
    },
    onError: (error) => toast(toErrorToast(error, "模板删除失败")),
  });

  return (
    <>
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
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="font-medium">
                        {template.name}
                        {template.isBuiltIn ? <span className="ml-2 text-sm text-muted-foreground">内置</span> : null}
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
                        onClick={() => setDeleteTarget(template)}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                  <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm leading-5">
                    {template.content}
                  </pre>
                </div>
              ))
            )}
          </div>
          <div className="rounded-lg border bg-background p-4">
            <p className="font-medium">{editing ? `编辑：${editing.name}` : "新建模板"}</p>
            <label className="mt-3 block">
              <span className="text-base font-medium">名称</span>
              <input
                className="mt-2 h-11 w-full rounded-md border bg-background px-3 text-base"
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              />
            </label>
            <label className="mt-3 block">
              <span className="text-base font-medium">描述</span>
              <input
                className="mt-2 h-11 w-full rounded-md border bg-background px-3 text-base"
                value={draft.description}
                onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
              />
            </label>
            <label className="mt-3 block">
              <span className="text-base font-medium">整理说明</span>
              <span className="ml-1 text-sm text-muted-foreground">(Prompt)</span>
              <textarea
                className="mt-2 min-h-56 w-full resize-y rounded-md border bg-background px-3 py-2 text-base leading-6"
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
      {deleteTarget && (
        <SimpleConfirmDialog
          title={`确认删除模板「${deleteTarget.name}」？`}
          description="删除后，这个自定义模板不会再出现在工作台整理下拉里。"
          busy={deleteMutation.isPending}
          confirmLabel="删除模板"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            deleteMutation.mutate(deleteTarget.id);
            setDeleteTarget(null);
          }}
        />
      )}
    </>
  );
}

function LlmSettingsSection({
  active,
  form,
  onFieldChange,
  testButton,
}: {
  active: LlmProviderKind;
  form: Record<string, string>;
  onFieldChange: (key: string, value: string) => void;
  testButton: ReactNode;
}) {
  const selected = llmProviderOptions.find((item) => item.value === active) ?? llmProviderOptions[0];
  const fields = active === "volcengine" ? buildVolcengineLlmFields(selected) : buildOpenAICompatibleFields(active, selected);
  const missingFields = fields.filter((field) => isRequiredLlmFieldMissing(active, field, form[field.key] ?? ""));

  return (
    <SettingsSection
      id="llm"
      title="AI 大模型"
      description="用于校对、整理、关键词提取等。切换服务商不会清空其他服务商已经填写的配置。"
      icon={<Sparkles className="h-5 w-5" />}
      action={testButton}
    >
      <div className="space-y-5">
        <label className="block max-w-xl">
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="text-base font-medium">AI 服务商</span>
            <span className="text-sm text-muted-foreground">(LLM Provider)</span>
            <HelpHint>选择当前要用于 AI 整理的模型厂商。已保存的其他厂商字段会保留。</HelpHint>
          </span>
          <select
            className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
            value={active}
            onChange={(event) => onFieldChange("llm.active", normalizeLlmProviderKind(event.target.value))}
          >
            {llmProviderOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="mt-2 text-sm leading-5 text-muted-foreground">{selected.description}</p>
        </label>

        {missingFields.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-base text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
            待补全：{missingFields.map((field) => field.label).join("、")}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {fields.map((field) => (
            <SettingFieldControl
              key={field.key}
              field={field}
              value={form[field.key] ?? ""}
              onChange={(value) => onFieldChange(field.key, value)}
            />
          ))}
        </div>

        {selected.docsUrl && (
          <a className="inline-flex text-sm font-medium text-primary hover:underline" href={selected.docsUrl} target="_blank" rel="noreferrer">
            打开 {selected.label} 接入文档
          </a>
        )}
      </div>
    </SettingsSection>
  );
}

function buildVolcengineLlmFields(selected: (typeof llmProviderOptions)[number]): SettingField[] {
  return [
    {
      key: "volcengine.llm.apiKey",
      label: "接入密码",
      technicalTerm: "API Key",
      secret: true,
      help: "在火山方舟控制台创建；只保存在本机 SQLite，不会写入 .env。",
    },
    {
      key: "volcengine.llm.endpoint",
      label: "接口网址",
      technicalTerm: "Endpoint",
      placeholder: selected.defaultEndpoint,
      help: "不填写时使用默认火山方舟 Chat Completions 地址。",
    },
    {
      key: "volcengine.llm.model",
      label: "模型代码",
      technicalTerm: "Model",
      placeholder: selected.defaultModel,
      help: "默认使用当前豆包模型；短稿可改成 flash 模型来降低成本。",
    },
    {
      key: "volcengine.llm.thinkingEnabled",
      label: "慢想模式",
      technicalTerm: "thinking",
      checkbox: true,
      help: "校对通常不用打开；关闭会更快，也更省费用。",
    },
  ];
}

function buildOpenAICompatibleFields(active: Exclude<LlmProviderKind, "volcengine">, selected: (typeof llmProviderOptions)[number]): SettingField[] {
  const docsText = selected.docsUrl ? `接入文档：${selected.docsUrl}` : "自定义接口需兼容 OpenAI Chat Completions。";
  return [
    {
      key: `${active}.apiKey`,
      label: "接入密码",
      technicalTerm: "API Key",
      secret: true,
      help: docsText,
    },
    {
      key: `${active}.endpoint`,
      label: "接口网址",
      technicalTerm: "Endpoint",
      placeholder: selected.defaultEndpoint,
      help: selected.defaultEndpoint ? `不填写时使用默认地址：${selected.defaultEndpoint}` : "填写完整的 /chat/completions 接口地址。",
    },
    {
      key: `${active}.model`,
      label: "模型代码",
      technicalTerm: "Model",
      placeholder: selected.defaultModel,
      help: selected.defaultModel ? `不填写时使用默认模型：${selected.defaultModel}` : "填写服务商提供的模型代码。",
    },
  ];
}

function isRequiredLlmFieldMissing(active: LlmProviderKind, field: SettingField, value: string) {
  if (field.checkbox || value.trim()) {
    return false;
  }
  if (field.key.endsWith(".apiKey")) {
    return true;
  }
  return active === "custom" && (field.key.endsWith(".endpoint") || field.key.endsWith(".model"));
}

function UrlImportSettingsSection({
  form,
  testUrl,
  uploadPending,
  testPending,
  onFieldChange,
  onTestUrlChange,
  onUpload,
  onTest,
}: {
  form: Record<string, string>;
  testUrl: string;
  uploadPending: boolean;
  testPending: boolean;
  onFieldChange: (key: string, value: string) => void;
  onTestUrlChange: (value: string) => void;
  onUpload: (file: File) => void;
  onTest: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cookiesSource = normalizeCookiesSource(form["urlImport.cookiesSource"]);
  const hasCookiesFile = Boolean(form["urlImport.cookiesFile"]);

  return (
    <SettingsSection
      id="url-import"
      title="URL 导入 · 登录态"
      description="某些网站需要登录才能下载。优先读取你本机浏览器 cookies，也可以上传 cookies.txt。"
      icon={<Globe2 className="h-5 w-5" />}
    >
      <div className="space-y-5">
        <label className="block max-w-xl">
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="text-base font-medium">cookies 来源</span>
            <HelpHint>先在浏览器登录目标网站，再选择对应浏览器。Chrome / Edge 在 Windows 上可能需要先关闭所有浏览器窗口。</HelpHint>
          </span>
          <select
            className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
            value={cookiesSource}
            onChange={(event) => onFieldChange("urlImport.cookiesSource", normalizeCookiesSource(event.target.value))}
          >
            <option value="none">不使用 cookies</option>
            <option value="browser:firefox">读取 Firefox 登录态（推荐）</option>
            <option value="browser:chrome">读取 Chrome 登录态</option>
            <option value="browser:edge">读取 Edge 登录态</option>
            <option value="file">使用上传的 cookies.txt</option>
          </select>
        </label>

        <div className="rounded-lg border bg-background p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-base font-medium">cookies.txt 文件</p>
              <p className="mt-1 text-sm text-muted-foreground">
                当前：{hasCookiesFile ? "已配置" : "未配置"}。只接受 Netscape 格式 cookies.txt，保存到本机 data/secrets。
              </p>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.currentTarget.value = "";
                if (file) onUpload(file);
              }}
            />
            <Button type="button" variant="outline" disabled={uploadPending} onClick={() => inputRef.current?.click()}>
              <Upload className="h-4 w-4" />
              {uploadPending ? "正在上传..." : "上传 cookies.txt"}
            </Button>
          </div>
        </div>

        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
          Windows 安全提示：如果选 Chrome / Edge，请先关闭所有浏览器窗口，yt-dlp 才能读取 cookies 文件；Firefox 通常不需要关闭。
        </div>

        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <label className="block">
            <span className="text-base font-medium">测试链接</span>
            <input
              className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
              value={testUrl}
              placeholder="粘贴一条你能访问、可能需要登录的视频链接"
              onChange={(event) => onTestUrlChange(event.target.value)}
            />
          </label>
          <Button type="button" variant="outline" disabled={testPending || !testUrl.trim()} onClick={onTest}>
            <KeyRound className={cn("h-4 w-4", testPending && "animate-spin")} />
            {testPending ? "测试中..." : "测试 cookies"}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}

function normalizeCookiesSource(value: string | undefined): UrlImportCookiesSource {
  if (value === "browser:firefox" || value === "browser:chrome" || value === "browser:edge" || value === "file" || value === "none") {
    return value;
  }
  return "none";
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
  const missingFields = group.stage === "required" ? group.fields.filter((field) => !field.checkbox && !(form[field.key] ?? "").trim()) : [];

  return (
    <SettingsSection id={group.id} title={group.title} description={group.description} icon={icon} action={group.stage === "required" ? testButton : null}>
      <details open={group.stage === "required"} className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg border bg-background px-3 py-2 text-base font-medium [&::-webkit-details-marker]:hidden">
          <span>{group.stage === "required" ? "必填项已展开" : "高级选项，点击展开"}</span>
          <span className="text-sm text-muted-foreground group-open:hidden">展开</span>
          <span className="hidden text-sm text-muted-foreground group-open:inline">收起</span>
        </summary>
        <div className="mt-4">
          {missingFields.length > 0 && (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-base text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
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
        </div>
      </details>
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
      <div className="p-5 text-base">{children}</div>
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
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span className="text-base font-medium">{field.label}</span>
        {field.technicalTerm && <span className="text-sm text-muted-foreground">({field.technicalTerm})</span>}
        {field.help && <HelpHint>{field.help}</HelpHint>}
      </span>
      {field.secret ? (
        <SecretInput value={value} placeholder={field.placeholder} onChange={onChange} />
      ) : field.checkbox ? (
        <span className="mt-3 flex items-center gap-2 text-base">
          <input
            className="h-5 w-5 rounded border-input text-primary focus:ring-primary/40"
            type="checkbox"
            checked={(value || "false") === "true"}
            onChange={(event) => onChange(event.target.checked ? "true" : "false")}
          />
          开启
        </span>
      ) : (
        <input
          className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
          value={value}
          placeholder={field.placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {field.help && <p className="mt-1.5 text-sm leading-5 text-muted-foreground">{field.help}</p>}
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
    <div className="mt-2 flex h-11 items-center rounded-md border border-input bg-background transition focus-within:ring-2 focus-within:ring-primary/40">
      <input
        className="h-full min-w-0 flex-1 rounded-l-md bg-transparent px-3 text-base outline-none"
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0"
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
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 break-all font-mono text-base text-foreground">{value}</p>
    </div>
  );
}

function areRecordValuesEqual(left: Record<string, string>, right: Record<string, string>) {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if ((left[key] ?? "") !== (right[key] ?? "")) {
      return false;
    }
  }
  return true;
}

function isTemplateDraftDirty(
  editing: PromptTemplate | null,
  draft: { name: string; description: string; content: string }
) {
  if (!editing) {
    return Boolean(draft.name.trim() || draft.description.trim() || draft.content.trim());
  }
  return (
    draft.name !== editing.name ||
    draft.description !== (editing.description ?? "") ||
    draft.content !== editing.content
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
  actions: Record<NonNullable<SettingGroup["test"]>, () => void>,
  t: TFunction
) {
  if (!test) {
    return null;
  }
  const pending = test === "asr" ? asrPending : test === "tos" ? tosPending : llmPending;
  return (
    <Button type="button" variant="outline" disabled={pending} onClick={actions[test]}>
      <KeyRound className={cn("h-4 w-4", pending && "animate-spin")} />
      {pending ? t("actions.testing") : t("actions.testConnection")}
    </Button>
  );
}
