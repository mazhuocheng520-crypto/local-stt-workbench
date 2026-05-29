import { eq } from "drizzle-orm";
import { db } from "./client.js";
import { oauthCredentials } from "./schema.js";
import { nowIso } from "../utils/time.js";
import {
  decryptCredentialValue,
  encryptCredentialValue,
  isEncryptedCredentialValue,
} from "../services/credential-crypto.js";
import { refreshAccessToken, type CodexOAuthTokenResult } from "../services/codex-oauth.js";

export type OAuthTokenRecord = {
  provider: string;
  account_id: string;
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_at?: string;
  created_at: string;
  updated_at: string;
};

export function readOAuthCredentials(provider: string): OAuthTokenRecord | null {
  const row = db.select().from(oauthCredentials).where(eq(oauthCredentials.provider, provider)).get();
  if (!row) {
    return null;
  }

  return {
    provider: row.provider,
    account_id: row.accountId,
    access_token: decryptStoredValue(row.accessToken),
    refresh_token: row.refreshToken ? decryptStoredValue(row.refreshToken) : undefined,
    id_token: row.idToken ? decryptStoredValue(row.idToken) : undefined,
    expires_at: row.expiresAt ?? undefined,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function saveOAuthCredentials(provider: string, token: CodexOAuthTokenResult) {
  const existing = readOAuthCredentials(provider);
  const timestamp = nowIso();
  const expiresAt = token.expires_in
    ? new Date(Date.now() + token.expires_in * 1000).toISOString()
    : existing?.expires_at ?? null;
  const accountId = token.account_id && token.account_id !== "未知账号" ? token.account_id : existing?.account_id ?? "未知账号";
  const refreshToken = token.refresh_token ?? existing?.refresh_token ?? null;
  const idToken = token.id_token ?? existing?.id_token ?? null;

  db.insert(oauthCredentials)
    .values({
      provider,
      accountId,
      accessToken: encryptCredentialValue(token.access_token),
      refreshToken: refreshToken ? encryptCredentialValue(refreshToken) : null,
      idToken: idToken ? encryptCredentialValue(idToken) : null,
      expiresAt,
      createdAt: existing?.created_at ?? timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoUpdate({
      target: oauthCredentials.provider,
      set: {
        accountId,
        accessToken: encryptCredentialValue(token.access_token),
        refreshToken: refreshToken ? encryptCredentialValue(refreshToken) : null,
        idToken: idToken ? encryptCredentialValue(idToken) : null,
        expiresAt,
        updatedAt: timestamp,
      },
    })
    .run();
}

export function deleteOAuthCredentials(provider: string) {
  db.delete(oauthCredentials).where(eq(oauthCredentials.provider, provider)).run();
}

export async function ensureFreshToken(provider: string): Promise<string | null> {
  const credentials = readOAuthCredentials(provider);
  if (!credentials) {
    return null;
  }

  if (!isExpiring(credentials.expires_at)) {
    return credentials.access_token;
  }

  if (!credentials.refresh_token) {
    throw new Error("OpenAI 账号授权已过期，请重新连接");
  }

  const refreshed = await refreshAccessToken(credentials.refresh_token);
  saveOAuthCredentials(provider, {
    ...refreshed,
    account_id: refreshed.account_id === "未知账号" ? credentials.account_id : refreshed.account_id,
    refresh_token: refreshed.refresh_token ?? credentials.refresh_token,
    id_token: refreshed.id_token ?? credentials.id_token,
  });

  return readOAuthCredentials(provider)?.access_token ?? refreshed.access_token;
}

function isExpiring(expiresAt?: string) {
  if (!expiresAt) {
    return false;
  }
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return true;
  }
  return expiresMs - Date.now() <= 60_000;
}

function decryptStoredValue(value: string) {
  if (!isEncryptedCredentialValue(value)) {
    return value;
  }
  return decryptCredentialValue(value);
}
