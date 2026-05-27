import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("youtube-dl-exec", () => ({ default: vi.fn() }));

import { detectImportUrlPlatform, normalizeImportUrl } from "./url-import.js";

describe("url-import helpers", () => {
  it("识别一期支持的平台", () => {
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
  });

  it("拒绝无效或未支持的链接", () => {
    expect(detectImportUrlPlatform("https://example.com/video")).toBeNull();
    expect(detectImportUrlPlatform("not-a-url")).toBeNull();
    expect(() => normalizeImportUrl("not-a-url")).toThrow("请输入有效链接");
  });

  it("规范化导入链接时去掉 hash 并拒绝非 HTTP 协议", () => {
    expect(normalizeImportUrl(" https://youtu.be/test#section ")).toBe("https://youtu.be/test");
    expect(() => normalizeImportUrl("ftp://example.com/file.mp3")).toThrow();
  });
});
