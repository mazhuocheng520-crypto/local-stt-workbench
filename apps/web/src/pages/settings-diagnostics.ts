import type { ErrorReportListResponse, HealthResponse, LlmProfile } from "@local-stt/shared";
import type { SystemMetrics } from "@/lib/api";
import { toUserErrorMessage } from "@/lib/error-messages";

export type SettingsDiagnosticInput = {
  appVersion: string;
  generatedAt: string;
  url?: string;
  userAgent?: string;
  settings?: Record<string, string> | null;
  settingsError?: unknown;
  health?: HealthResponse | null;
  healthError?: unknown;
  metrics?: SystemMetrics | null;
  metricsError?: unknown;
  errorReports?: ErrorReportListResponse | null;
  errorReportsError?: unknown;
  llmProfiles?: LlmProfile[] | null;
  llmProfilesError?: unknown;
};

const requiredSettingGroups = [
  {
    label: "ASR",
    keys: ["volcengine.asr.appKey", "volcengine.asr.accessKey", "volcengine.asr.resourceId"],
  },
  {
    label: "TOS",
    keys: ["volcengine.tos.accessKey", "volcengine.tos.secretKey", "volcengine.tos.bucket"],
  },
] as const;

const readableSettingKeys = [
  "llm.active",
  "volcengine.llm.model",
  "volcengine.llm.endpoint",
  "urlImport.cookiesSource",
  "personalMemory.enabled",
] as const;

export function buildSettingsDiagnosticText(input: SettingsDiagnosticInput) {
  const settings = input.settings ?? {};
  const lines = [
    "# 听课记诊断信息",
    "",
    `生成时间：${input.generatedAt}`,
    `版本：${input.appVersion}`,
    `页面：${redactSensitiveText(input.url ?? "未知")}`,
    `浏览器：${redactSensitiveText(input.userAgent ?? "未知")}`,
    "",
    "## 服务状态",
    ...formatHealth(input.health, input.healthError),
    "",
    "## 本机与数据",
    ...formatMetrics(input.metrics, input.metricsError),
    "",
    "## 配置完整度",
    ...formatRequiredSettings(settings, input.settingsError),
    "",
    "## 常用配置（已脱敏）",
    ...formatReadableSettings(settings, input.settingsError),
    "",
    "## AI 服务",
    ...formatLlmProfiles(input.llmProfiles, input.llmProfilesError),
    "",
    "## 最近错误",
    ...formatErrorReports(input.errorReports, input.errorReportsError),
    "",
    "说明：诊断信息只包含配置是否存在、运行状态和最近错误；不会复制 API Key、访问密钥、cookies 或密码原文。",
  ];
  return `${lines.join("\n")}\n`;
}

export function buildSettingsDiagnosticFilename(generatedAt: string) {
  const stamp = generatedAt
    .replace(/[:.]/g, "-")
    .replace(/[^\dA-Za-zT_-]/g, "")
    .slice(0, 19);
  return `tingke-diagnostics-${stamp || "unknown"}.txt`;
}

function formatHealth(health: HealthResponse | null | undefined, error: unknown) {
  if (!health) {
    return [`状态：${error ? redactedUserError(error, "健康检查读取失败") : "未读取到健康检查"}`];
  }
  return [
    `API：${health.ok ? "正常" : "异常"}（${redactSensitiveText(health.message)}）`,
    `后端版本：${health.version}`,
    `数据库：${health.db}`,
    `FFmpeg：${health.ffmpegAvailable ? "可用" : "不可用"}`,
    `yt-dlp：${health.ytDlpAvailable ? `可用 ${health.ytDlpVersion ?? ""}`.trim() : "不可用"}`,
    `ASR 配置：${health.asrConfigured ? "已配置" : "未配置"}`,
    `TOS 配置：${health.tosConfigured ? "已配置" : "未配置"}`,
    `服务时间：${health.timestamp}`,
  ];
}

function formatMetrics(metrics: SystemMetrics | null | undefined, error: unknown) {
  if (!metrics) {
    return [`状态：${error ? redactedUserError(error, "指标读取失败") : "未读取到系统指标"}`];
  }
  return [
    `数据目录：${redactSensitiveText(metrics.system.dataDir)}`,
    `Node：${redactSensitiveText(metrics.system.nodeVersion)}`,
    `平台：${redactSensitiveText(metrics.system.platform)} ${redactSensitiveText(metrics.system.arch)}`,
    `运行时间：${formatSeconds(metrics.system.uptimeSec)}`,
    `数据占用：${formatBytes(metrics.disk.totalBytes)}`,
    `项目数：${metrics.database.projects ?? 0}`,
    `媒体数：${metrics.database.mediaFiles ?? 0}`,
    `转写任务：总 ${metrics.jobs.total} / 进行中 ${metrics.jobs.running} / 成功 ${metrics.jobs.succeeded} / 失败 ${metrics.jobs.failed}`,
  ];
}

