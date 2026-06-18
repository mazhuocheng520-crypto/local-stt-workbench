import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Bell, CheckCircle2, ClipboardList, Database, Eye, EyeOff, FileDown, Globe2, KeyRound, Mic2, Pencil, Plus, ServerCog, Settings2, ShieldCheck, Sparkles, Star, Trash2, Upload, XCircle } from "lucide-react";
import type { LlmProfile, LlmProviderKind, PromptTemplate } from "@local-stt/shared";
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
import { useUnsavedChangesPrompt, type UnsavedChangesPromptState } from "@/lib/use-unsaved-changes";
import {
  ensureNotificationPermission,
  getNotificationPermissionState,
  readRevisionNotificationPreference,
  writeRevisionNotificationPreference,
  type BrowserNotificationPermission,
  type RevisionNotificationPreference,
} from "@/lib/notification";
import { triggerBrowserDownload } from "@/lib/download";
import {
  clearErrorReports,
  authorizeOpenAIOAuth,
  createManualBackup,
  createLlmProfile,
  createPromptTemplate,
  deleteLlmProfile,
  deletePromptTemplate,
  disconnectOpenAIOAuth,
  duplicatePromptTemplate,
  getHealth,
  getMetrics,
  getOpenAIOAuthStatus,
  getSettings,
  listBackups,
  listLlmProfiles,
  listErrorReports,
  listPromptTemplates,
  saveSettings,
  setDefaultLlmProfile,
  testAsrSettings,
  testLlmProfile,
  testLlmProfileDraft,
  testLlmSettings,
  testTosSettings,
  testUrlImportCookies,
  updatePromptTemplate,
  updateLlmProfile,
  uploadUrlImportCookies,
  type BackupsResponse,
  type UpsertLlmProfileRequest,
  type UrlImportCookiesSource,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { toErrorToast, toUserErrorMessage } from "@/lib/error-messages";
import { buildSettingsDiagnosticFilename, buildSettingsDiagnosticText } from "./settings-diagnostics";
import { appTitle, appVersion, formatBytes, useDocumentTitle } from "./_shared";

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
  { key: "notifications", label: "桌面通知", icon: Bell },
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

type LlmModelOption = {
  value: string;
  label: string;
  description: string;
};

const codexOAuthModelOptions: LlmModelOption[] = [
  {
    value: "gpt-5.5",
    label: "推荐 · 最稳质量",
    description: "适合长稿精修、复杂课程整理、需要更好结构和表达一致性的任务。",
  },
  {
    value: "gpt-5.4",
    label: "均衡 · 日常整理",
    description: "适合常规逐字稿润色、会议纪要、批量整理，质量和速度比较平衡。",
  },
  {
    value: "gpt-5.4-mini",
    label: "快速 · 草稿预处理",
    description: "适合短稿、初稿、低风险批量预处理；速度优先，复杂改写不建议首选。",
  },
];

const llmProviderOptions: Array<{
  value: LlmProviderKind;
  label: string;
  description: string;
  defaultEndpoint?: string;
  defaultModel?: string;
  docsUrl?: string;
  requiresApiKey?: boolean;
  modelOptions?: LlmModelOption[];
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
    value: "codex-oauth",
    label: "Codex (OpenAI OAuth)",
    description: "用 ChatGPT 账号登录，不需要在这里粘贴 API Key。",
    defaultEndpoint: "https://chatgpt.com/backend-api/codex/responses",
    defaultModel: "gpt-5.5",
    docsUrl: "https://developers.openai.com/codex/cli",
    requiresApiKey: false,
    modelOptions: codexOAuthModelOptions,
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
  return value === "deepseek" || value === "kimi" || value === "openai" || value === "codex-oauth" || value === "custom" ? value : "volcengine";
}

type LlmProfileFormValues = {
  name: string;
  providerKind: LlmProviderKind;
  apiKey: string;
  endpoint: string;
  model: string;
  thinkingEnabled: boolean;
  notes: string;
  isDefault: boolean;
};

type LlmProfileEditorState =
  | { mode: "create"; values: LlmProfileFormValues }
  | { mode: "edit"; profile: LlmProfile; values: LlmProfileFormValues };

function UnsavedChangesDialog({ prompt, title }: { prompt: UnsavedChangesPromptState; title: string }) {
  if (!prompt.pendingHref) {
    return null;
  }

  return (
    <SimpleConfirmDialog
      title={title}
      description={prompt.message}
      busy={false}
      confirmLabel="离开"
      onCancel={prompt.cancelNavigation}
      onConfirm={prompt.confirmNavigation}
    />
  );
}

export function SettingsPage() {
  useDocumentTitle(`设置 · ${appTitle}`);
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const displayMode = useDisplayMode();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: getHealth });
  const llmProfilesQuery = useQuery({ queryKey: ["llm-profiles"], queryFn: listLlmProfiles });
  const promptTemplatesQuery = useQuery({ queryKey: ["prompt-templates"], queryFn: listPromptTemplates });
  const errorReportsQuery = useQuery({ queryKey: ["error-reports"], queryFn: () => listErrorReports(20) });
  const metricsQuery = useQuery({ queryKey: ["metrics"], queryFn: getMetrics });
  const backupsQuery = useQuery({ queryKey: ["backups"], queryFn: listBackups });
  const [form, setForm] = useState<Record<string, string>>({});
  const [testMessage, setTestMessage] = useState("");
  const [profileEditor, setProfileEditor] = useState<LlmProfileEditorState | null>(null);
  const [deleteProfileTarget, setDeleteProfileTarget] = useState<LlmProfile | null>(null);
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
  const settingsDirty = useMemo(
    () => Boolean(settingsQuery.data?.settings) && !areRecordValuesEqual(form, settingsQuery.data?.settings ?? {}),
    [form, settingsQuery.data?.settings]
  );

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  useEffect(() => {
    if (!settingsQuery.isSuccess) {
      return;
    }

    const scrollToCurrentHash = () => {
      const rawHash = window.location.hash.slice(1);
      if (!rawHash) {
        return;
      }

      let targetId = rawHash;
      try {
        targetId = decodeURIComponent(rawHash);
      } catch {
        targetId = rawHash;
      }

      window.requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({ block: "start" });
      });
    };

    scrollToCurrentHash();
    window.addEventListener("hashchange", scrollToCurrentHash);
    return () => window.removeEventListener("hashchange", scrollToCurrentHash);
  }, [settingsQuery.isSuccess]);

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

  const unsavedChangesPrompt = useUnsavedChangesPrompt(settingsDirty && !saveMutation.isPending);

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

  const saveProfileMutation = useMutation({
    mutationFn: async (editor: LlmProfileEditorState) => {
      const payload = profileFormToRequest(editor.values, editor.mode);
      if (payload.providerKind === "codex-oauth") {
        const status = await getOpenAIOAuthStatus();
        if (!status.data.connected) {
          throw new Error("请先在「OpenAI 账号连接」里登录 OpenAI 账号，再保存 Codex (OpenAI OAuth) 服务。");
        }
      }
      return editor.mode === "create" ? createLlmProfile(payload) : updateLlmProfile(editor.profile.id, payload);
    },
    onSuccess: async (profile) => {
      setProfileEditor(null);
      setTestMessage(`AI 服务「${profile.name}」已保存`);
      toast({ tone: "success", message: "AI 服务已保存" });
      await queryClient.invalidateQueries({ queryKey: ["llm-profiles"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 服务保存失败")),
  });

  const draftProfileTestMutation = useMutation({
    mutationFn: (values: LlmProfileFormValues) =>
      testLlmProfileDraft({ ...profileFormToRequest(values, "create"), name: values.name.trim() || "未命名 AI 服务" }),
    onSuccess: (result) => {
      setTestMessage(result.message);
      toast({ tone: result.ok ? "success" : "warning", message: result.message });
    },
    onError: (error) => toast(toErrorToast(error, "AI 服务测试失败")),
  });

  const savedProfileTestMutation = useMutation({
    mutationFn: testLlmProfile,
    onSuccess: async (result) => {
      setTestMessage(result.message);
      toast({ tone: result.ok ? "success" : "warning", message: result.message });
      await queryClient.invalidateQueries({ queryKey: ["llm-profiles"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 服务测试失败")),
  });

  const setDefaultProfileMutation = useMutation({
    mutationFn: setDefaultLlmProfile,
    onSuccess: async (profile) => {
      setTestMessage(`默认 AI 服务已改为「${profile.name}」`);
      toast({ tone: "success", message: "默认 AI 服务已更新" });
      await queryClient.invalidateQueries({ queryKey: ["llm-profiles"] });
    },
    onError: (error) => toast(toErrorToast(error, "默认 AI 服务更新失败")),
  });

  const deleteProfileMutation = useMutation({
    mutationFn: deleteLlmProfile,
    onSuccess: async () => {
      setDeleteProfileTarget(null);
      toast({ tone: "success", message: "AI 服务已删除" });
      await queryClient.invalidateQueries({ queryKey: ["llm-profiles"] });
    },
    onError: (error) => toast(toErrorToast(error, "AI 服务删除失败")),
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

  const createBackupMutation = useMutation({
    mutationFn: createManualBackup,
    onSuccess: async (backup) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["backups"] }),
        queryClient.invalidateQueries({ queryKey: ["metrics"] }),
      ]);
      toast({ tone: "success", message: `手动备份已创建：${backup.name}` });
    },
    onError: (error) => toast(toErrorToast(error, "创建备份失败")),
  });

  const buildDiagnostics = async () => {
    const [healthResult, metricsResult, settingsResult, errorReportsResult, profilesResult] = await Promise.allSettled([
      healthQuery.refetch(),
      metricsQuery.refetch(),
      settingsQuery.refetch(),
      errorReportsQuery.refetch(),
      llmProfilesQuery.refetch(),
    ]);
    const generatedAt = new Date().toISOString();
    const diagnostic = buildSettingsDiagnosticText({
      appVersion,
      generatedAt,
      url: window.location.href,
      userAgent: navigator.userAgent,
      health: queryData(healthResult, healthQuery.data),
      healthError: queryError(healthResult, healthQuery.error),
      metrics: queryData(metricsResult, metricsQuery.data),
      metricsError: queryError(metricsResult, metricsQuery.error),
      settings: queryData(settingsResult, settingsQuery.data)?.settings ?? settingsQuery.data?.settings ?? null,
      settingsError: queryError(settingsResult, settingsQuery.error),
      errorReports: queryData(errorReportsResult, errorReportsQuery.data),
      errorReportsError: queryError(errorReportsResult, errorReportsQuery.error),
      llmProfiles: queryData(profilesResult, llmProfilesQuery.data),
      llmProfilesError: queryError(profilesResult, llmProfilesQuery.error),
    });
    return { diagnostic, generatedAt };
  };

  const copyDiagnostics = async () => {
    const { diagnostic } = await buildDiagnostics();
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("当前浏览器不支持复制到剪贴板");
      }
      await navigator.clipboard.writeText(diagnostic);
      toast({ tone: "success", message: "已复制诊断信息，敏感密钥已脱敏" });
    } catch {
      toast({ tone: "error", message: "复制诊断失败，请在浏览器允许剪贴板权限后重试" });
    }
  };

  const downloadDiagnostics = async () => {
    try {
      const { diagnostic, generatedAt } = await buildDiagnostics();
      triggerBrowserDownload(new Blob([diagnostic], { type: "text/plain;charset=utf-8" }), buildSettingsDiagnosticFilename(generatedAt));
      toast({ tone: "success", message: "已下载诊断包，敏感密钥已脱敏" });
    } catch {
      toast({ tone: "error", message: "下载诊断包失败，请稍后重试" });
    }
  };

  const copyPath = async (path: string) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("当前浏览器不支持复制到剪贴板");
      }
      await navigator.clipboard.writeText(path);
      toast({ tone: "success", message: "路径已复制" });
    } catch {
      toast({ tone: "error", message: "复制路径失败，请手动选择路径" });
    }
  };

  return (
    <div className="min-w-0 space-y-6 overflow-x-hidden animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "工作区", to: "/app" }, { label: "设置" }]}
        title="设置"
        description="连接你的语音识别、火山云盘和 AI 服务。敏感字段只保存在本机数据库里。"
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => void downloadDiagnostics()}>
              <FileDown className="h-4 w-4" />
              下载诊断包
            </Button>
            <Button type="button" variant="outline" onClick={() => void copyDiagnostics()}>
              <ClipboardList className="h-4 w-4" />
              复制诊断
            </Button>
            <Button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? "正在保存..." : "保存设置"}
            </Button>
          </>
        }
      />

      <div className="grid min-w-0 gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="min-w-0 lg:sticky lg:top-8 lg:self-start">
          <nav className="panel flex max-w-full gap-1 overflow-x-auto p-2 lg:block lg:overflow-visible" aria-label="设置分组">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.key}
                  href={`#${item.key}`}
                  className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:w-full"
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </a>
              );
            })}
          </nav>
        </aside>

        <div className="min-w-0 space-y-5">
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
                <div className="rounded-lg border border-border bg-muted/20 p-4">
                  <label className="flex min-w-0 items-start gap-3">
                    <input
                      className="mt-0.5 h-5 w-5 shrink-0 rounded border-input text-primary focus:ring-primary/40"
                      type="checkbox"
                      checked={(form["personalMemory.enabled"] ?? "true") !== "false"}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, "personalMemory.enabled": event.target.checked ? "true" : "false" }))
                      }
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">个人记忆参与 AI 整理</span>
                      <span className="mt-1 block text-sm leading-6 text-muted-foreground">
                        关闭后，记忆中心里的个人背景仍会保存在本机，但不会拼进 AI 校对、整理和改写提示词。
                      </span>
                    </span>
                  </label>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-4">
                  <label className="flex min-w-0 items-start gap-3">
                    <input
                      className="mt-0.5 h-5 w-5 shrink-0 rounded border-input text-primary focus:ring-primary/40"
                      type="checkbox"
                      checked={form["workflow.autoSummaryEnabled"] === "true"}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, "workflow.autoSummaryEnabled": event.target.checked ? "true" : "false" }))
                      }
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">转写完成后自动生成全文总结</span>
                      <span className="mt-1 block text-sm leading-6 text-muted-foreground">
                        开启后，每次转写成功都会自动调用 AI 整理；默认关闭，手动整理入口不受影响。
                      </span>
                    </span>
                  </label>
                </div>
              </SettingsSection>

              <NotificationPreferenceSection />

              <LlmSettingsSection
                profiles={llmProfilesQuery.data ?? []}
                loading={llmProfilesQuery.isLoading}
                testingProfileId={savedProfileTestMutation.variables ?? null}
                settingDefaultId={setDefaultProfileMutation.variables ?? null}
                deletingProfileId={deleteProfileMutation.variables ?? null}
                onAdd={() => setProfileEditor({ mode: "create", values: emptyLlmProfileForm() })}
                onEdit={(profile) => setProfileEditor({ mode: "edit", profile, values: profileToForm(profile) })}
                onTest={(profile) => savedProfileTestMutation.mutate(profile.id)}
                onSetDefault={(profile) => setDefaultProfileMutation.mutate(profile.id)}
                onDelete={setDeleteProfileTarget}
              />

              <OpenAIOAuthSection />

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
                <BackupCenter
                  response={backupsQuery.data ?? null}
                  loading={backupsQuery.isLoading}
                  creating={createBackupMutation.isPending}
                  onCreate={() => createBackupMutation.mutate()}
                  onCopyPath={copyPath}
                />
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
                  <InfoCard label="版本" value={appVersion} />
                  <InfoCard label="运行方式" value="本机 Vite + Fastify + SQLite" />
                  <InfoCard label="开源协议" value="MIT" />
                </div>
              </SettingsSection>
            </>
          )}

          {testMessage && (
            <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm">{testMessage}</p>
          )}
          <UnsavedChangesDialog prompt={unsavedChangesPrompt} title="离开设置页？" />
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
          {deleteProfileTarget && (
            <SimpleConfirmDialog
              title={`删除 AI 服务「${deleteProfileTarget.name}」？`}
              description="删除后，工作台下拉框不会再显示它。默认 AI 服务不能直接删除，请先把别的服务设为默认。"
              busy={deleteProfileMutation.isPending}
              confirmLabel="删除"
              onCancel={() => setDeleteProfileTarget(null)}
              onConfirm={() => deleteProfileMutation.mutate(deleteProfileTarget.id)}
            />
          )}
          {profileEditor && (
            <LlmProfileEditorDialog
              editor={profileEditor}
              saving={saveProfileMutation.isPending}
              testing={draftProfileTestMutation.isPending}
              onChange={setProfileEditor}
              onClose={() => setProfileEditor(null)}
              onSave={() => saveProfileMutation.mutate(profileEditor)}
              onTest={() => draftProfileTestMutation.mutate(profileEditor.values)}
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

const notificationPreferenceOptions: Array<{ value: RevisionNotificationPreference; label: string; description: string }> = [
  { value: "all", label: "完成和失败都通知", description: "整理完成、部分完成或失败时都提醒。" },
  { value: "success", label: "只通知完成", description: "只有全部成功时提醒。" },
  { value: "failed", label: "只通知失败", description: "失败或部分完成时提醒，方便回来重试。" },
  { value: "none", label: "不通知", description: "只在工作台页面显示状态。" },
];

function NotificationPreferenceSection() {
  const { toast } = useToast();
  const [preference, setPreference] = useState<RevisionNotificationPreference>(() => readRevisionNotificationPreference());
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() => getNotificationPermissionState());

  useEffect(() => {
    setPermission(getNotificationPermissionState());
  }, []);

  const requestPermission = async () => {
    const ok = await ensureNotificationPermission();
    const next = getNotificationPermissionState();
    setPermission(next);
    toast({
      tone: ok ? "success" : "warning",
      message: ok ? "桌面通知已开启。" : "浏览器没有授予通知权限，可以在浏览器设置里重新开启。",
    });
  };

  const updatePreference = async (value: RevisionNotificationPreference) => {
    setPreference(value);
    writeRevisionNotificationPreference(value);
    if (value !== "none" && permission === "default") {
      await requestPermission();
    }
  };

  const permissionText =
    permission === "granted"
      ? "浏览器通知权限已开启。"
      : permission === "denied"
        ? "浏览器已拒绝通知权限。"
        : permission === "default"
          ? "浏览器还没有授予通知权限。"
          : "当前环境不支持浏览器通知。";

  return (
    <SettingsSection
      id="notifications"
      title="桌面通知"
      description="AI 整理完成、部分完成或失败时，用浏览器通知提醒。"
      icon={<Bell className="h-5 w-5" />}
      action={
        <Button
          type="button"
          variant={permission === "granted" ? "secondary" : "outline"}
          onClick={requestPermission}
          disabled={permission === "unsupported" || permission === "granted"}
        >
          {permission === "granted" ? "已开启" : "开启浏览器通知"}
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="AI 整理桌面通知">
          {notificationPreferenceOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={preference === option.value}
              className={cn(
                "min-h-20 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
                preference === option.value ? "border-primary bg-primary text-primary-foreground" : "bg-background"
              )}
              onClick={() => void updatePreference(option.value)}
            >
              <span className="block font-medium">{option.label}</span>
              <span className={cn("mt-1 block text-sm", preference === option.value ? "text-primary-foreground/85" : "text-muted-foreground")}>
                {option.description}
              </span>
            </button>
          ))}
        </div>
        <p className={cn("rounded-md border px-3 py-2 text-sm", permission === "denied" ? "border-destructive/40 text-destructive" : "text-muted-foreground")}>
          {permissionText}
        </p>
      </div>
    </SettingsSection>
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

  const unsavedChangesPrompt = useUnsavedChangesPrompt(draftDirty && !saveMutation.isPending, "模板还没保存，确定离开吗？");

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
      <UnsavedChangesDialog prompt={unsavedChangesPrompt} title="离开模板编辑？" />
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

function OpenAIOAuthSection() {
  const { toast } = useToast();
  const statusQuery = useQuery({ queryKey: ["openai-oauth-status"], queryFn: getOpenAIOAuthStatus });
  const [connecting, setConnecting] = useState(false);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);

  const connect = async () => {
    setConnecting(true);
    try {
      const resp = await authorizeOpenAIOAuth();
      const popup = window.open(resp.data.auth_url, "openai-oauth", "width=600,height=700");
      if (!popup) {
        toast({ tone: "warning", message: "浏览器拦截了登录弹窗，请允许此站点弹窗后重试。" });
      }

      const startedAt = Date.now();
      const timer = window.setInterval(async () => {
        if (Date.now() - startedAt > 5 * 60 * 1000) {
          window.clearInterval(timer);
          setConnecting(false);
          toast({ tone: "error", message: "OpenAI 登录超时，请重试。" });
          return;
        }

        const fresh = await statusQuery.refetch();
        if (fresh.data?.data.connected) {
          window.clearInterval(timer);
          setConnecting(false);
          popup?.close();
          toast({ tone: "success", message: `已连接 OpenAI 账号（${fresh.data.data.account_id ?? "未知账号"}）` });
        }
      }, 5000);
    } catch (error) {
      setConnecting(false);
      toast(toErrorToast(error, "连接 OpenAI 账号失败"));
    }
  };

  const disconnectMutation = useMutation({
    mutationFn: disconnectOpenAIOAuth,
    onSuccess: async () => {
      setDisconnectConfirmOpen(false);
      await statusQuery.refetch();
      toast({ tone: "success", message: "已断开 OpenAI 账号连接" });
    },
    onError: (error) => toast(toErrorToast(error, "断开 OpenAI 账号失败")),
  });

  const connected = Boolean(statusQuery.data?.data.connected);
  const accountId = statusQuery.data?.data.account_id;

  return (
    <>
      <SettingsSection
        id="openai-oauth"
        title="OpenAI 账号连接"
        description="用 ChatGPT 账号登录，免去手动配置 API Key。连接后可在 AI 服务里选择 Codex (OpenAI OAuth)。"
        icon={<KeyRound className="h-5 w-5" />}
      >
        <div className="rounded-lg border bg-background p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className={cn("h-2.5 w-2.5 rounded-full", connected ? "bg-emerald-500" : "bg-muted-foreground")} />
              <div className="min-w-0">
                <p className="text-sm font-medium">{connected ? "已连接" : "未连接"}</p>
                {connected ? <p className="break-all text-xs text-muted-foreground">{accountId ?? "未知账号"}</p> : null}
              </div>
            </div>

            {connected ? (
              <Button type="button" variant="destructive" size="sm" onClick={() => setDisconnectConfirmOpen(true)}>
                断开连接
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={connect} disabled={connecting || statusQuery.isLoading}>
                <KeyRound className={cn("h-4 w-4", connecting && "animate-spin")} />
                {connecting ? "等待登录..." : "登录 OpenAI 账号"}
              </Button>
            )}
          </div>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            回调固定使用 localhost:1455 端口；如果提示端口占用，请先关闭正在执行登录的 Codex CLI 或其他占用程序。
          </p>
        </div>
      </SettingsSection>
      {disconnectConfirmOpen && (
        <SimpleConfirmDialog
          title="确定断开 OpenAI 账号连接？"
          description="断开后，Codex OAuth 服务将不能继续使用，已经保存的其他 AI 服务不受影响。"
          busy={disconnectMutation.isPending}
          confirmLabel="断开连接"
          onCancel={() => setDisconnectConfirmOpen(false)}
          onConfirm={() => disconnectMutation.mutate()}
        />
      )}
    </>
  );
}

function queryData<T>(result: PromiseSettledResult<{ data: T | undefined }>, current: T | undefined): T | undefined {
  return result.status === "fulfilled" ? result.value.data ?? current : current;
}

function queryError(result: PromiseSettledResult<{ error: unknown }>, current: unknown): unknown {
  return result.status === "fulfilled" ? result.value.error ?? current : result.reason;
}

function LlmSettingsSection({
  profiles,
  loading,
  testingProfileId,
  settingDefaultId,
  deletingProfileId,
  onAdd,
  onEdit,
  onTest,
  onSetDefault,
  onDelete,
}: {
  profiles: LlmProfile[];
  loading: boolean;
  testingProfileId: string | null;
  settingDefaultId: string | null;
  deletingProfileId: string | null;
  onAdd: () => void;
  onEdit: (profile: LlmProfile) => void;
  onTest: (profile: LlmProfile) => void;
  onSetDefault: (profile: LlmProfile) => void;
  onDelete: (profile: LlmProfile) => void;
}) {
  return (
    <SettingsSection
      id="llm"
      title="AI 服务（可保存多套）"
      description="可以保存 Kimi、豆包、DeepSeek、OpenAI、Codex OAuth 等多套接入信息。默认服务用于自动整理，工作台也可以临时切换。"
      icon={<Sparkles className="h-5 w-5" />}
      action={
        <Button type="button" onClick={onAdd}>
          <Plus className="h-4 w-4" />
          添加
        </Button>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" />
      ) : profiles.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/30 p-5">
          <p className="text-base font-medium">还没有 AI 服务</p>
          <p className="mt-1 text-sm text-muted-foreground">先添加一个服务，工作台才能生成 AI 整理稿。</p>
          <Button type="button" className="mt-4" onClick={onAdd}>
            <Plus className="h-4 w-4" />
            添加第一个 AI 服务
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {profiles.map((profile) => (
            <div key={profile.id} className="rounded-lg border border-border bg-background p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {profile.isDefault && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                        <Star className="h-3.5 w-3.5 fill-current" />
                        默认
                      </span>
                    )}
                    <h3 className="text-base font-semibold">{profile.name}</h3>
                    <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                      {formatLlmProviderName(profile.providerKind)}
                    </span>
                  </div>
                  <p className="mt-2 break-all text-sm text-muted-foreground">
                    {profile.model || "未填写模型"} · {profile.endpoint || "未填写接口"}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    {profile.lastTestOk === true ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <CheckCircle2 className="h-4 w-4" />
                        已测试连接
                      </span>
                    ) : profile.lastTestOk === false ? (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                        <XCircle className="h-4 w-4" />
                        测试未通过
                      </span>
                    ) : (
                      <span className="text-muted-foreground">未测试</span>
                    )}
                    {profile.notes && <span className="text-muted-foreground">备注：{profile.notes}</span>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => onEdit(profile)}>
                    <Pencil className="h-4 w-4" />
                    编辑
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={testingProfileId === profile.id} onClick={() => onTest(profile)}>
                    <KeyRound className={cn("h-4 w-4", testingProfileId === profile.id && "animate-spin")} />
                    测试
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={profile.isDefault || settingDefaultId === profile.id}
                    onClick={() => onSetDefault(profile)}
                  >
                    <Star className="h-4 w-4" />
                    {profile.isDefault ? "已是默认" : "设为默认"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={profile.isDefault || deletingProfileId === profile.id}
                    onClick={() => onDelete(profile)}
                  >
                    <Trash2 className="h-4 w-4" />
                    删除
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </SettingsSection>
  );
}

function LlmProfileEditorDialog({
  editor,
  saving,
  testing,
  onChange,
  onClose,
  onSave,
  onTest,
}: {
  editor: LlmProfileEditorState;
  saving: boolean;
  testing: boolean;
  onChange: (editor: LlmProfileEditorState) => void;
  onClose: () => void;
  onSave: () => void;
  onTest: () => void;
}) {
  const values = editor.values;
  const selected = llmProviderOptions.find((item) => item.value === values.providerKind) ?? llmProviderOptions[0];
  const requiresApiKey = selected.requiresApiKey !== false;
  const modelOptions = selected.modelOptions ?? [];
  const selectedModelOption = modelOptions.find((option) => option.value === values.model);
  const updateValues = (patch: Partial<LlmProfileFormValues>) => onChange({ ...editor, values: { ...values, ...patch } });
  const title = editor.mode === "create" ? "添加 AI 服务" : `编辑 AI 服务「${editor.profile.name}」`;
  const apiKeyPlaceholder = editor.mode === "edit" && editor.profile.apiKeyPreview ? `已保存：${editor.profile.apiKeyPreview}` : "粘贴 API Key";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-8">
      <div className="w-full max-w-3xl rounded-xl border border-border bg-card shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">名字要能看懂用途，例如“Kimi 长稿”或“OpenAI 备用”。</p>
          </div>
          <Button type="button" variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="space-y-5 p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="text-base font-medium">名字</span>
              <input
                className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
                value={values.name}
                placeholder="例如：Kimi 长稿"
                onChange={(event) => updateValues({ name: event.target.value })}
              />
            </label>
            <label className="block">
              <span className="text-base font-medium">服务商</span>
              <select
                className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
                value={values.providerKind}
                onChange={(event) => updateValues(providerDefaultsFor(normalizeLlmProviderKind(event.target.value)))}
              >
                {llmProviderOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {requiresApiKey ? (
              <label className="block">
                <span className="text-base font-medium">接入密码</span>
                <SecretInput value={values.apiKey} placeholder={apiKeyPlaceholder} onChange={(apiKey) => updateValues({ apiKey })} />
                {editor.mode === "edit" && <p className="mt-1.5 text-sm text-muted-foreground">不填会保留原来的密码。</p>}
              </label>
            ) : (
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm leading-6 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-100">
                <p className="font-medium">不需要填写接入密码</p>
                <p className="mt-1">先在下方「OpenAI 账号连接」里登录账号；这里不会保存 API Key。</p>
                <p className="mt-1">ChatGPT 账号通道默认使用 gpt-5.5；gpt-5-codex 可能会被 Codex 后端拒绝。</p>
              </div>
            )}
            {modelOptions.length > 0 ? (
              <label className="block">
                <span className="text-base font-medium">模型代码</span>
                <select
                  className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
                  value={values.model}
                  onChange={(event) => updateValues({ model: event.target.value })}
                >
                  {modelOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.value} · {option.label}
                    </option>
                  ))}
                </select>
                {selectedModelOption && (
                  <div className="mt-2 rounded-md border border-border bg-muted/40 p-3 text-sm leading-6 text-muted-foreground">
                    <p className="font-medium text-foreground">{selectedModelOption.label}</p>
                    <p>{selectedModelOption.description}</p>
                  </div>
                )}
              </label>
            ) : (
              <label className="block">
                <span className="text-base font-medium">模型代码</span>
                <input
                  className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
                  value={values.model}
                  placeholder={selected.defaultModel}
                  onChange={(event) => updateValues({ model: event.target.value })}
                />
              </label>
            )}
            {values.providerKind !== "codex-oauth" && (
              <label className="block md:col-span-2">
                <span className="text-base font-medium">接口网址</span>
                <input
                  className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
                  value={values.endpoint}
                  placeholder={selected.defaultEndpoint}
                  onChange={(event) => updateValues({ endpoint: event.target.value })}
                />
              </label>
            )}
            {values.providerKind === "volcengine" && (
              <label className="flex items-center gap-2 text-base">
                <input
                  className="h-5 w-5 rounded border-input text-primary focus:ring-primary/40"
                  type="checkbox"
                  checked={values.thinkingEnabled}
                  onChange={(event) => updateValues({ thinkingEnabled: event.target.checked })}
                />
                慢想模式
              </label>
            )}
            <label className="block md:col-span-2">
              <span className="text-base font-medium">备注</span>
              <textarea
                className="mt-2 min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none transition focus:ring-2 focus:ring-primary/40"
                value={values.notes}
                placeholder="可选，例如：长音频优先、便宜备用、客户项目专用"
                onChange={(event) => updateValues({ notes: event.target.value })}
              />
            </label>
            <label className="flex items-center gap-2 text-base md:col-span-2">
              <input
                className="h-5 w-5 rounded border-input text-primary focus:ring-primary/40"
                type="checkbox"
                checked={values.isDefault}
                onChange={(event) => updateValues({ isDefault: event.target.checked })}
              />
              设为默认 AI 服务
            </label>
          </div>

          {values.providerKind === "openai" && <OpenAICodexGuide />}
          {values.providerKind === "codex-oauth" && <CodexOAuthGuide />}

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            {selected.docsUrl && (
              <a className="mr-auto inline-flex items-center text-sm font-medium text-primary hover:underline" href={selected.docsUrl} target="_blank" rel="noreferrer">
                打开接入文档
              </a>
            )}
            <Button type="button" variant="outline" disabled={testing} onClick={onTest}>
              <KeyRound className={cn("h-4 w-4", testing && "animate-spin")} />
              {testing ? "测试中..." : "测试连接"}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="button" disabled={saving || !values.name.trim()} onClick={onSave}>
              {saving ? "保存中..." : "保存"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function OpenAICodexGuide() {
  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-100">
      <p className="text-base font-semibold">ChatGPT 订阅用户先走官方 Codex 登录</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>终端运行：npm install -g @openai/codex</li>
        <li>终端运行：codex login。如果不识别，试 codex --login。</li>
        <li>浏览器弹出后，用你的 ChatGPT 账号登录。</li>
        <li>符合条件的 Plus 用户可领 $5 API credit，Pro 用户可领 $50；实际以你的账户页面为准。</li>
        <li>通常要求订阅超过 7 天，并且 API 组织里有默认付款方式。</li>
        <li>只有在 platform.openai.com/api-keys 能创建 sk-... API Key，并且账户里有 API 余额时，才把 key 粘到上面的接入密码。</li>
      </ol>
      <p className="mt-2">不要粘贴 ChatGPT 网页登录 token。ChatGPT 订阅本身不能直接给第三方软件当 API 用。</p>
    </div>
  );
}

function CodexOAuthGuide() {
  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-100">
      <p className="text-base font-semibold">使用 OpenAI 账号连接</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>先在「OpenAI 账号连接」里点击登录 OpenAI 账号。</li>
        <li>浏览器弹窗完成 ChatGPT 登录后，会自动回到本地 1455 端口。</li>
        <li>模型下拉框里的 `gpt-5.5`、`gpt-5.4`、`gpt-5.4-mini` 已用当前 ChatGPT 账号通道实测通过。</li>
        <li>`gpt-5.4-nano`、`gpt-5.2-codex`、`codex-mini` 暂时会被 Codex 后端拒绝，所以没有放进下拉框。</li>
        <li>这里保存的只有模型代码；OAuth token 加密保存在本机数据库。</li>
        <li>如果测试提示授权失效，断开后重新登录即可。</li>
      </ol>
      <p className="mt-2">不要把 ChatGPT 网页 token 粘进接入密码；这个选项走本软件内置 OAuth 流程。</p>
    </div>
  );
}

