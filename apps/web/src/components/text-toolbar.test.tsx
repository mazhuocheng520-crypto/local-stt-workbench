import { describe, expect, it } from "vitest";
import { countTextStats, stripMarkdownFormatting } from "./text-toolbar";

describe("text toolbar helpers", () => {
  it("统计总字数、中文字符数和英文词数", () => {
    expect(countTextStats("玉米 seed test 123")).toEqual({
      total: 13,
      chinese: 2,
      englishWords: 2,
    });
  });

  it("清除常见 markdown 格式并保留正文", () => {
    expect(stripMarkdownFormatting("## 标题\n\n- **重点**：[链接](https://example.com) `code`")).toBe("标题\n重点：链接 code");
  });
});
