import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import {
  buildLlmCredentials,
  buildLlmCredentialsForActive,
  buildTranscriptCredentials,
  settingDefinitions,
  validateFlashCredentials,
  validateLlmCredentials,
  validateLlmCredentialsForActive,
  validateStandardCredentials,
} from "./settings.js";

describe("settings credential helpers", () => {
  it("默认关闭转写完成后的自动 AI 总结", () => {
    expect(settingDefinitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "workflow.autoSummaryEnabled",
          defaultValue: "false",
        }),
      ])
    );
  });

  it("从设置表映射转写凭证并填充默认项", () => {
    const creds = buildTranscriptCredentials({
      "volcengine.asr.appKey": "app-key",
      "volcengine.asr.accessKey": "access-key",
      "volcengine.tos.accessKey": "tos-ak",
      "volcengine.tos.secretKey": "tos-sk",
      "volcengine.tos.bucket": "bucket",
    });

    expect(creds).toMatchObject({
      appKey: "app-key",
      accessKey: "access-key",
      resourceId: "volc.seedasr.auc",
      engineType: "bigmodel",
      tosAccessKey: "tos-ak",
      tosSecretKey: "tos-sk",
      tosRegion: "cn-beijing",
      tosBucket: "bucket",
    });
  });

  it("校验标准版和极速版缺失凭证", () => {
    const missingStandard = validateStandardCredentials(buildTranscriptCredentials({}));
    expect(missingStandard).toEqual(
      expect.arrayContaining([
        "volcengine.asr.appKey",
        "volcengine.asr.accessKey",
        "volcengine.tos.accessKey",
        "volcengine.tos.secretKey",
        "volcengine.tos.bucket",
      ])
    );

    const flashCreds = buildTranscriptCredentials({ "volcengine.asr.flashApiKey": "flash-key" });
    expect(validateFlashCredentials(flashCreds)).toEqual([]);
  });

  it("从设置表映射 LLM 凭证并校验缺失项", () => {
    const creds = buildLlmCredentials({
      "volcengine.llm.apiKey": "llm-key",
      "volcengine.llm.model": "doubao-test",
      "volcengine.llm.endpoint": "https://example.test",
      "volcengine.llm.thinkingEnabled": "true",
    });

    expect(creds).toMatchObject({
      active: "volcengine",
      apiKey: "llm-key",
      model: "doubao-test",
      endpoint: "https://example.test",
      thinkingEnabled: true,
    });
    expect(validateLlmCredentials(creds)).toEqual([]);
    expect(validateLlmCredentials(buildLlmCredentials({ "volcengine.llm.apiKey": "" }))).toContain("volcengine.llm.apiKey");
  });

  it("按 active provider 解析 DeepSeek、Kimi、OpenAI、Codex OAuth 和自定义配置", () => {
    expect(
      buildLlmCredentialsForActive({
        "llm.active": "deepseek",
        "deepseek.apiKey": "deepseek-key",
      })
    ).toMatchObject({
      kind: "deepseek",
      creds: {
        apiKey: "deepseek-key",
        endpoint: "https://api.deepseek.com/v1/chat/completions",
        model: "deepseek-chat",
      },
    });

    expect(
      buildLlmCredentialsForActive({
        "llm.active": "kimi",
        "kimi.apiKey": "kimi-key",
        "kimi.model": "moonshot-v1-256k",
      })
    ).toMatchObject({
      kind: "kimi",
      creds: {
        apiKey: "kimi-key",
        endpoint: "https://api.moonshot.cn/v1/chat/completions",
        model: "moonshot-v1-256k",
      },
    });

    expect(
      buildLlmCredentialsForActive({
        "llm.active": "openai",
        "openai.apiKey": "openai-key",
      })
    ).toMatchObject({
      kind: "openai",
      creds: {
        apiKey: "openai-key",
        endpoint: "https://api.openai.com/v1/chat/completions",
        model: "gpt-4o-mini",
      },
    });

    expect(
      buildLlmCredentialsForActive({
        "llm.active": "codex-oauth",
      })
    ).toMatchObject({
      kind: "codex-oauth",
      creds: {
        apiKey: "",
        endpoint: "https://chatgpt.com/backend-api/codex/responses",
        model: "gpt-5.5",
      },
    });

    expect(
      buildLlmCredentialsForActive({
        "llm.active": "codex-oauth",
        "codex-oauth.model": "gpt-5-codex",
      })
    ).toMatchObject({
      kind: "codex-oauth",
      creds: {
        model: "gpt-5.5",
      },
    });

    expect(
      buildLlmCredentialsForActive({
        "llm.active": "custom",
        "custom.apiKey": "custom-key",
        "custom.endpoint": "http://127.0.0.1:11434/v1/chat/completions",
        "custom.model": "local-model",
      })
    ).toMatchObject({
      kind: "custom",
      creds: {
        apiKey: "custom-key",
        endpoint: "http://127.0.0.1:11434/v1/chat/completions",
        model: "local-model",
      },
    });
  });

  it("多 provider 校验只检查当前 active 的字段", () => {
    expect(
      validateLlmCredentialsForActive(
        buildLlmCredentialsForActive({
          "llm.active": "deepseek",
          "deepseek.apiKey": "",
        })
      )
    ).toEqual(["deepseek.apiKey"]);

    expect(
      validateLlmCredentialsForActive(
        buildLlmCredentialsForActive({
          "llm.active": "codex-oauth",
          "codex-oauth.endpoint": "https://chatgpt.com/backend-api/codex/responses",
          "codex-oauth.model": "gpt-5.5",
        })
      )
    ).toEqual([]);

    expect(
      validateLlmCredentialsForActive(
        buildLlmCredentialsForActive({
          "llm.active": "custom",
          "custom.apiKey": "custom-key",
        })
      )
    ).toEqual(["custom.endpoint", "custom.model"]);
  });
});
