import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { llmProfiles } from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import {
  decryptCredentialValue,
  encryptCredentialValue,
  isEncryptedCredentialValue,
} from "./credential-crypto.js";
import type { OpenAICompatibleCredentials } from "./llm-providers/openai-compatible.js";
import { PROVIDER_PRESETS, normalizeLlmProviderKind, normalizeLlmProviderModel, type LlmProviderKind } from "./llm-providers/presets.js";
import { resolveLlmProvider } from "./llm-providers/registry.js";
import {
  buildLlmCredentialsForActive,
  readEffectiveSettings,
  validateLlmCredentialsForActive,
  type ActiveLlmCredentials,
  type VolcengineLlmCredentials,
} from "./settings.js";

export type LlmProfileCredentials = {
  apiKey: string;
  endpoint: string;
  model: string;
  thinkingEnabled?: boolean;
};

export type LlmProfileInput = {
  name: string;
  providerKind: LlmProviderKind;
  apiKey?: string | null;
  endpoint?: string | null;
  model?: string | null;
  thinkingEnabled?: boolean | null;
  notes?: string | null;
  isDefault?: boolean;
};

export type ResolvedLlmCredentials = ActiveLlmCredentials & {
  profileId: string | null;
  profileLabel: string;
};

type LlmProfileRow = typeof llmProfiles.$inferSelect;