function formatRequiredSettings(settings: Record<string, string>, error: unknown) {
  if (error) {
    return [`状态：${redactedUserError(error, "设置读取失败")}`];
  }
  return requiredSettingGroups.map((group) => {
    const missing = group.keys.filter((key) => !hasValue(settings[key]));
    return `${group.label}：${missing.length === 0 ? "完整" : `缺 ${missing.join(", ")}`}`;
  });
}

function formatReadableSettings(settings: Record<string, string>, error: unknown) {
  if (error) {
    return [`状态：${redactedUserError(error, "设置读取失败")}`];
  }
  return readableSettingKeys.map((key) => `${key}：${maskSettingValue(key, settings[key])}`);
}

function formatLlmProfiles(profiles: LlmProfile[] | null | undefined, error: unknown) {
  if (!profiles) {
    return [`状态：${error ? redactedUserError(error, "AI 服务读取失败") : "未读取到 AI 服务配置"}`];
  }
  if (profiles.length === 0) {
    return ["AI 服务数量：0"];
  }
  return [
    `AI 服务数量：${profiles.length}`,
    ...profiles.map((profile) => {
      const defaultText = profile.isDefault ? "，默认" : "";
      const authText = profile.providerKind === "codex-oauth" ? "，OpenAI OAuth" : "";
      return `- ${redactSensitiveText(profile.name)}：${profile.providerKind}${defaultText}${authText}，模型 ${redactSensitiveText(profile.model ?? "未设置")}`;
    }),
  ];
}

function formatErrorReports(reports: ErrorReportListResponse | null | undefined, error: unknown) {
  if (!reports) {
    return [`状态：${error ? redactedUserError(error, "最近错误读取失败") : "未读取到最近错误"}`];
  }
  if (reports.items.length === 0) {
    return ["最近错误：0 条"];
  }
  return reports.items.slice(0, 5).map((report, index) => {
    const message = limit(redactSensitiveText(report.message), 300);
    const stack = report.stack ? `\n  stack: ${limit(redactSensitiveText(report.stack.replace(/\s+/g, " ")), 500)}` : "";
    const action = report.userAction ? `\n  action: ${redactSensitiveText(report.userAction)}` : "";
    return `${index + 1}. [${redactSensitiveText(report.source)}] ${report.occurredAt} ${message}${action}${stack}`;
  });
}

function maskSettingValue(key: string, value: string | undefined) {
  if (!hasValue(value)) {
    return "未设置";
  }
  if (isSensitiveSettingKey(key)) {
    return "已设置（已脱敏）";
  }
  return redactSensitiveText(value);
}

function isSensitiveSettingKey(key: string) {
  return /key|secret|password|token|cookie/i.test(key);
}

function hasValue(value: string | null | undefined): value is string {
  return Boolean(value && value.trim().length > 0);
}

function limit(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max)}...` : value;
}

function redactedUserError(error: unknown, fallback: string) {
  return redactSensitiveText(toUserErrorMessage(error, fallback));
}

function redactSensitiveText(value: string) {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [已脱敏]")
    .replace(/\b(?:Cookie|Set-Cookie)\s*:\s*[^\n\r]+/gi, (match) => `${match.split(":")[0]}: [已脱敏]`)
    .replace(/([?&](?:api[_-]?key|apikey|access[_-]?key|secret[_-]?key|secret|token|password|cookie|session)=)[^&#\s]+/gi, "$1[已脱敏]")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, "[已脱敏]")
    .replace(
      /\b((?:api[_-]?key|access[_-]?key|secret[_-]?key|secret|token|password|cookie|session|authorization)\s*[:=]\s*)([^\s,;&"']{4,})/gi,
      "$1[已脱敏]"
    );
}

function formatSeconds(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "0 秒";
  }
  const minutes = Math.floor(seconds / 60);
  const remainSeconds = Math.floor(seconds % 60);
  if (minutes <= 0) {
    return `${remainSeconds} 秒`;
  }
  const hours = Math.floor(minutes / 60);
  const remainMinutes = minutes % 60;
  return hours > 0 ? `${hours} 小时 ${remainMinutes} 分钟` : `${minutes} 分 ${remainSeconds} 秒`;
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
