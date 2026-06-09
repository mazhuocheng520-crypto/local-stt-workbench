import { EventEmitter } from "node:events";
import { describe, expect, it, vi, beforeEach } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({ spawn: spawnMock }));
vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("./settings.js", () => ({
  readEffectiveSettings: () => ({
    "urlImport.cookiesSource": "none",
    "urlImport.cookiesFile": "",
  }),
}));

import {
  __urlImportTestInternals,
  buildYtDlpDownloadArgs,
  buildYtDlpInfoArgs,
  classifyYtDlpError,
  detectImportUrlPlatform,
  normalizeImportUrl,
} from "./url-import.js";

describe("url-import helpers", () => {
  beforeEach(() => {
    spawnMock.mockReset();
  });

  it("识别常见平台，并默认拒绝未知 http(s) 链接", () => {
    expect(detectImportUrlPlatform("https://www.youtube.com/watch?v=test")).toBe("youtube");
    expect(detectImportUrlPlatform("https://youtu.be/test")).toBe("youtube");
    expect(detectImportUrlPlatform("https://www.bilibili.com/video/BV123")).toBe("bilibili");
    expect(detectImportUrlPlatform("https://b23.tv/BV123")).toBe("bilibili");
    expect(detectImportUrlPlatform("https://v.douyin.com/test")).toBe("douyin");
    expect(detectImportUrlPlatform("https://www.iesdouyin.com/test")).toBe("douyin");
    expect(detectImportUrlPlatform("https://www.amemv.com/test")).toBe("douyin");
    expect(detectImportUrlPlatform("https://www.xiaoyuzhoufm.com/episode/test")).toBe("xiaoyuzhou");
    expect(detectImportUrlPlatform("https://www.ximalaya.com/sound/test")).toBe("ximalaya");
    expect(detectImportUrlPlatform("https://www.zhihu.com/zvideo/test")).toBe("zhihu");
    expect(detectImportUrlPlatform("https://zhi.hu/test")).toBe("zhihu");
    expect(detectImportUrlPlatform("https://example.com/video")).toBeNull();
    expect(detectImportUrlPlatform("https://youtube.com.evil.test/watch?v=test")).toBeNull();
    expect(detectImportUrlPlatform("not-a-url")).toBeNull();
  });

  it("显式启用后才允许 generic URL", () => {
    process.env.URL_IMPORT_ALLOW_GENERIC = "true";
    try {
      expect(detectImportUrlPlatform("https://example.com/video")).toBe("generic");
    } finally {
      delete process.env.URL_IMPORT_ALLOW_GENERIC;
    }
  });

  it("规范化导入链接时去掉 hash 并拒绝非 HTTP 协议", () => {
    expect(normalizeImportUrl(" https://youtu.be/test#section ")).toBe("https://youtu.be/test");
    expect(() => normalizeImportUrl("not-a-url")).toThrow("请输入有效链接");
    expect(() => normalizeImportUrl("ftp://example.com/file.mp3")).toThrow();
  });

  it("拒绝本机和内网地址", async () => {
    await expect(__urlImportTestInternals.assertSafeImportUrl("http://127.0.0.1:5174/api/health")).rejects.toThrow("内网地址");
    await expect(__urlImportTestInternals.assertSafeImportUrl("http://[::1]/")).rejects.toThrow("内网地址");
    await expect(__urlImportTestInternals.assertSafeImportUrl("http://192.168.1.10/video.mp3")).rejects.toThrow("内网地址");
  });

  it("构造 yt-dlp 下载参数并带上浏览器 cookies", () => {
    const args = buildYtDlpDownloadArgs({
      url: "https://www.bilibili.com/video/BV123",
      outDir: "C:\\tmp",
      cookiesSource: "browser:edge",
    });

    expect(args).toEqual(
      expect.arrayContaining([
        "-x",
        "--audio-format",
        "mp3",
        "--audio-quality",
        "64K",
        "--cookies-from-browser",
        "edge",
        "--max-filesize",
        "2G",
      ])
    );
  });

  it("构造元数据读取参数时不下载媒体", () => {
    expect(buildYtDlpInfoArgs({ url: "https://youtu.be/test", cookiesSource: "none" })).toEqual(
      expect.arrayContaining(["--dump-single-json", "--skip-download", "--no-playlist", "https://youtu.be/test"])
    );
  });

  it("把 yt-dlp stderr 归类为友好错误", () => {
    expect(classifyYtDlpError("ERROR: login required")).toMatchObject({ code: "LOGIN_REQUIRED" });
    expect(classifyYtDlpError("ERROR: Video unavailable")).toMatchObject({ code: "VIDEO_UNAVAILABLE" });
    expect(classifyYtDlpError("ERROR: Unsupported URL")).toMatchObject({ code: "PLATFORM_UNSUPPORTED" });
    expect(classifyYtDlpError("ERROR: filesize exceeds limit")).toMatchObject({ code: "TOO_LARGE" });
    expect(classifyYtDlpError("ERROR: network connection timed out")).toMatchObject({ code: "NETWORK" });
  });

  it("runYtDlp 能读取 stdout/stderr 并返回成功结果", async () => {
    mockSpawnResult({ stdout: "{\"title\":\"ok\"}\n", stderr: "", code: 0 });

    await expect(__urlImportTestInternals.runYtDlp("yt-dlp", ["--version"], { timeoutMs: 1000 })).resolves.toEqual({
      stdout: "{\"title\":\"ok\"}\n",
      stderr: "",
    });
  });

  it("runYtDlp 非 0 退出时返回分类后的 UrlImportError", async () => {
    mockSpawnResult({ stdout: "", stderr: "ERROR: private video", code: 1 });

    await expect(__urlImportTestInternals.runYtDlp("yt-dlp", ["url"], { timeoutMs: 1000 })).rejects.toMatchObject({
      code: "LOGIN_REQUIRED",
      message: "该视频需要登录才能下载。请到设置页配置「URL 导入 · 登录态」后重试",
    });
  });
});

function mockSpawnResult(input: { stdout: string; stderr: string; code: number }) {
  spawnMock.mockReturnValueOnce(createFakeChild(input));
}

function createFakeChild(input: { stdout: string; stderr: string; code: number }) {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  setTimeout(() => {
    if (input.stdout) child.stdout.emit("data", Buffer.from(input.stdout));
    if (input.stderr) child.stderr.emit("data", Buffer.from(input.stderr));
    child.emit("close", input.code);
  }, 0);
  return child;
}
