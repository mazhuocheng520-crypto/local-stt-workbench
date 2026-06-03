import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import { buildMemoryContent, isPersonalMemoryAiEnabled, parseMemoryContent } from "./personal-memory.js";

describe("personal memory section migration", () => {
  it("把旧 7 段个人记忆合并成新 3 段", () => {
    const parsed = parseMemoryContent(
      [
        "## 我是谁",
        "久龙农资",
        "",
        "## 业务领域",
        "玉米品种",
        "",
        "## 常用产品、品种、品牌",
        "状元398",
        "",
        "## 常见客户和地区",
        "巴彦县种植户",
        "",
        "## 表达习惯",
        "保留口语",
        "",
        "## 不要乱改的词",
        "京科271",
        "",
        "## 自由补充",
        "数字不要丢",
      ].join("\n")
    );

    expect(parsed).toEqual({
      identity: "久龙农资\n\n玉米品种",
      terminology: "状元398\n\n巴彦县种植户",
      styleGuide: "保留口语\n\n京科271\n\n数字不要丢",
    });
  });

  it("输出固定的 3 段 markdown", () => {
    expect(
      buildMemoryContent({
        identity: "CEO",
        terminology: "MRR",
        styleGuide: "保留英文术语",
      })
    ).toContain("## AI 整理时要注意的事\n保留英文术语");
  });

  it("关闭个人记忆参与开关后不进入 AI 提示词", () => {
    expect(isPersonalMemoryAiEnabled({ "personalMemory.enabled": "false" })).toBe(false);
    expect(isPersonalMemoryAiEnabled({ "personalMemory.enabled": "true" })).toBe(true);
    expect(isPersonalMemoryAiEnabled({})).toBe(true);
  });
});
