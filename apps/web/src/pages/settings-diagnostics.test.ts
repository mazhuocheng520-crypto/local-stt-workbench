import { describe, expect, it } from "vitest";
import { buildSettingsDiagnosticFilename, buildSettingsDiagnosticText } from "./settings-diagnostics";

describe("settings diagnostics", () => {
  it("masks secret settings while reporting readiness", () => {
    const text = buildSettingsDiagnosticText({
      appVersion: "1.0.1",
      generatedAt: "2026-06-07T00:00:00.000Z",
      settings: {
        "volcengine.asr.appKey": "app-secret",
        "volcengine.asr.accessKey": "access-secret",
        "volcengine.asr.resourceId": "resource",
        "volcengine.tos.accessKey": "tos-access",
        "volcengine.tos.secretKey": "tos-secret",
        "volcengine.tos.bucket": "bucket",
        "volcengine.llm.model": "doubao-test",
        "urlImport.cookiesSource": "file",
      },
      llmProfiles: [],
      errorReports: { items: [] },
    });

    expect(text).toContain("ASR：完整");
    expect(text).toContain("TOS：完整");
    expect(text).toContain("volcengine.llm.model：doubao-test");
    expect(text).toContain("urlImport.cookiesSource：已设置（已脱敏）");
    expect(text).not.toContain("app-secret");
    expect(text).not.toContain("access-secret");
    expect(text).not.toContain("tos-secret");
  });

  it("includes health, metrics and recent errors", () => {
    const text = buildSettingsDiagnosticText({
      appVersion: "1.0.1",
      generatedAt: "2026-06-07T00:00:00.000Z",
      health: {
        ok: true,
        service: "api",
        message: "ready",
        timestamp: "2026-06-07T00:00:00.000Z",
        version: "1.0.1",
        db: "ok",
        ffmpegAvailable: true,
        ytDlpAvailable: false,
        ytDlpVersion: null,
        asrConfigured: false,
        tosConfigured: true,
      },
      metrics: {
        database: { projects: 2, mediaFiles: 3 },
        disk: { totalBytes: 2048, byDirectory: {} },
        jobs: { total: 4, pending: 0, running: 1, succeeded: 2, failed: 1 },
        recent7Days: [],
        system: {
          nodeVersion: "v20.18.1",
          platform: "win32",
          arch: "x64",
          uptimeSec: 3661,
          memory: {},
          dataDir: "C:/data",
        },
      },
      errorReports: {
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            occurredAt: "2026-06-07T00:01:00.000Z",
            source: "web",
            message: "Failed to fetch",
            stack: "stack line",
            context: null,
            userAction: "window.error",
          },
        ],
      },
      llmProfiles: [],
    });

    expect(text).toContain("API：正常");
    expect(text).toContain("FFmpeg：可用");
    expect(text).toContain("数据目录：C:/data");
    expect(text).toContain("转写任务：总 4 / 进行中 1 / 成功 2 / 失败 1");
    expect(text).toContain("[web] 2026-06-07T00:01:00.000Z Failed to fetch");
  });

  it("redacts secrets from free-text diagnostic fields", () => {
    const text = buildSettingsDiagnosticText({
      appVersion: "1.0.2",
      generatedAt: "2026-06-09T00:00:00.000Z",
      url: "http://127.0.0.1:5173/app/settings?token=url-token-123456&safe=1",
      userAgent: "TestAgent Authorization=Bearer should-not-leak-123456",
      health: {
        ok: false,
        service: "api",
        message: "failed with api_key=health-secret-123456",
        timestamp: "2026-06-09T00:00:00.000Z",
        version: "1.0.2",
        db: "ok",
        ffmpegAvailable: true,
        ytDlpAvailable: true,
        ytDlpVersion: "2026.03.17",
        asrConfigured: false,
        tosConfigured: false,
      },
      settings: {
        "volcengine.llm.endpoint": "https://example.test/v1?api_key=endpoint-secret-123456",
        "llm.active": "openai",
      },
      llmProfiles: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "profile token=profile-secret-123456",
          providerKind: "openai",
          endpoint: "https://api.openai.com/v1/chat/completions",
          model: "gpt-test password=model-secret-123456",
          thinkingEnabled: false,
          hasApiKey: true,
          apiKeyPreview: "sk-...",
          notes: null,
          lastTestedAt: null,
          lastTestOk: null,
          lastTestMessage: null,
          isDefault: true,
          createdAt: "2026-06-09T00:00:00.000Z",
          updatedAt: "2026-06-09T00:00:00.000Z",
        },
      ],
      errorReports: {
        items: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            occurredAt: "2026-06-09T00:01:00.000Z",
            source: "web",
            message: "request failed Authorization: Bearer message-secret-123456",
            stack: "Cookie: session=stack-secret-123456; path=/",
            context: null,
            userAction: "clicked retry with sk-actionsecret123456",
          },
        ],
      },
    });

    expect(text).toContain("[已脱敏]");
    expect(text).not.toContain("url-token-123456");
    expect(text).not.toContain("should-not-leak-123456");
    expect(text).not.toContain("health-secret-123456");
    expect(text).not.toContain("endpoint-secret-123456");
    expect(text).not.toContain("profile-secret-123456");
    expect(text).not.toContain("model-secret-123456");
    expect(text).not.toContain("message-secret-123456");
    expect(text).not.toContain("stack-secret-123456");
    expect(text).not.toContain("sk-actionsecret123456");
  });

  it("builds a stable text filename for support packages", () => {
    expect(buildSettingsDiagnosticFilename("2026-06-09T02:16:24.764Z")).toBe(
      "tingke-diagnostics-2026-06-09T02-16-24.txt"
    );
    expect(buildSettingsDiagnosticFilename("bad/value?with*symbols")).toBe("tingke-diagnostics-badvaluewithsymbols.txt");
  });
});
