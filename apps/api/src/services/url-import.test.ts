import { EventEmitter } from "node:events";
import { describe, expect, it, vi, beforeEach } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
const lookupMock = vi.hoisted(() => vi.fn());
const effectiveSettings = vi.hoisted(() => ({
  value: {
    "urlImport.cookiesSource": "none",
    "urlImport.cookiesFile": "",
    "urlImport.allowProxyFakeIp": "false",
  } as Record<string, string>,
}));

vi.mock("node:child_process", () => ({ spawn: spawnMock }));
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));
vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("./settings.js", () => ({
  readEffectiveSettings: () => effectiveSettings.value,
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
    lookupMock.mockReset();
    lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    effectiveSettings.value = {
      "urlImport.cookiesSource": "none",
      "urlImport.cookiesFile": "",
      "urlImport.allowProxyFakeIp": "false",
    };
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

  it("blocks proxy fake-ip addresses by default even for supported platform domains", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "198.18.1.106", family: 4 }]);

    await expect(__urlImportTestInternals.assertSafeImportUrl("https://www.bilibili.com/video/BV123")).rejects.toThrow("内网地址");
  });

  it("allows supported platform domains only when all resolved addresses are proxy fake-ip addresses and the setting is enabled", async () => {
    effectiveSettings.value["urlImport.allowProxyFakeIp"] = "true";
    lookupMock.mockResolvedValueOnce([
      { address: "198.18.1.106", family: 4 },
      { address: "198.19.2.20", family: 4 },
    ]);

    await expect(__urlImportTestInternals.assertSafeImportUrl("https://www.bilibili.com/video/BV123")).resolves.toBeUndefined();
  });

  it("does not allow generic URLs through proxy fake-ip DNS results even when the setting is enabled", async () => {
    effectiveSettings.value["urlImport.allowProxyFakeIp"] = "true";
    process.env.URL_IMPORT_ALLOW_GENERIC = "true";
    lookupMock.mockResolvedValueOnce([{ address: "198.18.1.120", family: 4 }]);
    try {
      await expect(__urlImportTestInternals.assertSafeImportUrl("https://example.com/video.mp4")).rejects.toThrow("内网地址");
    } finally {
      delete process.env.URL_IMPORT_ALLOW_GENERIC;
    }
  });

  it("keeps private and metadata ranges blocked even when proxy fake-ip compatibility is enabled", async () => {
    effectiveSettings.value["urlImport.allowProxyFakeIp"] = "true";

    await expect(__urlImportTestInternals.assertSafeImportUrl("http://127.0.0.1:5174/api/health")).rejects.toThrow("内网地址");
    await expect(__urlImportTestInternals.assertSafeImportUrl("http://192.168.1.10/video.mp3")).rejects.toThrow("内网地址");
    await expect(__urlImportTestInternals.assertSafeImportUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow("内网地址");
    await expect(__urlImportTestInternals.assertSafeImportUrl("http://metadata.google.internal/computeMetadata/v1")).rejects.toThrow(
      "内网地址"
    );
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
        "--add-header",
        "Origin:https://www.bilibili.com",
        "--max-filesize",
        "2G",
      ])
    );
  });

  it("URL 导入默认只下载转换，显式开启时才自动转写并带热词上下文", () => {
    expect(__urlImportTestInternals.resolveUrlImportTranscriptionOptions({})).toEqual({
      autoTranscribe: false,
      transport: "standard",
      dictionaryIds: [],
      includeProjectTerms: true,
    });

    expect(
      __urlImportTestInternals.resolveUrlImportTranscriptionOptions({
        autoTranscribe: true,
        transport: "flash",
        dictionaryIds: ["dict-1"],
        includeProjectTerms: false,
      })
    ).toEqual({
      autoTranscribe: true,
      transport: "flash",
      dictionaryIds: ["dict-1"],
      includeProjectTerms: false,
    });
  });

  it("B站导入参数附带 Origin 请求头以避开 412 风控", () => {
    expect(buildYtDlpInfoArgs({ url: "https://www.bilibili.com/video/BV123", cookiesSource: "none" })).toEqual(
      expect.arrayContaining(["--add-header", "Origin:https://www.bilibili.com"])
    );
    expect(buildYtDlpDownloadArgs({ url: "https://b23.tv/BV123", outDir: "C:\\tmp", cookiesSource: "none" })).toEqual(
      expect.arrayContaining(["--add-header", "Origin:https://www.bilibili.com"])
    );
    expect(buildYtDlpInfoArgs({ url: "https://youtu.be/test", cookiesSource: "none" })).not.toContain("Origin:https://www.bilibili.com");
  });

  it("构造元数据读取参数时不下载媒体", () => {
    expect(buildYtDlpInfoArgs({ url: "https://youtu.be/test", cookiesSource: "none" })).toEqual(
      expect.arrayContaining(["--dump-single-json", "--skip-download", "--no-playlist", "https://youtu.be/test"])
    );
  });

  it("把 yt-dlp stderr 归类为友好错误", () => {
    expect(classifyYtDlpError("ERROR: login required")).toMatchObject({ code: "LOGIN_REQUIRED" });
    expect(classifyYtDlpError("ERROR: [BiliBili] Unable to download webpage: HTTP Error 412: Precondition Failed")).toMatchObject({
      code: "LOGIN_REQUIRED",
    });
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
