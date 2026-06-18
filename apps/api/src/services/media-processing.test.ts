import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  getQueue: [] as unknown[],
  updates: [] as unknown[],
  spawnQueue: [] as Array<{ stdout?: string; stderr?: string; code?: number; error?: Error; hang?: boolean }>,
}));

vi.mock("../config/paths.js", () => ({
  getProjectAudioDir: (projectId: string) => `C:/tmp/audio/${projectId}`,
}));

vi.mock("./runtime-tools.js", () => ({
  resolveRuntimeToolBinary: vi.fn((tool: string) => Promise.resolve(tool)),
}));

vi.mock("../db/client.js", () => {
  const createSelectBuilder = () => {
    const builder: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "innerJoin", "groupBy", "limit"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.get = vi.fn(() => state.getQueue.shift());
    builder.all = vi.fn(() => []);
    return builder;
  };
  const createUpdateBuilder = () => {
    const builder: Record<string, unknown> = {};
    builder.set = vi.fn((value: unknown) => {
      state.updates.push(value);
      return builder;
    });
    builder.where = vi.fn(() => builder);
    builder.run = vi.fn(() => undefined);
    return builder;
  };
  return {
    db: {
      select: vi.fn(() => createSelectBuilder()),
      update: vi.fn(() => createUpdateBuilder()),
    },
  };
});

vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn(() => Promise.resolve()),
  stat: vi.fn(() => Promise.resolve({ size: 1234 })),
}));

vi.mock("node:child_process", () => ({
  spawn: vi.fn(() => {
    const behavior = state.spawnQueue.shift() ?? { code: 0 };
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: ReturnType<typeof vi.fn> };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = vi.fn(() => {
      child.emit("close", null);
      return true;
    });
    if (behavior.hang) {
      return child;
    }
    setImmediate(() => {
      if (behavior.stdout) {
        child.stdout.emit("data", Buffer.from(behavior.stdout));
      }
      if (behavior.stderr) {
        child.stderr.emit("data", Buffer.from(behavior.stderr));
      }
      if (behavior.error) {
        child.emit("error", behavior.error);
        return;
      }
      child.emit("close", behavior.code ?? 0);
    });
    return child;
  }),
}));

const {
  abortMediaConversion,
  buildFfmpegArgs,
  buildFfprobeArgs,
  calculateFfmpegTimeoutMs,
  convertMediaNow,
  enqueueMediaConversion,
  lastLines,
} = await import("./media-processing.js");

describe("media-processing helpers", () => {
  beforeEach(() => {
    state.getQueue = [];
    state.updates = [];
    state.spawnQueue = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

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

  it("按媒体时长计算 ffmpeg 看门狗超时", () => {
    expect(calculateFfmpegTimeoutMs(undefined)).toBe(30 * 60 * 1000);
    expect(calculateFfmpegTimeoutMs(60)).toBe(10 * 60 * 1000);
    expect(calculateFfmpegTimeoutMs(40 * 60)).toBe(80 * 60 * 1000);
  });

  it("只保留进程错误输出的最后几行", () => {
    expect(lastLines("a\nb\nc\nd", 2)).toBe("c\nd");
    expect(lastLines("\n\nonly\n")).toBe("only");
  });

  it("立即转换媒体成功时写入 MP3 路径、时长和文件大小", async () => {
    state.getQueue.push(
      { id: "media-1", projectId: "project-1", originalPath: "raw.mov", deletedAt: null },
      { id: "media-1", status: "converted" }
    );
    state.spawnQueue.push({ stdout: "12.5\n", code: 0 }, { code: 0 });

    const row = await convertMediaNow("media-1");

    expect(row).toMatchObject({ id: "media-1", status: "converted" });
    expect(state.updates[0]).toMatchObject({ status: "converting", errorMessage: null });
    expect(state.updates[1]).toMatchObject({ status: "converted", durationSec: 12.5, audioSizeBytes: 1234 });
  });

  it("媒体不存在时不会更新数据库", async () => {
    state.getQueue.push(undefined, undefined);

    await expect(convertMediaNow("missing")).resolves.toBeNull();
    expect(state.updates).toHaveLength(0);
  });

  it("ffprobe 失败时标记媒体转换失败", async () => {
    state.getQueue.push({ id: "media-1", projectId: "project-1", originalPath: "raw.mov", deletedAt: null }, { id: "media-1", status: "failed" });
    state.spawnQueue.push({ stderr: "bad duration", code: 1 });

    await convertMediaNow("media-1");

    expect(state.updates.at(-1)).toMatchObject({ status: "failed", errorMessage: "bad duration" });
  });

  it("ffmpeg 失败时只保留最后几行错误", async () => {
    state.getQueue.push({ id: "media-1", projectId: "project-1", originalPath: "raw.mov", deletedAt: null }, { id: "media-1", status: "failed" });
    state.spawnQueue.push({ stdout: "8\n", code: 0 }, { stderr: "a\nb\nc", code: 1 });

    await convertMediaNow("media-1");

    expect(state.updates.at(-1)).toMatchObject({ status: "failed", errorMessage: "a\nb\nc" });
  });

  it("ffmpeg 超时后 kill 子进程并标记媒体转换失败", async () => {
    vi.useFakeTimers();
    state.getQueue.push({ id: "media-1", projectId: "project-1", originalPath: "raw.mov", deletedAt: null }, { id: "media-1", status: "failed" });
    state.spawnQueue.push({ stdout: "8\n", code: 0 }, { hang: true });

    const result = convertMediaNow("media-1");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    await result;

    expect(state.updates.at(-1)).toMatchObject({ status: "failed", errorMessage: "转码超时，可重试" });
  });

  it("队列重复入队会被忽略，取消时不写失败状态", async () => {
    state.getQueue.push({ id: "media-1", projectId: "project-1", originalPath: "raw.mov", deletedAt: null });
    state.spawnQueue.push({ stdout: "8\n", code: 0 }, { error: new Error("abort") });

    enqueueMediaConversion("media-1");
    enqueueMediaConversion("media-1");
    abortMediaConversion("media-1");
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(state.updates.some((update) => (update as { status?: string }).status === "failed")).toBe(false);
  });
});
