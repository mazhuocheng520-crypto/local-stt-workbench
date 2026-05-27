import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertUploadMagicBytes } from "./upload-validation.js";

describe("upload magic bytes validation", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function fixture(name: string, content: Buffer | string) {
    const dir = await mkdtemp(join(tmpdir(), "upload-magic-"));
    dirs.push(dir);
    const file = join(dir, name);
    await writeFile(file, content);
    return file;
  }

  it("接受真实 WAV 文件头", async () => {
    const file = await fixture("test.wav", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")]));

    await expect(assertUploadMagicBytes(file, "test.wav", "audio/wav", "media")).resolves.toBeUndefined();
  });

  it("接受常见音视频文件头", async () => {
    await expect(assertUploadMagicBytes(await fixture("audio-id3.mp3", Buffer.from("ID3abc")), "audio-id3.mp3", "audio/mpeg", "media")).resolves.toBeUndefined();
    await expect(assertUploadMagicBytes(await fixture("audio-frame.mp3", Buffer.from([0xff, 0xfb, 0x90, 0x64])), "audio-frame.mp3", "audio/mpeg", "media")).resolves.toBeUndefined();
    await expect(
      assertUploadMagicBytes(await fixture("clip.mp4", Buffer.concat([Buffer.alloc(4), Buffer.from("ftypisom")])), "clip.mp4", "video/mp4", "media")
    ).resolves.toBeUndefined();
    await expect(
      assertUploadMagicBytes(await fixture("clip.webm", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01])), "clip.webm", "video/x-matroska", "media")
    ).resolves.toBeUndefined();
  });

  it("接受常见资料文件头", async () => {
    await expect(assertUploadMagicBytes(await fixture("doc.pdf", "%PDF-1.7"), "doc.pdf", "application/pdf", "asset")).resolves.toBeUndefined();
    await expect(
      assertUploadMagicBytes(await fixture("doc.docx", Buffer.from("PK\u0003\u0004")), "doc.docx", "application/octet-stream", "asset")
    ).resolves.toBeUndefined();
    await expect(
      assertUploadMagicBytes(await fixture("image.png", Buffer.from([0x89, 0x50, 0x4e, 0x47])), "image.png", "image/png", "asset")
    ).resolves.toBeUndefined();
    await expect(
      assertUploadMagicBytes(await fixture("image.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xdb])), "image.jpg", "image/jpeg", "asset")
    ).resolves.toBeUndefined();
    await expect(
      assertUploadMagicBytes(await fixture("image.webp", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")])), "image.webp", "image/webp", "asset")
    ).resolves.toBeUndefined();
    await expect(assertUploadMagicBytes(await fixture("notes.md", "纯文本资料"), "notes.md", "text/markdown", "asset")).resolves.toBeUndefined();
  });

  it("拒绝伪装成 PDF 的普通文本", async () => {
    const file = await fixture("fake.pdf", "hello");

    await expect(assertUploadMagicBytes(file, "fake.pdf", "application/pdf", "asset")).rejects.toThrow("文件内容和文件类型不一致");
  });

  it("拒绝二进制伪装成文本和未知媒体", async () => {
    await expect(assertUploadMagicBytes(await fixture("notes.txt", Buffer.from([0x61, 0x00, 0x62])), "notes.txt", "text/plain", "asset")).rejects.toThrow();
    await expect(assertUploadMagicBytes(await fixture("movie.avi", "not-a-real-media"), "movie.avi", "video/avi", "media")).rejects.toThrow();
  });
});
