export type LlmProviderKind = "volcengine" | "deepseek" | "kimi" | "openai" | "codex-oauth" | "custom";

export type LlmProviderPreset = {
  label: string;
  defaultEndpoint: string;
  defaultModel: string;
  docsUrl: string | null;
  maxContextTokens: number;
};

export const CODEX_OAUTH_DEFAULT_MODEL = "gpt-5.5";
export const CODEX_OAUTH_LEGACY_API_MODEL = "gpt-5-codex";

export const PROVIDER_PRESETS: Record<LlmProviderKind, LlmProviderPreset> = {
  volcengine: {
    label: "豆包（火山引擎）",
    defaultEndpoint: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
    defaultModel: "doubao-seed-1-6-251015",
    docsUrl: "https://www.volcengine.com/docs/82379",
    maxContextTokens: 32_000,
  },
  deepseek: {
    label: "DeepSeek",
    defaultEndpoint: "https://api.deepseek.com/v1/chat/completions",
    defaultModel: "deepseek-chat",
    docsUrl: "https://platform.deepseek.com/api-docs",
    maxContextTokens: 128_000,
  },
  kimi: {
    label: "Kimi（月之暗面）",
    defaultEndpoint: "https://api.moonshot.cn/v1/chat/completions",
    defaultModel: "moonshot-v1-128k",
    docsUrl: "https://platform.moonshot.cn/docs",
    maxContextTokens: 128_000,
  },
  openai: {
    label: "OpenAI",
    defaultEndpoint: "https://api.openai.com/v1/chat/completions",
    defaultModel: "gpt-4o-mini",
    docsUrl: "https://platform.openai.com/docs/api-reference",
    maxContextTokens: 128_000,
  },
  "codex-oauth": {
    label: "Codex (OpenAI OAuth)",
    defaultEndpoint: "https://chatgpt.com/backend-api/codex/responses",
    defaultModel: CODEX_OAUTH_DEFAULT_MODEL,
    docsUrl: "https://developers.openai.com/codex/cli",
    maxContextTokens: 200_000,
  },
  custom: {
    label: "自定义 OpenAI 兼容",
    defaultEndpoint: "",
    defaultModel: "",
    docsUrl: null,
    maxContextTokens: 32_000,
  },
};

export function normalizeLlmProviderKind(value: string | null | undefined): LlmProviderKind {
  return value === "volcengine" || value === "deepseek" || value === "kimi" || value === "openai" || value === "codex-oauth" || value === "custom"
    ? value
    : "volcengine";
}

export function getProviderPreset(kind: LlmProviderKind) {
  return PROVIDER_PRESETS[kind] ?? null;
}

export function normalizeLlmProviderModel(kind: LlmProviderKind, value: string | null | undefined, fallback = PROVIDER_PRESETS[kind].defaultModel) {
  const model = value?.trim() ?? "";
  if (kind === "codex-oauth" && model === CODEX_OAUTH_LEGACY_API_MODEL) {
    return CODEX_OAUTH_DEFAULT_MODEL;
  }
  return model || fallback;
}

export function getProviderMaxContextTokens(kind: LlmProviderKind, model?: string) {
  const preset = getProviderPreset(kind);
  const modelName = model?.toLowerCase() ?? "";
  if (kind === "kimi") {
    if (modelName.includes("256k")) {
      return 256_000;
    }
    if (modelName.includes("128k")) {
      return 128_000;
    }
    if (modelName.includes("32k")) {
      return 32_000;
    }
    if (modelName.includes("8k")) {
      return 8_000;
    }
  }

  return preset?.maxContextTokens ?? 32_000;
}
