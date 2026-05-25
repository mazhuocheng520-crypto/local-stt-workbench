import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));

import { buildFfmpegArgs, buildFfprobeArgs, lastLines } from "./media-processing.js";

describe("media-processing helpers", () => {
  it("构造 ffprobe 时长读取参数", () => {
    expect(buildFfprobeArgs("input file.mp4")).toEqual([
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      "input file.mp4",
    ]);
  });

  it("构造统一转 MP3 的 ffmpeg 参数", () => {
    expect(buildFfmpegArgs("raw.mov", "audio.mp3")).toEqual([
      "-i",
      "raw.mov",
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "64k",
      "-y",
      "audio.mp3",
    ]);
  });

  it("只保留进程错误输出的最后几行", () => {
    expect(lastLines("a\nb\nc\nd", 2)).toBe("c\nd");
    expect(lastLines("\n\nonly\n")).toBe("only");
  });
});
