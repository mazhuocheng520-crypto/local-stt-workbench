import { afterEach, describe, expect, it, vi } from "vitest";
import { __volcengineProviderTestInternals } from "./volcengine-provider.js";

describe("volcengine provider retry helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("ASR 请求遇到 503 后等待 5 秒重试，第二次成功", async () => {
    vi.useFakeTimers();
    const logger = { warn: vi.fn() };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "busy" }), { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: "ok" }), {
          status: 200,
          headers: { "X-Api-Status-Code": "20000000" },
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const resultPromise = __volcengineProviderTestInternals.postJsonWithRetry(
      "https://example.test/asr",
      { "Content-Type": "application/json" },
      { ok: true },
      60_000,
      logger
    );
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await resultPromise;

    expect(result.httpStatus).toBe(200);
    expect(result.statusCode).toBe("20000000");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ httpStatus: 503, attempt: 1, maxAttempts: 3, delayMs: 5_000 }),
      "ASR 外部请求返回临时错误，准备重试"
    );
  });

  it("ASR 429 限流使用加倍退避", () => {
    expect(__volcengineProviderTestInternals.getAsrRetryDelayMs(429, 0)).toBe(10_000);
    expect(__volcengineProviderTestInternals.getAsrRetryDelayMs(429, 1)).toBe(30_000);
  });

  it("TOS SDK can generate a presigned URL without network access", () => {
    const client = __volcengineProviderTestInternals.buildTosClient({
      appKey: "",
      accessKey: "",
      resourceId: "volc.seedasr.auc",
      engineType: "bigmodel",
      flashApiKey: "",
      tosAccessKey: "test-access-key",
      tosSecretKey: "test-secret-key",
      tosRegion: "cn-beijing",
      tosBucket: "test-bucket",
      tosEndpoint: "tos-cn-beijing.volces.com",
    });

    const url = client.getPreSignedUrl({
      bucket: "test-bucket",
      key: "asr-temp/test.mp3",
      method: "GET",
      expires: 3600,
    });

    expect(url).toContain("test-bucket.tos-cn-beijing.volces.com");
    expect(url).toContain("asr-temp/test.mp3");
    expect(url).toContain("X-Tos-Algorithm=");
    expect(url).toContain("X-Tos-Signature=");
  });
});
