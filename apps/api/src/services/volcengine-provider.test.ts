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
});