function emptyLlmProfileForm(providerKind: LlmProviderKind = "volcengine"): LlmProfileFormValues {
  return {
    name: "",
    apiKey: "",
    notes: "",
    isDefault: false,
    ...providerDefaultsFor(providerKind),
  };
}

function providerDefaultsFor(providerKind: LlmProviderKind): Pick<LlmProfileFormValues, "providerKind" | "endpoint" | "model" | "thinkingEnabled"> {
  const selected = llmProviderOptions.find((item) => item.value === providerKind) ?? llmProviderOptions[0];
  return {
    providerKind,
    endpoint: selected.defaultEndpoint ?? "",
    model: selected.defaultModel ?? "",
    thinkingEnabled: false,
  };
}

function profileToForm(profile: LlmProfile): LlmProfileFormValues {
  return {
    name: profile.name,
    providerKind: profile.providerKind,
    apiKey: "",
    endpoint: profile.endpoint,
    model: profile.model,
    thinkingEnabled: profile.thinkingEnabled,
    notes: profile.notes ?? "",
    isDefault: profile.isDefault,
  };
}

function profileFormToRequest(values: LlmProfileFormValues, mode: "create" | "edit"): UpsertLlmProfileRequest {
  return {
    name: values.name.trim(),
    providerKind: values.providerKind,
    apiKey: values.providerKind === "codex-oauth" ? "" : values.apiKey.trim() || (mode === "create" ? "" : undefined),
    endpoint: values.endpoint.trim(),
    model: values.model.trim(),
    thinkingEnabled: values.providerKind === "volcengine" ? values.thinkingEnabled : undefined,
    notes: values.notes.trim() || null,
    isDefault: values.isDefault,
  };
}

