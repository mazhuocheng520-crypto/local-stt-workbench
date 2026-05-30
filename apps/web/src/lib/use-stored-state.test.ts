import { afterEach, describe, expect, it, vi } from "vitest";
import { readStoredStateValue } from "./use-stored-state";

describe("use-stored-state helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the initial value when storage is unavailable", () => {
    vi.stubGlobal("window", undefined);

    expect(readStoredStateValue("workbench.panel", true, (raw) => raw === "true")).toBe(true);
  });

  it("parses a stored value through the caller parser", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => (key === "workbench.panel" ? "false" : null),
      },
    });

    expect(readStoredStateValue("workbench.panel", true, (raw) => raw !== "false")).toBe(false);
  });

  it("falls back to the initial value when the parser rejects bad data", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => "bad-json",
      },
    });

    expect(readStoredStateValue("workbench.payload", { mode: "segments" }, JSON.parse)).toEqual({ mode: "segments" });
  });
});
