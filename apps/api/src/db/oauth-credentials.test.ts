import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../services/codex-oauth.js", () => ({
  refreshAccessToken: vi.fn(),
}));

let tempDataDir: string;
let dbModule: typeof import("./client.js");
let schema: typeof import("./schema.js");
let service: typeof import("./oauth-credentials.js");
let oauthService: typeof import("../services/codex-oauth.js");

describe("oauth credential storage", () => {
  beforeAll(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "local-stt-oauth-credentials-"));
    process.env.DATA_DIR = tempDataDir;
    dbModule = await import("./client.js");
    schema = await import("./schema.js");
    dbModule.applyMigrations();
    service = await import("./oauth-credentials.js");
    oauthService = await import("../services/codex-oauth.js");
  });

  afterAll(async () => {
    dbModule.closeDatabase();
    delete process.env.DATA_DIR;
    await rm(tempDataDir, { recursive: true, force: true });
  });

  it("加密保存并读取 OAuth token", () => {
    service.saveOAuthCredentials("openai", {
      account_id: "test@example.com",
      access_token: "access-token",
      refresh_token: "refresh-token",
      id_token: "id-token",
      expires_in: 3600,
    });

    const raw = dbModule.db
      .select()
      .from(schema.oauthCredentials)
      .where(eq(schema.oauthCredentials.provider, "openai"))
      .get();
    expect(raw?.accessToken).toMatch(/^enc:v1:/);
    expect(raw?.refreshToken).toMatch(/^enc:v1:/);

    expect(service.readOAuthCredentials("openai")).toMatchObject({
      provider: "openai",
      account_id: "test@example.com",
      access_token: "access-token",
      refresh_token: "refresh-token",
      id_token: "id-token",
    });
  });

  it("过期前自动 refresh 并保留原 refresh_token", async () => {
    service.saveOAuthCredentials("openai", {
      account_id: "test@example.com",
      access_token: "old-access-token",
      refresh_token: "refresh-token",
      expires_in: -1,
    });

    vi.mocked(oauthService.refreshAccessToken).mockResolvedValue({
      account_id: "test@example.com",
      access_token: "new-access-token",
      expires_in: 3600,
    });

    await expect(service.ensureFreshToken("openai")).resolves.toBe("new-access-token");
    expect(oauthService.refreshAccessToken).toHaveBeenCalledWith("refresh-token");
    expect(service.readOAuthCredentials("openai")).toMatchObject({
      access_token: "new-access-token",
      refresh_token: "refresh-token",
    });
  });
});
