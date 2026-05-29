import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let tempDataDir: string;
let service: typeof import("./llm-profiles.js");
let dbModule: typeof import("../db/client.js");

describe("llm profile service", () => {
  beforeAll(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "local-stt-llm-profiles-"));
    process.env.DATA_DIR = tempDataDir;
    dbModule = await import("../db/client.js");
    dbModule.applyMigrations();
    service = await import("./llm-profiles.js");
  });

  afterAll(async () => {
    dbModule.closeDatabase();
    delete process.env.DATA_DIR;
    await rm(tempDataDir, { recursive: true, force: true });
  });

  it("creates, updates, switches default, rejects deleting default and resolves credentials", () => {
    const kimi = service.createLlmProfile({
      name: "Kimi 长稿",
      providerKind: "kimi",
      apiKey: "kimi-secret",
      model: "moonshot-v1-128k",
    });
    expect(kimi).toMatchObject({ name: "Kimi 长稿", providerKind: "kimi", isDefault: true, hasApiKey: true });
    expect(kimi.apiKeyPreview).not.toContain("kimi-secret");

    const openai = service.createLlmProfile({
      name: "OpenAI 备用",
      providerKind: "openai",
      apiKey: "openai-secret",
      isDefault: true,
    });
    expect(openai.isDefault).toBe(true);
    expect(service.listLlmProfiles().filter((item) => item.isDefault)).toHaveLength(1);

    const codex = service.createLlmProfile({
      name: "Codex OAuth",
      providerKind: "codex-oauth",
      isDefault: true,
    });
    expect(codex).toMatchObject({
      name: "Codex OAuth",
      providerKind: "codex-oauth",
      isDefault: true,
      hasApiKey: false,
      apiKeyPreview: "",
      endpoint: "https://chatgpt.com/backend-api/codex/responses",
      model: "gpt-5-codex",
    });
    expect(service.listLlmProfiles().filter((item) => item.isDefault)).toHaveLength(1);

    const updated = service.updateLlmProfile(kimi.id, { name: "Kimi 长稿 128K", notes: "长音频优先" });
    expect(updated).toMatchObject({ name: "Kimi 长稿 128K", notes: "长音频优先" });

    const resolved = service.buildLlmCredentialsForProfile(kimi.id);
    expect(resolved).toMatchObject({
      kind: "kimi",
      profileId: kimi.id,
      profileLabel: "Kimi 长稿 128K",
      creds: {
        apiKey: "kimi-secret",
        endpoint: "https://api.moonshot.cn/v1/chat/completions",
        model: "moonshot-v1-128k",
      },
    });

    const resolvedCodex = service.buildLlmCredentialsForProfile(codex.id);
    expect(resolvedCodex).toMatchObject({
      kind: "codex-oauth",
      profileId: codex.id,
      profileLabel: "Codex OAuth",
      creds: {
        apiKey: "",
        endpoint: "https://chatgpt.com/backend-api/codex/responses",
        model: "gpt-5-codex",
      },
    });

    expect(() => service.deleteLlmProfile(codex.id)).toThrow("默认 AI 服务不能直接删除");
    service.setDefaultLlmProfile(kimi.id);
    expect(service.listLlmProfiles().filter((item) => item.isDefault)).toEqual([
      expect.objectContaining({ id: kimi.id }),
    ]);
    service.deleteLlmProfile(openai.id);
    expect(service.listLlmProfiles().map((item) => item.id)).not.toContain(openai.id);
    service.deleteLlmProfile(codex.id);
    expect(service.listLlmProfiles().map((item) => item.id)).not.toContain(codex.id);
  });
});
