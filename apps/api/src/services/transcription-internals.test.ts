import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

const { __transcriptionTestInternals } = await import("./transcription.js");

describe("transcription internal helpers", () => {
  it("格式化说话人编号", () => {
    expect(__transcriptionTestInternals.formatSpeakerId("speaker0")).toBe("A");
    expect(__transcriptionTestInternals.formatSpeakerId("speaker1")).toBe("B");
    expect(__transcriptionTestInternals.formatSpeakerId("speaker29")).toBe("D");
    expect(__transcriptionTestInternals.formatSpeakerId("host")).toBe("host");
  });

  it("解析章节 JSON 时过滤坏数据", () => {
    expect(__transcriptionTestInternals.parseChapters(null)).toEqual([]);
    expect(__transcriptionTestInternals.parseChapters("{bad json")).toEqual([]);
    expect(__transcriptionTestInternals.parseChapters(JSON.stringify({ title: "bad" }))).toEqual([]);
    expect(
      __transcriptionTestInternals.parseChapters(
        JSON.stringify([
          { title: "第一章", startMs: 10.8, endMs: 99.9, points: ["要点", 1] },
          null,
          { startMs: -1, endMs: -2 },
        ])
      )
    ).toEqual([
      { title: "第一章", startMs: 10, endMs: 99, points: ["要点"] },
      { title: expect.any(String), startMs: 0, endMs: 0, points: [] },
    ]);
  });

  it("读写原始结果里的热词数量", () => {
    const raw = __transcriptionTestInternals.buildRawResultJson({ ok: true }, 12);

    expect(__transcriptionTestInternals.readHotwordCount(raw)).toBe(12);
    expect(__transcriptionTestInternals.readHotwordCount(null)).toBe(0);
    expect(__transcriptionTestInternals.readHotwordCount("not-json")).toBe(0);
    expect(__transcriptionTestInternals.readHotwordCount(JSON.stringify({ metadata: { hotwordCount: "12" } }))).toBe(0);
  });

  it("校验极速版和标准版输入限制", () => {
    expect(() => __transcriptionTestInternals.validateFlashInput(60, 1024)).not.toThrow();
    expect(() => __transcriptionTestInternals.validateFlashInput(91 * 60, 1024)).toThrow();
    expect(() => __transcriptionTestInternals.validateFlashInput(60, 81 * 1024 * 1024)).toThrow();
    expect(() => __transcriptionTestInternals.validateStandardInput(60, 1024)).not.toThrow();
    expect(() => __transcriptionTestInternals.validateStandardInput(5 * 60 * 60, 1024)).toThrow();
    expect(() => __transcriptionTestInternals.validateStandardInput(60, 512 * 1024 * 1024)).toThrow();
  });

  it("把外部服务错误改成友好提示", () => {
    expect(__transcriptionTestInternals.normalizeTranscriptionError("bad")).toContain("失败");
    expect(__transcriptionTestInternals.normalizeTranscriptionError(new Error("401 unauthorized"))).toContain("ASR");
    expect(__transcriptionTestInternals.normalizeTranscriptionError(new Error("Bucket not found"))).toContain("TOS");
    expect(__transcriptionTestInternals.normalizeTranscriptionError(new Error("plain error"))).toBe("plain error");
  });

  it("批量替换只返回可定位的词项范围", () => {
    expect(__transcriptionTestInternals.findReplaceRanges("玉米新品种介绍，新品种发布", "新品种")).toEqual([
      { start: 2, end: 5 },
      { start: 8, end: 11 },
    ]);
    expect(__transcriptionTestInternals.findReplaceRanges("AIGC 不是 AI", "AI")).toEqual([{ start: 8, end: 10 }]);
    expect(__transcriptionTestInternals.findReplaceRanges("哈哈哈", "哈哈")).toEqual([{ start: 0, end: 2 }]);
  });
});
