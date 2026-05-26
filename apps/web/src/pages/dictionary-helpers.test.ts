import { describe, expect, it } from "vitest";
import {
  buildErrorCorrectionWord,
  buildPersonalMemoryMarkdown,
  buildProfessionalWordEntriesFromText,
  emptyPersonalMemoryForm,
  escapeCsvCell,
  parsePersonalMemoryMarkdown,
  sanitizeDownloadName,
  validateProfessionalWordForUi,
} from "./dictionary-helpers";

describe("dictionary helpers", () => {
  it("把个人记忆表单序列化并解析回来", () => {
    const form = emptyPersonalMemoryForm();
    form.identity = "久龙农资";
    form.terminology = "状元398";
    form.styleGuide = "保留农民能听懂的话";

    const markdown = buildPersonalMemoryMarkdown(form);
    const parsed = parsePersonalMemoryMarkdown(markdown);

    expect(parsed.identity).toBe("久龙农资");
    expect(parsed.terminology).toBe("状元398");
    expect(parsed.styleGuide).toBe("保留农民能听懂的话");
  });

  it("没有标准标题的旧内容进入身份区", () => {
    const parsed = parsePersonalMemoryMarkdown("这是一段旧版自由记忆");

    expect(parsed.identity).toBe("这是一段旧版自由记忆");
  });

  it("按行生成专业词条并拒绝非法词", () => {
    expect(buildProfessionalWordEntriesFromText("状元398\n 京科271 ")).toEqual([
      {
        pattern: "状元398",
        replacement: "状元398",
        matchType: "exact",
        caseSensitive: true,
        priority: 100,
        enabled: true,
        note: null,
      },
      {
        pattern: "京科271",
        replacement: "京科271",
        matchType: "exact",
        caseSensitive: true,
        priority: 100,
        enabled: true,
        note: null,
      },
    ]);
    expect(() => buildProfessionalWordEntriesFromText("")).toThrow("请先输入专业词");
    expect(() => validateProfessionalWordForUi("状元398!")).toThrow("不能包含标点");
  });

  it("清理错词和下载文件名", () => {
    expect(
      buildErrorCorrectionWord({
        originalText: "状元-398",
        editedText: "状元398。",
      } as Parameters<typeof buildErrorCorrectionWord>[0])
    ).toBe("状元398");
    expect(sanitizeDownloadName('项目:一/二*三?')).toBe("项目_一_二_三_");
    expect(escapeCsvCell('a,"b"')).toBe('"a,""b"""');
  });
});
