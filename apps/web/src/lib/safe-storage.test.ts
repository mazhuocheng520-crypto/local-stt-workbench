import { afterEach, describe, expect, it, vi } from "vitest";
import { safeReadStorage, safeWriteStorage } from "./safe-storage";

describe("safe-storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("服务端环境返回 null 且不抛错", () => {
    vi.stubGlobal("window", undefined);

    expect(safeReadStorage("theme")).toBeNull();
    expect(() => safeWriteStorage("theme", "dark")).not.toThrow();
  });

  it("浏览器存储可用时正常读写", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    });

    safeWriteStorage("theme", "dark");

    expect(safeReadStorage("theme")).toBe("dark");
  });

  it("浏览器禁用 localStorage 时静默降级", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("blocked");
        },
      },
    });

    expect(safeReadStorage("theme")).toBeNull();
    expect(() => safeWriteStorage("theme", "dark")).not.toThrow();
  });
});
