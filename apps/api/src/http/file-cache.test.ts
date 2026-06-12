import { describe, expect, it } from "vitest";
import { buildFileCacheHeaders, isETagFresh } from "./file-cache.js";

describe("buildFileCacheHeaders", () => {
  it("用文件大小和修改时间生成稳定 ETag", () => {
    const first = buildFileCacheHeaders({ size: 1024, mtimeMs: 1_700_000_000_000 });
    const second = buildFileCacheHeaders({ size: 1024, mtimeMs: 1_700_000_000_000 });
    expect(first.etag).toBe(second.etag);
    expect(first.etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
  });

  it("文件变化后 ETag 不同", () => {
    const before = buildFileCacheHeaders({ size: 1024, mtimeMs: 1_700_000_000_000 });
    const afterSize = buildFileCacheHeaders({ size: 2048, mtimeMs: 1_700_000_000_000 });
    const afterMtime = buildFileCacheHeaders({ size: 1024, mtimeMs: 1_700_000_999_000 });
    expect(afterSize.etag).not.toBe(before.etag);
    expect(afterMtime.etag).not.toBe(before.etag);
  });

  it("返回浏览器可用的 Last-Modified 与 Cache-Control", () => {
    const headers = buildFileCacheHeaders({ size: 1, mtimeMs: Date.UTC(2026, 0, 2, 3, 4, 5) });
    expect(headers.lastModified).toBe("Fri, 02 Jan 2026 03:04:05 GMT");
    expect(headers.cacheControl).toContain("max-age=");
  });
});

describe("isETagFresh", () => {
  const etag = '"400-18b5b6e8c00"';

  it("无 If-None-Match 时不命中", () => {
    expect(isETagFresh(undefined, etag)).toBe(false);
  });

  it("精确匹配命中", () => {
    expect(isETagFresh('"400-18b5b6e8c00"', etag)).toBe(true);
  });

  it("多值列表与弱校验前缀也能命中", () => {
    expect(isETagFresh('"other", "400-18b5b6e8c00"', etag)).toBe(true);
    expect(isETagFresh('W/"400-18b5b6e8c00"', etag)).toBe(true);
  });

  it("通配符命中，不匹配值不命中", () => {
    expect(isETagFresh("*", etag)).toBe(true);
    expect(isETagFresh('"stale"', etag)).toBe(false);
  });
});
