import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import {
  buildLlmCredentials,
  buildTranscriptCredentials,
  validateFlashCredentials,
  validateLlmCredentials,
  validateStandardCredentials,
} from "./settings.js";

describe("settings credential helpers", () => {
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
});
