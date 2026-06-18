import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { nowIso } from "../utils/time.js";
import {
  decryptCredentialValue,
  encryptedSettingKeys,
  encryptCredentialValue,
} from "./credential-crypto.js";
import type { OpenAICompatibleCredentials } from "./llm-providers/openai-compatible.js";
import { PROVIDER_PRESETS, normalizeLlmProviderKind, normalizeLlmProviderModel, type LlmProviderKind } from "./llm-providers/presets.js";

export type SettingsMap = Record<string, string>;
export type VolcengineCredentials = ReturnType<typeof buildTranscriptCredentials>;
export type VolcengineLlmCredentials = ReturnType<typeof buildVolcengineLlmCredentials>;
export type ActiveLlmCredentials =
  | { kind: "volcengine"; creds: VolcengineLlmCredentials }
  | { kind: Exclude<LlmProviderKind, "volcengine">; creds: OpenAICompatibleCredentials };

type SettingDefinition = {
  key: string;
  env: string;
  defaultValue?: string;
  sensitive?: boolean;
};

export const settingDefinitions: SettingDefinition[] = [
  { key: "provider.active", env: "PROVIDER_ACTIVE", defaultValue: "volcengine" },
  { key: "volcengine.asr.appId", env: "VOLCENGINE_ASR_APP_ID", sensitive: true },
  { key: "volcengine.asr.appKey", env: "VOLCENGINE_ASR_APP_KEY", sensitive: true },
  { key: "volcengine.asr.accessKey", env: "VOLCENGINE_ASR_ACCESS_KEY", sensitive: true },
  { key: "volcengine.asr.resourceId", env: "VOLCENGINE_ASR_RESOURCE_ID", defaultValue: "volc.seedasr.auc" },
  { key: "volcengine.asr.engineType", env: "VOLCENGINE_ASR_ENGINE_TYPE", defaultValue: "bigmodel" },
  { key: "volcengine.asr.flashApiKey", env: "VOLCENGINE_ASR_FLASH_API_KEY", sensitive: true },
  { key: "volcengine.tos.accessKey", env: "VOLCENGINE_TOS_ACCESS_KEY", sensitive: true },
  { key: "volcengine.tos.secretKey", env: "VOLCENGINE_TOS_SECRET_KEY", sensitive: true },
  { key: "volcengine.tos.region", env: "VOLCENGINE_TOS_REGION", defaultValue: "cn-beijing" },
  { key: "volcengine.tos.bucket", env: "VOLCENGINE_TOS_BUCKET" },
  { key: "volcengine.tos.endpoint", env: "VOLCENGINE_TOS_ENDPOINT" },
  { key: "llm.active", env: "LLM_ACTIVE", defaultValue: "volcengine" },
  { key: "volcengine.llm.apiKey", env: "VOLCENGINE_LLM_API_KEY", sensitive: true },
  { key: "volcengine.llm.model", env: "VOLCENGINE_LLM_MODEL", defaultValue: "doubao-seed-1-6-251015" },
  {
    key: "volcengine.llm.endpoint",
    env: "VOLCENGINE_LLM_ENDPOINT",
    defaultValue: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
  },
  { key: "volcengine.llm.thinkingEnabled", env: "VOLCENGINE_LLM_THINKING_ENABLED", defaultValue: "false" },
  { key: "personalMemory.enabled", env: "PERSONAL_MEMORY_ENABLED", defaultValue: "true" },
  { key: "workflow.autoSummaryEnabled", env: "WORKFLOW_AUTO_SUMMARY_ENABLED", defaultValue: "false" },
  { key: "deepseek.apiKey", env: "DEEPSEEK_API_KEY", sensitive: true },
  { key: "deepseek.endpoint", env: "DEEPSEEK_ENDPOINT", defaultValue: PROVIDER_PRESETS.deepseek.defaultEndpoint },
  { key: "deepseek.model", env: "DEEPSEEK_MODEL", defaultValue: PROVIDER_PRESETS.deepseek.defaultModel },
  { key: "kimi.apiKey", env: "KIMI_API_KEY", sensitive: true },
  { key: "kimi.endpoint", env: "KIMI_ENDPOINT", defaultValue: PROVIDER_PRESETS.kimi.defaultEndpoint },
  { key: "kimi.model", env: "KIMI_MODEL", defaultValue: PROVIDER_PRESETS.kimi.defaultModel },
  { key: "openai.apiKey", env: "OPENAI_API_KEY", sensitive: true },
  { key: "openai.endpoint", env: "OPENAI_ENDPOINT", defaultValue: PROVIDER_PRESETS.openai.defaultEndpoint },
  { key: "openai.model", env: "OPENAI_MODEL", defaultValue: PROVIDER_PRESETS.openai.defaultModel },
  { key: "codex-oauth.endpoint", env: "CODEX_OAUTH_ENDPOINT", defaultValue: PROVIDER_PRESETS["codex-oauth"].defaultEndpoint },
  { key: "codex-oauth.model", env: "CODEX_OAUTH_MODEL", defaultValue: PROVIDER_PRESETS["codex-oauth"].defaultModel },
  { key: "custom.apiKey", env: "CUSTOM_LLM_API_KEY", sensitive: true },
  { key: "custom.endpoint", env: "CUSTOM_LLM_ENDPOINT", defaultValue: PROVIDER_PRESETS.custom.defaultEndpoint },
  { key: "custom.model", env: "CUSTOM_LLM_MODEL", defaultValue: PROVIDER_PRESETS.custom.defaultModel },
  { key: "urlImport.cookiesSource", env: "URL_IMPORT_COOKIES_SOURCE", defaultValue: "none" },
  { key: "urlImport.cookiesFile", env: "URL_IMPORT_COOKIES_FILE", sensitive: true },
  { key: "urlImport.allowProxyFakeIp", env: "URL_IMPORT_ALLOW_PROXY_FAKE_IP", defaultValue: "false" },
];

