import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dataRoot = `${(process.env.TEMP ?? process.env.TMP ?? ".").replace(/\\/g, "/")}/credential-crypto-${Date.now()}-${Math.random().toString(16).slice(2)}`;

vi.mock("../config/paths.js", () => ({
  dataDir: dataRoot,
}));

describe("credential crypto", () => {
  beforeEach(async () => {
    await rm(dataRoot, { recursive: true, force: true });
    await mkdir(dataRoot, { recursive: true });
    vi.resetModules();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await rm(dataRoot, { recursive: true, force: true });
  });

  it("使用 AES-256-GCM 加密并能解回原文", async () => {
    const { decryptCredentialValue, encryptCredentialValue, isEncryptedCredentialValue } = await import("./credential-crypto.js");
    const encrypted = encryptCredentialValue("secret-value");

    expect(isEncryptedCredentialValue(encrypted)).toBe(true);
    expect(encrypted).not.toContain("secret-value");
    expect(decryptCredentialValue(encrypted)).toBe("secret-value");
  });

  it("空值、明文和已加密值保持兼容", async () => {
    const { decryptCredentialValue, encryptCredentialValue, isEncryptedCredentialValue } = await import("./credential-crypto.js");
    const encrypted = encryptCredentialValue("secret-value");

    expect(encryptCredentialValue("")).toBe("");
    expect(encryptCredentialValue(encrypted)).toBe(encrypted);
    expect(decryptCredentialValue("plain-value")).toBe("plain-value");
    expect(isEncryptedCredentialValue("plain-value")).toBe(false);
  });

  it("拒绝格式损坏的密文", async () => {
    const { decryptCredentialValue } = await import("./credential-crypto.js");
    expect(() => decryptCredentialValue("enc:v1:missing-parts")).toThrow("格式");
  });

  it("密钥更换后给出指向性的解密错误并保留原始 cause", async () => {
    let crypto = await import("./credential-crypto.js");
    const encrypted = crypto.encryptCredentialValue("secret-value");

    await writeFile(join(dataRoot, "credential-key.bin"), Buffer.alloc(32, 7));
    vi.resetModules();
    crypto = await import("./credential-crypto.js");

    try {
      crypto.decryptCredentialValue(encrypted);
      throw new Error("expected decrypt to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("凭证无法解密，可能密钥已更换，请到设置页重新填写该凭证");
      expect((error as Error).cause).toBeInstanceOf(Error);
    }
  });

  it("遇到长度异常的本地 key 时先备份坏文件再生成可用新 key", async () => {
    await writeFile(join(dataRoot, "credential-key.bin"), Buffer.from("bad-key"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { decryptCredentialValue, encryptCredentialValue } = await import("./credential-crypto.js");

    const encrypted = encryptCredentialValue("secret-value");

    const files = await readdir(dataRoot);
    const backupName = files.find((file) => file.startsWith("credential-key.bin.corrupt-"));
    expect(backupName).toBeDefined();
    expect(await readFile(join(dataRoot, backupName ?? ""), "utf8")).toBe("bad-key");
    expect((await stat(join(dataRoot, "credential-key.bin"))).size).toBe(32);
    expect(decryptCredentialValue(encrypted)).toBe("secret-value");
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("credential-key.bin 长度异常"));
  });

  it("只声明需要加密的凭证字段", async () => {
    const { encryptedSettingKeys } = await import("./credential-crypto.js");
    expect(encryptedSettingKeys).toContain("volcengine.asr.accessKey");
    expect(encryptedSettingKeys).toContain("volcengine.asr.appId");
    expect(encryptedSettingKeys).toContain("volcengine.asr.appKey");
    expect(encryptedSettingKeys).toContain("volcengine.asr.flashApiKey");
    expect(encryptedSettingKeys).toContain("volcengine.tos.accessKey");
    expect(encryptedSettingKeys).toContain("volcengine.tos.secretKey");
    expect(encryptedSettingKeys).toContain("volcengine.llm.apiKey");
    expect(encryptedSettingKeys).not.toContain("volcengine.tos.bucket");
  });
});
