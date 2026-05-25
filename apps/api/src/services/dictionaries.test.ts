import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import { parseEntriesCsv, toProfessionalWordEntry } from "./dictionaries.js";

describe("dictionary csv helpers", () => {
  it("解析单列中文专业词 CSV", () => {
    expect(parseEntriesCsv("专业词\n豆包\n火山引擎\n")).toEqual([
      expect.objectContaining({ pattern: "豆包", replacement: "豆包", matchType: "exact" }),
      expect.objectContaining({ pattern: "火山引擎", replacement: "火山引擎", matchType: "exact" }),
    ]);
  });

  it("解析英文完整表头并规范为专业词条", () => {
    const rows = parseEntriesCsv("pattern,replacement,matchType,priority,enabled,note\n ASR ,ignored,contains,1,false,note\n");
    expect(rows).toEqual([
      expect.objectContaining({
        pattern: "ASR",
        replacement: "ASR",
        matchType: "exact",
        enabled: false,
        note: null,
      }),
    ]);
  });

  it("拒绝未知 CSV 表头", () => {
    expect(() => parseEntriesCsv("foo,bar\n1,2\n")).toThrow();
  });

  it("把手动输入词转成默认精确匹配条目", () => {
    expect(toProfessionalWordEntry("  豆包  ", false)).toEqual({
      pattern: "豆包",
      replacement: "豆包",
      matchType: "exact",
      caseSensitive: true,
      priority: 100,
      enabled: false,
      note: null,
    });
  });
});
