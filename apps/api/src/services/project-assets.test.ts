import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import {
  assertSupportedProjectAsset,
  imageOcrPendingSummary,
  isValidProjectTerm,
  normalizeExtractedText,
  normalizeProjectTerm,
  toFriendlyExtractionError,
} from "./project-assets.js";

describe("project-assets pure helpers", () => {
  it("校验支持的项目资料格式", () => {
    expect(() => assertSupportedProjectAsset("notes.md", "text/markdown")).not.toThrow();
    expect(() => assertSupportedProjectAsset("scan.png", "image/png")).not.toThrow();
    expect(() =>
      assertSupportedProjectAsset("slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation")
    ).not.toThrow();
    expect(() => assertSupportedProjectAsset("audio.mp3", "audio/mpeg")).toThrow();
    expect(() => assertSupportedProjectAsset("archive.zip", "application/zip")).toThrow();
    expect(() => assertSupportedProjectAsset("virus.exe", "application/octet-stream")).toThrow();
  });

  it("整理提取文本和项目术语", () => {
    expect(normalizeExtractedText(" 第一行\r\n\r\n\r\n第二行 ")).toBe("第一行\n\n第二行");
    expect(normalizeProjectTerm("  火山   引擎  ")).toBe("火山 引擎");
  });

  it("过滤不合法项目术语", () => {
    expect(isValidProjectTerm("火山引擎")).toBe(true);
    expect(isValidProjectTerm("")).toBe(false);
    expect(isValidProjectTerm("超过十个字的项目专业术语")).toBe(false);
    expect(isValidProjectTerm("火山/引擎")).toBe(false);
  });

  it("把解析异常转换成用户能理解的文案", () => {
    expect(toFriendlyExtractionError(new Error("password required"))).toContain("加密");
    expect(toFriendlyExtractionError(new Error("unsupported file"))).toContain("暂不支持");
    expect(toFriendlyExtractionError(new Error("broken zip"))).toContain("解析失败");
  });

  it("图片资料明确标记为暂不提词", () => {
    expect(imageOcrPendingSummary).toContain("OCR");
    expect(imageOcrPendingSummary).toContain("暂不提取关键词");
  });
});
