import { describe, expect, it } from "vitest";
import { extractNgramTermStats, shouldKeepFrequentTerm } from "./term-extraction.js";

describe("term-extraction", () => {
  it("过滤停用词、纯数字和过短英文", () => {
    expect(shouldKeepFrequentTerm("我们")).toBe(false);
    expect(shouldKeepFrequentTerm("12345")).toBe(false);
    expect(shouldKeepFrequentTerm("AI")).toBe(false);
    expect(shouldKeepFrequentTerm("ASR")).toBe(true);
  });

  it("按频次提取中文 ngram 术语", () => {
    const stats = extractNgramTermStats("状元398适合春玉米，状元398抗倒伏，京科271也适合玉米。", {
      sizes: [2, 3],
      minCount: 2,
      maxItems: 5,
    });

    expect(stats).toContainEqual({ term: "状元", frequency: 2 });
    expect(stats).toContainEqual({ term: "玉米", frequency: 2 });
  });

  it("可以过滤大部分非中文的候选词", () => {
    const stats = extractNgramTermStats("ASRModel ASRModel 玉米品种 玉米品种", {
      sizes: [3, 4],
      minCount: 2,
      filterMostlyNonChinese: true,
    });

    expect(stats.some((item) => item.term.includes("ASR"))).toBe(false);
    expect(stats.some((item) => item.term === "玉米品")).toBe(true);
  });
});