export function ensureMigratedDefaultLlmProfile() {
  if (db.select().from(llmProfiles).limit(1).get()) {
    return;
  }

  const legacy = buildLlmCredentialsForActive(readEffectiveSettings());
  if (validateLlmCredentialsForActive(legacy).length > 0) {
    return;
  }

  const timestamp = nowIso();
  db.insert(llmProfiles)
    .values({
      id: randomUUID(),
      name: "默认（迁移）",
      providerKind: legacy.kind,
      credsJson: encodeCredentials(credentialsFromActive(legacy)),
      isDefault: true,
      notes: "从旧设置自动迁移，旧字段仍保留作为备用。",
      lastTestedAt: null,
      lastTestOk: null,
      lastTestMessage: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();
}

export function listLlmProfiles() {
  ensureMigratedDefaultLlmProfile();
  return db.select().from(llmProfiles).orderBy(desc(llmProfiles.isDefault), desc(llmProfiles.updatedAt)).all().map(toPublicProfile);
}

export function getLlmProfile(id: string) {
  ensureMigratedDefaultLlmProfile();
  return toPublicProfile(requireProfile(id));
}

export function createLlmProfile(input: LlmProfileInput) {
  ensureMigratedDefaultLlmProfile();
  const timestamp = nowIso();
  const existingDefault = Boolean(db.select().from(llmProfiles).where(eq(llmProfiles.isDefault, true)).get());
  const shouldBeDefault = input.isDefault || !existingDefault;
  const profile = {
    id: randomUUID(),
    name: normalizeName(input.name),
    providerKind: normalizeLlmProviderKind(input.providerKind),
    credsJson: encodeCredentials(normalizeCredentials(input)),
    isDefault: shouldBeDefault,
    notes: normalizeNotes(input.notes),
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMessage: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  db.transaction((tx) => {
    if (shouldBeDefault) {
      tx.update(llmProfiles).set({ isDefault: false, updatedAt: timestamp }).run();
    }
    tx.insert(llmProfiles).values(profile).run();
  });

  return getLlmProfile(profile.id);
}

export function updateLlmProfile(id: string, input: Partial<LlmProfileInput>) {
  ensureMigratedDefaultLlmProfile();
  const existing = requireProfile(id);
  const timestamp = nowIso();
  const providerKind = input.providerKind ? normalizeLlmProviderKind(input.providerKind) : normalizeLlmProviderKind(existing.providerKind);
  const currentCredentials = decodeCredentials(existing.credsJson, providerKind);
  const nextCredentials = normalizeCredentials(
    {
      providerKind,
      apiKey: input.apiKey,
      endpoint: input.endpoint,
      model: input.model,
      thinkingEnabled: input.thinkingEnabled,
    },
    currentCredentials
  );

  db.transaction((tx) => {
    if (input.isDefault) {
      tx.update(llmProfiles).set({ isDefault: false, updatedAt: timestamp }).run();
    }
    tx.update(llmProfiles)
      .set({
        name: input.name === undefined ? existing.name : normalizeName(input.name),
        providerKind,
        credsJson: encodeCredentials(nextCredentials),
        isDefault: input.isDefault ? true : existing.isDefault,
        notes: input.notes === undefined ? existing.notes : normalizeNotes(input.notes),
        updatedAt: timestamp,
      })
      .where(eq(llmProfiles.id, existing.id))
      .run();
  });

  return getLlmProfile(existing.id);
}

export function deleteLlmProfile(id: string) {
  ensureMigratedDefaultLlmProfile();
  const existing = requireProfile(id);
  if (existing.isDefault) {
    throw badRequest("默认 AI 服务不能直接删除，请先把别的服务设为默认。");
  }
  db.delete(llmProfiles).where(eq(llmProfiles.id, existing.id)).run();
}

export function setDefaultLlmProfile(id: string) {
  ensureMigratedDefaultLlmProfile();
  const existing = requireProfile(id);
  const timestamp = nowIso();
  db.transaction((tx) => {
    tx.update(llmProfiles).set({ isDefault: false, updatedAt: timestamp }).run();
    tx.update(llmProfiles)
      .set({ isDefault: true, updatedAt: timestamp })
      .where(eq(llmProfiles.id, existing.id))
      .run();
  });
  return getLlmProfile(existing.id);
}

export async function testLlmProfile(id: string) {
  ensureMigratedDefaultLlmProfile();
  const resolved = buildLlmCredentialsForProfile(id);
  if (!resolved.profileId) {
    throw notFound("AI 服务不存在");
  }
  const result = await resolveLlmProvider(resolved.kind).testConnection(resolved.creds);
  db.update(llmProfiles)
    .set({
      lastTestedAt: nowIso(),
      lastTestOk: result.ok,
      lastTestMessage: result.message,
      updatedAt: nowIso(),
    })
    .where(eq(llmProfiles.id, resolved.profileId))
    .run();
  return { ...result, profile: getLlmProfile(resolved.profileId) };
}

export async function testLlmProfileDraft(input: LlmProfileInput) {
  const kind = normalizeLlmProviderKind(input.providerKind);
  const credentials = normalizeCredentials(input);
  const active =
    kind === "volcengine"
      ? {
          kind,
          creds: {
            active: kind,
            apiKey: credentials.apiKey,
            endpoint: credentials.endpoint,
            model: credentials.model,
            thinkingEnabled: Boolean(credentials.thinkingEnabled),
          },
          profileId: null,
          profileLabel: input.name?.trim() || "未保存 AI 服务",
        }
      : {
          kind,
          creds: {
            apiKey: kind === "codex-oauth" ? "" : credentials.apiKey,
            endpoint: credentials.endpoint,
            model: credentials.model,
          },
          profileId: null,
          profileLabel: input.name?.trim() || "未保存 AI 服务",
        };
  const missing = validateLlmCredentialsForActive(active);
  if (missing.length > 0) {
    return { ok: false, message: `请先补全：${missing.join(", ")}` };
  }
  return resolveLlmProvider(active.kind).testConnection(active.creds);
}

export function buildLlmCredentialsForProfile(profileId?: string | null): ResolvedLlmCredentials {
  ensureMigratedDefaultLlmProfile();
  const profile = profileId ? findProfile(profileId) ?? findDefaultProfile() : findDefaultProfile();

  if (profile) {
    const kind = normalizeLlmProviderKind(profile.providerKind);
    const credentials = decodeCredentials(profile.credsJson, kind);
    if (kind === "volcengine") {
      return {
        kind,
        creds: {
          active: kind,
          apiKey: credentials.apiKey,
          endpoint: credentials.endpoint,
          model: credentials.model,
          thinkingEnabled: Boolean(credentials.thinkingEnabled),
        },
        profileId: profile.id,
        profileLabel: profile.name,
      };
    }

    return {
      kind,
      creds: {
        apiKey: kind === "codex-oauth" ? "" : credentials.apiKey,
        endpoint: credentials.endpoint,
        model: credentials.model,
      },
      profileId: profile.id,
      profileLabel: profile.name,
    };
  }

  const legacy = buildLlmCredentialsForActive(readEffectiveSettings());
  return { ...legacy, profileId: null, profileLabel: "旧设置" };
}

export function toPublicProfile(row: LlmProfileRow) {
  const providerKind = normalizeLlmProviderKind(row.providerKind);
  const credentials = decodeCredentials(row.credsJson, providerKind);
  return {
    id: row.id,
    name: row.name,
    providerKind,
    endpoint: credentials.endpoint,
    model: credentials.model,
    thinkingEnabled: Boolean(credentials.thinkingEnabled),
    hasApiKey: Boolean(credentials.apiKey),
    apiKeyPreview: maskSecret(credentials.apiKey),
    isDefault: Boolean(row.isDefault),
    notes: row.notes ?? null,
    lastTestedAt: row.lastTestedAt ?? null,
    lastTestOk: row.lastTestOk ?? null,
    lastTestMessage: row.lastTestMessage ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function findDefaultProfile() {
  return db.select().from(llmProfiles).where(eq(llmProfiles.isDefault, true)).get() ?? null;
}

function findProfile(id: string) {
  return db.select().from(llmProfiles).where(eq(llmProfiles.id, id)).get() ?? null;
}

function requireProfile(id: string) {
  const profile = findProfile(id);
  if (!profile) {
    throw notFound("AI 服务不存在");
  }
  return profile;
}

function normalizeName(value: string) {
  const name = value.trim();
  if (!name) {
    throw badRequest("请给这套 AI 服务起一个名字。");
  }
  return name.slice(0, 80);
}

function normalizeNotes(value: string | null | undefined) {
  const notes = value?.trim();
  return notes ? notes.slice(0, 500) : null;
}

function normalizeCredentials(input: Pick<LlmProfileInput, "providerKind" | "apiKey" | "endpoint" | "model" | "thinkingEnabled">, existing?: LlmProfileCredentials) {
  const kind = normalizeLlmProviderKind(input.providerKind);
  const preset = PROVIDER_PRESETS[kind];
  const apiKey = kind === "codex-oauth" ? "" : normalizeSecret(input.apiKey, existing?.apiKey ?? "");
  const endpoint = normalizeField(input.endpoint, existing?.endpoint ?? preset.defaultEndpoint);
  const model = normalizeLlmProviderModel(kind, normalizeField(input.model, existing?.model ?? preset.defaultModel), preset.defaultModel);
  return {
    apiKey,
    endpoint,
    model,
    ...(kind === "volcengine" ? { thinkingEnabled: Boolean(input.thinkingEnabled ?? existing?.thinkingEnabled ?? false) } : {}),
  };
}

function normalizeField(value: string | null | undefined, fallback: string) {
  if (value === undefined || value === null) {
    return fallback;
  }
  return value.trim();
}

function normalizeSecret(value: string | null | undefined, fallback: string) {
  if (value === undefined || value === null || isMaskedSecret(value)) {
    return fallback;
  }
  return value.trim();
}

function isMaskedSecret(value: string) {
  return value.includes("***") || value.includes("••");
}

function encodeCredentials(credentials: LlmProfileCredentials) {
  return encryptCredentialValue(JSON.stringify(credentials));
}

function decodeCredentials(value: string, providerKind: LlmProviderKind): LlmProfileCredentials {
  const preset = PROVIDER_PRESETS[providerKind];
  const raw = isEncryptedCredentialValue(value) ? decryptCredentialValue(value) : value;
  try {
    const parsed = JSON.parse(raw) as Partial<LlmProfileCredentials>;
    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : preset.defaultEndpoint,
      model: normalizeLlmProviderModel(providerKind, typeof parsed.model === "string" ? parsed.model : preset.defaultModel, preset.defaultModel),
      thinkingEnabled: Boolean(parsed.thinkingEnabled),
    };
  } catch {
    return {
      apiKey: "",
      endpoint: preset.defaultEndpoint,
      model: preset.defaultModel,
      thinkingEnabled: false,
    };
  }
}

function credentialsFromActive(active: ActiveLlmCredentials): LlmProfileCredentials {
  if (active.kind === "volcengine") {
    const creds = active.creds as VolcengineLlmCredentials;
    return {
      apiKey: creds.apiKey,
      endpoint: creds.endpoint,
      model: creds.model,
      thinkingEnabled: creds.thinkingEnabled,
    };
  }

  const creds = active.creds as OpenAICompatibleCredentials;
  return {
    apiKey: creds.apiKey,
    endpoint: creds.endpoint,
    model: creds.model,
  };
}

function maskSecret(value: string) {
  if (!value) {
    return "";
  }
  if (value.length <= 8) {
    return `${value.slice(0, 1)}***${value.slice(-1)}`;
  }
  return `${value.slice(0, 4)}***${value.slice(-4)}`;
}
