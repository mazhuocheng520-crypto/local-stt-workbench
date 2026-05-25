const defaultMessage = "操作失败，请稍后重试";

const rawMessageMap: Array<[RegExp, string]> = [
  [/项目名称不能为空/, "请填写项目名称"],
  [/Unsupported media type|不支持的文件类型/i, "暂不支持这个文件格式，请上传 MP3 / MP4 / WAV / M4A"],
  [/401|403|unauthorized|forbidden|凭证/i, "凭证错误，请检查相关设置"],
];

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

export async function readFriendlyResponseError(response: Response) {
  let raw = "";
  try {
    const body = (await response.clone().json()) as { error?: { message?: string }; message?: string };
    raw = body.error?.message ?? body.message ?? "";
  } catch {
    try {
      raw = await response.text();
    } catch {
      raw = "";
    }
  }

  return normalizeErrorMessage(raw, messageForStatus(response.status));
}

export function readFriendlyXhrError(xhr: XMLHttpRequest) {
  let raw = "";
  try {
    const body = JSON.parse(xhr.responseText) as { error?: { message?: string }; message?: string };
    raw = body.error?.message ?? body.message ?? "";
  } catch {
    raw = xhr.responseText;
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
    return "凭证错误，请检查相关设置";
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
