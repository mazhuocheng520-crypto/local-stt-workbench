import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "../config/paths.js";

const encryptedPrefix = "enc:v1:";
const localKeyPath = join(dataDir, "credential-key.bin");

export const encryptedSettingKeys = new Set([
  "volcengine.asr.appId",
  "volcengine.asr.appKey",
  "volcengine.asr.accessKey",
  "volcengine.asr.flashApiKey",
  "volcengine.tos.accessKey",
  "volcengine.tos.secretKey",
  "volcengine.llm.apiKey",
  "deepseek.apiKey",
  "kimi.apiKey",
  "openai.apiKey",
  "custom.apiKey",
  "urlImport.cookiesFile",
]);

let cachedKey: Buffer | null = null;

export function isEncryptedCredentialValue(value: string) {
  return value.startsWith(encryptedPrefix);
}

export function encryptCredentialValue(value: string) {
  if (!value || isEncryptedCredentialValue(value)) {
    return value;
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", readEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    encryptedPrefix.slice(0, -1),
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptCredentialValue(value: string) {
  if (!isEncryptedCredentialValue(value)) {
    return value;
  }

  const [, , ivValue, tagValue, encryptedValue] = value.split(":");
  if (!ivValue || !tagValue || !encryptedValue) {
    throw new Error("凭证加密内容格式不正确");
  }

  const decipher = createDecipheriv("aes-256-gcm", readEncryptionKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedValue, "base64url")), decipher.final()]).toString("utf8");
}

function readEncryptionKey() {
  if (cachedKey) {
    return cachedKey;
  }

  const configuredSecret = process.env.LOCAL_STT_CREDENTIAL_SECRET?.trim();
  if (configuredSecret) {
    cachedKey = createHash("sha256").update(configuredSecret).digest();
    return cachedKey;
  }

  mkdirSync(dataDir, { recursive: true });
  if (existsSync(localKeyPath)) {
    cachedKey = readFileSync(localKeyPath);
    if (cachedKey.length === 32) {
      return cachedKey;
    }
  }

  cachedKey = randomBytes(32);
  writeFileSync(localKeyPath, cachedKey, { flag: "w" });
  return cachedKey;
}