const definitionByKey = new Map(settingDefinitions.map((definition) => [definition.key, definition]));
const sensitiveKeys = encryptedSettingKeys;
const maskedMarker = "••••••";

export function readEffectiveSettings(): SettingsMap {
  const rows = db.select().from(appSettings).all();
  const dbValues = new Map(
    rows.map((row) => [row.key, sensitiveKeys.has(row.key) ? readStoredSensitiveValue(row.value) : row.value])
  );
  const settings: SettingsMap = {};

  for (const definition of settingDefinitions) {
    settings[definition.key] =
      dbValues.get(definition.key) ?? process.env[definition.env] ?? definition.defaultValue ?? "";
  }

  return settings;
}

export function readPublicSettings(): SettingsMap {
  const settings = readEffectiveSettings();
  return Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [key, sensitiveKeys.has(key) ? maskSecret(value) : value])
  );
}

export function saveSettings(input: SettingsMap) {
  const timestamp = nowIso();

  for (const [key, value] of Object.entries(input)) {
    if (!definitionByKey.has(key)) {
      continue;
    }

    if (sensitiveKeys.has(key) && isMaskedValue(value)) {
      continue;
    }

    if (value === "") {
      db.delete(appSettings).where(eq(appSettings.key, key)).run();
      continue;
    }

    const storedValue = sensitiveKeys.has(key) ? encryptCredentialValue(value) : value;

    db.insert(appSettings)
      .values({ key, value: storedValue, updatedAt: timestamp })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          value: storedValue,
          updatedAt: timestamp,
        },
      })
      .run();
  }
}

export function buildTranscriptCredentials(settings = readEffectiveSettings()) {
  return {
    appId: settings["volcengine.asr.appId"] ?? "",
    appKey: settings["volcengine.asr.appKey"] ?? "",
    accessKey: settings["volcengine.asr.accessKey"] ?? "",
    resourceId: settings["volcengine.asr.resourceId"] || "volc.seedasr.auc",
    engineType: settings["volcengine.asr.engineType"] || "bigmodel",
    flashApiKey: settings["volcengine.asr.flashApiKey"] ?? "",
    tosAccessKey: settings["volcengine.tos.accessKey"] ?? "",
    tosSecretKey: settings["volcengine.tos.secretKey"] ?? "",
    tosRegion: settings["volcengine.tos.region"] || "cn-beijing",
    tosBucket: settings["volcengine.tos.bucket"] ?? "",
    tosEndpoint: settings["volcengine.tos.endpoint"] ?? "",
  };
}

