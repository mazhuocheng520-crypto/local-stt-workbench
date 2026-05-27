import { describe, expect, it } from "vitest";
import {
  decryptCredentialValue,
  encryptedSettingKeys,
  encryptCredentialValue,
  isEncryptedCredentialValue,
} from "./credential-crypto.js";

describe("credential crypto", () => {
  it("使用 AES-256-GCM 加密并能解回原文", () => {
    const encrypted = encryptCredentialValue("secret-value");

    expect(isEncryptedCredentialValue(encrypted)).toBe(true);
    expect(encrypted).not.toContain("secret-value");
    expect(decryptCredentialValue(encrypted)).toBe("secret-value");
  });

  it("只声明需要加密的凭证字段", () => {
    expect(encryptedSettingKeys).toContain("volcengine.asr.accessKey");
    expect(encryptedSettingKeys).toContain("volcengine.tos.secretKey");
    expect(encryptedSettingKeys).toContain("volcengine.llm.apiKey");
    expect(encryptedSettingKeys).not.toContain("volcengine.tos.bucket");
  });
});
