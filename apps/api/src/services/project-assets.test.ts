import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import PizZip from "pizzip";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import {
  assertSupportedProjectAsset,
  extractTextFromFile,
  imageOcrPendingSummary,
  isValidProjectTerm,
  normalizeExtractedText,
  normalizeProjectTerm,
  toFriendlyExtractionError,
} from "./project-assets.js";

describe("project-assets pure helpers", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function fixture(name: string, content: Buffer | string) {
    const dir = await mkdtemp(join(tmpdir(), "project-asset-"));
    dirs.push(dir);
    const file = join(dir, name);
    await writeFile(file, content);
    return file;
  }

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

  it("从文本和 Markdown 文件提取原文", async () => {
    await expect(extractTextFromFile(await fixture("notes.md", "# 标题\n正文"), "text/markdown")).resolves.toBe("# 标题\n正文");
    await expect(extractTextFromFile(await fixture("notes.txt", "普通文本"), "text/plain")).resolves.toBe("普通文本");
  });

  it("图片资料提取为空文本，交给暂不提词状态说明", async () => {
    await expect(extractTextFromFile(await fixture("scan.png", Buffer.from([0x89, 0x50, 0x4e, 0x47])), "image/png")).resolves.toBe("");
  });

  it("从 PPTX 幻灯片 XML 提取文字节点", async () => {
    const zip = new PizZip();
    zip.file(
      "ppt/slides/slide1.xml",
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        "<p:sld>",
        "<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第一页标题</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>",
        "</p:sld>",
      ].join("")
    );
    zip.file("ppt/slides/slide2.xml", "<p:sld><a:t>第二页要点</a:t></p:sld>");
    const file = await fixture("slides.pptx", zip.generate({ type: "nodebuffer" }));

    await expect(
      extractTextFromFile(file, "application/vnd.openxmlformats-officedocument.presentationml.presentation")
    ).resolves.toBe("第一页标题\n第二页要点");
  });

  it("拒绝未知资料格式", async () => {
    await expect(extractTextFromFile(await fixture("archive.bin", "binary"), "application/octet-stream")).rejects.toThrow("暂不支持");
  });
});