export function buildLlmCredentials(settings = readEffectiveSettings()) {
  return buildVolcengineLlmCredentials(settings);
}

export function buildVolcengineLlmCredentials(settings = readEffectiveSettings()) {
  return {
    active: settings["llm.active"] || "volcengine",
    apiKey: settings["volcengine.llm.apiKey"] ?? "",
    model: settings["volcengine.llm.model"] || "doubao-seed-1-6-251015",
    endpoint: settings["volcengine.llm.endpoint"] || "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
    thinkingEnabled: settings["volcengine.llm.thinkingEnabled"] === "true",
  };
}

export function buildLlmCredentialsForActive(settings = readEffectiveSettings()): ActiveLlmCredentials {
  const kind = normalizeLlmProviderKind(settings["llm.active"]);
  if (kind === "volcengine") {
    return { kind, creds: buildVolcengineLlmCredentials(settings) };
  }

  const preset = PROVIDER_PRESETS[kind];
  return {
    kind,
    creds: {
      apiKey: settings[`${kind}.apiKey`] ?? "",
      endpoint: settings[`${kind}.endpoint`] || preset.defaultEndpoint,
      model: normalizeLlmProviderModel(kind, settings[`${kind}.model`], preset.defaultModel),
    },
  };
}

export function validateLlmCredentials(creds: VolcengineLlmCredentials) {
  const missing = [
    ["volcengine.llm.apiKey", creds.apiKey],
    ["volcengine.llm.model", creds.model],
    ["volcengine.llm.endpoint", creds.endpoint],
  ].filter(([, value]) => !value);

  return missing.map(([key]) => key);
}

export function validateLlmCredentialsForActive(input: ActiveLlmCredentials) {
  if (input.kind === "volcengine") {
    return validateLlmCredentials(input.creds);
  }

  if (input.kind === "codex-oauth") {
    const missing = [
      [`${input.kind}.endpoint`, input.creds.endpoint],
      [`${input.kind}.model`, input.creds.model],
    ].filter(([, value]) => !value);

    return missing.map(([key]) => key);
  }

  const missing = [
    [`${input.kind}.apiKey`, input.creds.apiKey],
    [`${input.kind}.endpoint`, input.creds.endpoint],
    [`${input.kind}.model`, input.creds.model],
  ].filter(([, value]) => !value);

  return missing.map(([key]) => key);
}

export function validateStandardCredentials(creds: VolcengineCredentials) {
  const asrAuthMissing = creds.flashApiKey
    ? []
    : [
        ["volcengine.asr.appKey", creds.appKey],
        ["volcengine.asr.accessKey", creds.accessKey],
      ];
  const missing = [
    ...asrAuthMissing,
    ["volcengine.asr.resourceId", creds.resourceId],
    ["volcengine.tos.accessKey", creds.tosAccessKey],
    ["volcengine.tos.secretKey", creds.tosSecretKey],
    ["volcengine.tos.bucket", creds.tosBucket],
  ].filter(([, value]) => !value);

  if (missing.length > 0) {
    return missing.map(([key]) => key);
  }

  return [];
}

export function validateFlashCredentials(creds: VolcengineCredentials) {
  if (creds.flashApiKey || (creds.appKey && creds.accessKey)) {
    return [];
  }

  return ["volcengine.asr.flashApiKey 或 volcengine.asr.appKey + volcengine.asr.accessKey"];
}

function maskSecret(value: string) {
  if (!value) {
    return "";
  }

  if (value.length <= 8) {
    return `${value.slice(0, 1)}${maskedMarker}${value.slice(-1)}`;
  }

  return `${value.slice(0, 4)}${maskedMarker}${value.slice(-4)}`;
}

function isMaskedValue(value: string) {
  return value.includes(maskedMarker);
}

function readStoredSensitiveValue(value: string) {
  try {
    return decryptCredentialValue(value);
  } catch {
    return "";
  }
}
