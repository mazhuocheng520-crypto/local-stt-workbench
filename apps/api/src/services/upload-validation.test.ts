import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { assertUploadMagicBytes } from "./upload-validation.js";

describe("upload magic bytes validation", () => {
  it("接受真实 WAV 文件头", async () => {
    const dir = await mkdtemp(join(tmpdir(), "upload-magic-"));
    const file = join(dir, "test.wav");
    await writeFile(file, Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")]));

    await expect(assertUploadMagicBytes(file, "test.wav", "audio/wav", "media")).resolves.toBeUndefined();
    await rm(dir, { recursive: true, force: true });
  });

  it("拒绝伪装成 PDF 的普通文本", async () => {
    const dir = await mkdtemp(join(tmpdir(), "upload-magic-"));
    const file = join(dir, "fake.pdf");
    await writeFile(file, "hello");

    await expect(assertUploadMagicBytes(file, "fake.pdf", "application/pdf", "asset")).rejects.toThrow("文件内容和文件类型不一致");
    await rm(dir, { recursive: true, force: true });
  });
});
