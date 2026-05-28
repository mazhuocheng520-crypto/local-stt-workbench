const defaultMessage = "操作失败，请稍后重试";

const rawMessageMap: Array<[RegExp, string]> = [
  [/项目名称不能为空/, "请填写项目名称"],
  [/Unsupported media type|不支持的文件类型/i, "暂不支持这个文件格式，请上传 MP3 / MP4 / WAV / M4A"],
  [/ENOENT/i, "文件没找到，请检查文件是否还在"],
  [/ECONNREFUSED/i, "连不上后端服务，请确认服务还在运行（重启 pnpm dev）"],
  [/ETIMEDOUT/i, "网络请求超时，请检查网络或稍后再试"],
  [/EACCES/i, "没有读写权限，请检查文件夹权限"],
  [/NODE_MODULE_VERSION/i, "Node 版本不对，请用 nvm use 20.18.1"],
  [/豆包.*(?:401|unauthorized)|(?:401|403|unauthorized|forbidden|凭证)/i, "接入密码不对，请到设置检查"],
  [/豆包.*429|429|too many requests/i, "请求太频繁，等 1 分钟再试"],
  [/TOS.*上传失败|云盘.*上传失败|bucket|Bucket/i, "云盘上传失败，请检查云盘配置和网络"],
];

const errorCodeMessageMap: Record<string, string> = {
  YT_DLP_NOT_FOUND: "未安装 yt-dlp，URL 导入功能暂不可用。请按文档安装后重启后端服务",
  LOGIN_REQUIRED: "该视频需要登录。请到设置页配置「URL 导入 · 登录态」后重试",
  VIDEO_UNAVAILABLE: "视频不可用。请检查链接是否正确，或是否有地区限制",
  PLATFORM_UNSUPPORTED: "平台暂不支持。请升级 yt-dlp 或换一个平台链接",
  TOO_LARGE: "视频超过 2GB，请用浏览器下载后再本地上传",
  NETWORK: "网络问题。请检查网络或代理后重试",
  TIMEOUT: "下载超时（90 分钟）。视频可能太长，建议本地下载后上传",
};

const technicalPatterns = [
  /invalid_type/i,
  /ZodError/i,
  /expected/i,
  /received/i,
  /path/i,
  /Required/i,
  /^\s*(?:\[|\{)/,
  /stack/i,
  /SyntaxError/i,
  /JSON/i,
  /请求失败[:：]\s*\d+/,
];

export function toUserErrorMessage(error: unknown, fallback = defaultMessage) {
  if (isNetworkError(error)) {
    return "网络异常，请检查连接后重试";
  }

  if (error instanceof Error) {
    return normalizeErrorMessage(error.message, fallback);
  }

  if (typeof error === "string") {
    return normalizeErrorMessage(error, fallback);
  }

  return fallback;
}

export function toErrorToast(error: unknown, fallback = defaultMessage) {
  return {
    tone: "error" as const,
    message: toUserErrorMessage(error, fallback),
    technicalDetails: getTechnicalDetails(error),
  };
}

export async function readFriendlyResponseError(response: Response) {
  let raw = "";
  let code = "";
  try {
    const body = (await response.clone().json()) as { error?: { code?: string; message?: string }; message?: string };
    code = body.error?.code ?? "";
    raw = body.error?.message ?? body.message ?? "";
  } catch {
    try {
      raw = await response.text();
    } catch {
      raw = "";
    }
  }

  if (code && errorCodeMessageMap[code]) {
    return errorCodeMessageMap[code];
  }
  return normalizeErrorMessage(raw, messageForStatus(response.status));
}

export function readFriendlyXhrError(xhr: XMLHttpRequest) {
  let raw = "";
  let code = "";
  try {
    const body = JSON.parse(xhr.responseText) as { error?: { code?: string; message?: string }; message?: string };
    code = body.error?.code ?? "";
    raw = body.error?.message ?? body.message ?? "";
  } catch {
    raw = xhr.responseText;
  }

  if (code && errorCodeMessageMap[code]) {
    return errorCodeMessageMap[code];
  }
  return normalizeErrorMessage(raw, messageForStatus(xhr.status));
}

function normalizeErrorMessage(raw: string, fallback = defaultMessage) {
  const message = raw.trim();
  if (!message) {
    return fallback;
  }

  for (const [pattern, friendly] of rawMessageMap) {
    if (pattern.test(message)) {
      return friendly;
    }
  }

  const statusMatch = message.match(/\b(401|403|500)\b/);
  if (statusMatch) {
    return messageForStatus(Number(statusMatch[1]));
  }

  if (technicalPatterns.some((pattern) => pattern.test(message))) {
    return fallback;
  }

  return message;
}

function messageForStatus(status: number) {
  if (status === 401 || status === 403) {
    return "接入密码不对，请到设置检查";
  }
  if (status >= 500) {
    return "服务处理失败，请稍后重试";
  }
  return defaultMessage;
}

function isNetworkError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }
  return /Failed to fetch|NetworkError|Network request failed|Load failed/i.test(error.message);
}

function getTechnicalDetails(error: unknown) {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return String(error);
  }
}
