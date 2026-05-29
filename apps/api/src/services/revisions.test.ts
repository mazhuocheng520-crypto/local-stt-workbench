import { describe, expect, it, vi } from "vitest";
import { classifyLlmError, LlmHttpError } from "./llm-provider.js";
import { estimateCost, estimateTokenCount, getBatchLimits, isRetryableRevisionError, runRevisionBatchWithRetry } from "./revisions.js";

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

  it("AI 整理批次遇到超时和 5xx 时按 5 秒、15 秒重试", async () => {
    const logger = { warn: vi.fn() };
    const sleeps: number[] = [];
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
    });

    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(sleeps).toEqual([5_000, 15_000]);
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

  it("LLM 错误分类输出友好文案和重试标记", () => {
    expect(classifyLlmError(new LlmHttpError(401, "401 Unauthorized"))).toMatchObject({
      kind: "auth",
      friendlyMessage: "AI 密钥不正确，请到设置页检查",
      retryable: false,
    });
    expect(classifyLlmError(new LlmHttpError(429, "429 rate limited"))).toMatchObject({
      kind: "rate_limit",
      retryable: true,
    });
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
