import { describe, expect, it, vi } from "vitest";
import { LlmHttpError } from "./llm-provider.js";
import { LlmJsonRecoveryError } from "./llm-json-recovery.js";
import {
  calculateRevisionBackoffMs,
  classifyRevisionError,
  estimateCost,
  estimateRevisionCostRange,
  estimateTokenCount,
  getBatchLimits,
  isRetryableRevisionError,
  runRevisionBatchWithRetry,
} from "./revisions.js";

describe("revisions pricing helpers", () => {
  it("估算中文和英文 token 时保持正数", () => {
    expect(estimateTokenCount("")).toBe(1);
    expect(estimateTokenCount("玉米品种")).toBeGreaterThan(estimateTokenCount("ASR"));
    expect(estimateTokenCount("hello world 123")).toBeGreaterThan(1);
  });

  it("按输入 token 档位估算费用并保留四位小数", () => {
    expect(estimateCost("doubao", 1_000, 1_000)).toBe(0.0088);
    expect(estimateCost("doubao", 40_000, 2_000)).toBe(0.08);
    expect(estimateCost("doubao", 200_000, 10_000)).toBe(0.72);
  });

  it("按 provider/model 使用对应币种和公开单价估算费用", () => {
    expect(estimateCost("deepseek-chat", 1_000_000, 1_000_000, "deepseek")).toBe(0.42);
    expect(estimateCost("moonshot-v1-32k", 1_000_000, 1_000_000, "kimi")).toBe(4);
    expect(estimateCost("gpt-4o-mini", 1_000_000, 1_000_000, "openai")).toBe(0.75);
  });

  it("下单前估价返回保守区间而不是单点低估", () => {
    const range = estimateRevisionCostRange("openai", "gpt-4o-mini", 1_000_000, 1_000_000, "polished");
    expect(range.low).toBe(0.75);
    expect(range.high).toBe(2.625);
    expect(range.currency).toBe("USD");
    expect(range.source).toBe("model");
    expect(range.note).toContain("3.5");
  });

  it("AI 整理批次遇到超时和 5xx 时按分类策略重试", async () => {
    const logger = { warn: vi.fn() };
    const sleeps: number[] = [];
    const retries: string[] = [];
    let calls = 0;

    const result = await runRevisionBatchWithRetry({
      batchIndex: 2,
      logger,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      run: async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error("AI 大模型请求超时");
        }
        if (calls === 2) {
          throw new LlmHttpError(503, "503 请稍后再试");
        }
        return "ok";
      },
      onRetry: (classification) => {
        retries.push(classification.errorCategory);
      },
    });

    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(sleeps).toEqual([0, 5_000]);
    expect(retries).toEqual(["timeout", "network"]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn.mock.calls[0]?.[1]).toBe("第 2 批第 1 次重试");
    expect(logger.warn.mock.calls[1]?.[1]).toBe("第 2 批第 2 次重试");
  });

  it("AI 整理批次遇到 502 后重试，第二次成功", async () => {
    const sleeps: number[] = [];
    let calls = 0;

    const result = await runRevisionBatchWithRetry({
      batchIndex: 1,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      run: async () => {
        calls += 1;
        if (calls === 1) {
          throw new LlmHttpError(502, "502 Bad Gateway");
        }
        return "ok";
      },
    });

    expect(result).toBe("ok");
    expect(calls).toBe(2);
    expect(sleeps).toEqual([5_000]);
  });

  it("AI 整理批次遇到 401 这类不可重试错误时立刻失败", async () => {
    const logger = { warn: vi.fn() };
    const sleeps: number[] = [];
    let calls = 0;

    await expect(
      runRevisionBatchWithRetry({
        batchIndex: 1,
        logger,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        run: async () => {
          calls += 1;
          throw new LlmHttpError(401, "401 Unauthorized");
        },
      })
    ).rejects.toThrow("401 Unauthorized");

    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("只把超时、请稍后、网络和 5xx HTTP 错误视为可重试", () => {
    expect(isRetryableRevisionError(new Error("AI 大模型请求超时"))).toBe(true);
    expect(isRetryableRevisionError(new Error("网络连接失败"))).toBe(true);
    expect(isRetryableRevisionError(new LlmHttpError(502, "502 Bad Gateway"))).toBe(true);
    expect(isRetryableRevisionError(new LlmHttpError(400, "400 Bad Request"))).toBe(false);
  });

  it("Revision 错误分类覆盖主要失败类型", () => {
    expect(classifyRevisionError(new LlmHttpError(429, "429 rate limited"))).toMatchObject({
      errorCategory: "rate_limit",
      errorCode: "revision_rate_limit",
      httpStatus: 429,
      retryable: true,
    });

    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    expect(classifyRevisionError(abortError)).toMatchObject({
      errorCategory: "timeout",
      retryable: true,
    });

    expect(classifyRevisionError(new LlmJsonRecoveryError("{bad"))).toMatchObject({
      errorCategory: "json_parse",
      retryable: true,
    });

    expect(classifyRevisionError(new LlmHttpError(400, "context length exceeded"))).toMatchObject({
      errorCategory: "context_length",
      retryable: false,
    });

    expect(classifyRevisionError(new Error("fetch failed"))).toMatchObject({
      errorCategory: "network",
      retryable: true,
    });

    expect(classifyRevisionError(new Error("model refusal: content policy"))).toMatchObject({
      errorCategory: "model_refusal",
      retryable: false,
    });

    expect(classifyRevisionError(new Error("bad prompt"))).toMatchObject({
      errorCategory: "unknown",
      retryable: false,
    });
  });

  it("指数退避 helper 覆盖 attempt 边界", () => {
    expect(calculateRevisionBackoffMs(0)).toBe(5_000);
    expect(calculateRevisionBackoffMs(1)).toBe(10_000);
    expect(calculateRevisionBackoffMs(2)).toBe(20_000);
    expect(calculateRevisionBackoffMs(3)).toBe(40_000);
  });

  it("按 active provider 的上下文长度计算分批阈值", () => {
    expect(getBatchLimits("volcengine")).toEqual({ threshold: 15_000, budget: 12_000 });
    expect(getBatchLimits("deepseek")).toEqual({ threshold: 40_000, budget: 30_000 });
    expect(getBatchLimits("kimi", "moonshot-v1-128k")).toEqual({ threshold: 38_000, budget: 30_000 });
    expect(getBatchLimits("kimi", "moonshot-v1-256k")).toEqual({ threshold: 38_000, budget: 30_000 });
    expect(getBatchLimits("kimi", "moonshot-v1-128k", "summary")).toEqual({ threshold: 38_000, budget: 30_000 });
    expect(getBatchLimits("kimi", "moonshot-v1-128k").budget).toBeLessThanOrEqual(30_000);
  });
});