function formatLlmProviderName(kind: LlmProviderKind) {
  return llmProviderOptions.find((item) => item.value === kind)?.label ?? kind;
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

        <label className="block max-w-3xl rounded-lg border bg-background p-4">
          <span className="flex items-start gap-3">
            <input
              className="mt-1 h-5 w-5 rounded border-input text-primary focus:ring-primary/40"
              type="checkbox"
              checked={(form["urlImport.allowProxyFakeIp"] || "false") === "true"}
              onChange={(event) => onFieldChange("urlImport.allowProxyFakeIp", event.target.checked ? "true" : "false")}
            />
            <span>
              <span className="block text-base font-medium">允许代理 fake-ip 段(198.18.0.0/15)</span>
              <span className="mt-1 block text-sm leading-6 text-muted-foreground">
                仅当你用 Clash/Surge 等代理的 fake-ip 模式导入视频时开启;这会放宽对该网段的 SSRF 拦截,请仅在信任本机网络环境时使用。
              </span>
            </span>
          </span>
        </label>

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
    <section id={id} className="panel min-w-0 scroll-mt-8 overflow-hidden">
      <div className="flex min-w-0 flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</div>
          <div className="min-w-0">
            <h2 className="break-words text-base font-semibold">{title}</h2>
            <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">{description}</p>
          </div>
        </div>
        {action && <div className="sm:shrink-0">{action}</div>}
      </div>
      <div className="min-w-0 p-5 text-base">{children}</div>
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

function BackupCenter({
  response,
  loading,
  creating,
  onCreate,
  onCopyPath,
}: {
  response: BackupsResponse | null;
  loading: boolean;
  creating: boolean;
  onCreate: () => void;
  onCopyPath: (path: string) => void;
}) {
  const backups = response?.backups ?? [];
  const recentBackups = backups.slice(0, 6);
  return (
    <div className="mt-5 rounded-xl border border-border bg-muted/20 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold">备份中心</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            这里只创建和查看备份，不提供恢复或删除。恢复请先停止服务，再人工执行 `pnpm restore &lt;备份目录&gt;`。
          </p>
        </div>
        <Button type="button" onClick={onCreate} disabled={creating}>
          <Database className="h-4 w-4" />
          {creating ? "正在备份..." : "创建手动备份"}
        </Button>
      </div>
      <div className="mt-4 grid gap-3 text-sm md:grid-cols-2">
        <div>
          <p className="text-muted-foreground">备份目录</p>
          <p className="mt-1 break-all font-mono text-foreground">{response?.backupRoot ?? "读取中..."}</p>
        </div>
        <div>
          <p className="text-muted-foreground">最近备份</p>
          <p className="mt-1 text-foreground">{backups[0] ? formatBackupCreatedAt(backups[0].createdAt) : "暂无"}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {loading ? (
          <p className="text-sm text-muted-foreground">正在读取备份列表...</p>
        ) : recentBackups.length === 0 ? (
          <p className="text-sm text-muted-foreground">还没有备份。</p>
        ) : (
          recentBackups.map((backup) => (
            <div key={backup.id} className="rounded-lg border border-border bg-background px-3 py-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{formatBackupType(backup.type)}</span>
                    <span className="text-sm text-muted-foreground">{formatBackupCreatedAt(backup.createdAt)}</span>
                    {!backup.manifestOk && <span className="text-sm text-amber-700 dark:text-amber-300">manifest 缺失</span>}
                    {!backup.databaseIncluded && <span className="text-sm text-destructive">未包含 app.db</span>}
                  </div>
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{backup.path}</p>
                  <p className="mt-1 text-xs text-muted-foreground">包含：{formatBackupTargets(backup.copied)}</p>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => onCopyPath(backup.path)}>
                  <ClipboardList className="h-4 w-4" />
                  复制路径
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function formatBackupType(type: "manual" | "auto" | "legacy") {
  if (type === "manual") return "手动备份";
  if (type === "auto") return "自动备份";
  return "旧版备份";
}

function formatBackupCreatedAt(value: string | null) {
  return value ? new Date(value).toLocaleString() : "时间未知";
}

function formatBackupTargets(targets: string[]) {
  if (targets.length === 0) {
    return "manifest 未记录";
  }
  return targets.map(formatBackupTarget).join("、");
}

function formatBackupTarget(target: string) {
  const labels: Record<string, string> = {
    "app.db": "数据库",
    projects: "项目文件",
    "reference-materials": "参考资料",
    "credential-key.bin": "凭证加密 key",
  };
  return labels[target] ?? target;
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
