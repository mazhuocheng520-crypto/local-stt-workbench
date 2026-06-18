import { describe, expect, it } from "vitest";
import { normalizeDisplayMode } from "./display-mode-core";

describe("display mode preferences", () => {
  it("keeps known modes and falls back to standard for invalid values", () => {
    expect(normalizeDisplayMode("simple")).toBe("simple");
    expect(normalizeDisplayMode("expert")).toBe("expert");
    expect(normalizeDisplayMode("bad")).toBe("standard");
    expect(normalizeDisplayMode(null)).toBe("standard");
  });
});
