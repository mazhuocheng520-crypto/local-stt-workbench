import { describe, expect, it } from "vitest";
import { estimateCost, estimateTokenCount } from "./revisions.js";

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
});
