import { afterEach, describe, expect, it, vi } from "vitest";
import { initializeDisplayPreferences } from "./display-preferences";

describe("display preferences", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores font size and high contrast preferences from localStorage", () => {
    const store = new Map<string, string>([
      ["fontScale", "large"],
      ["highContrast", "true"],
    ]);
    const classes = new Set<string>();
    const styles = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    vi.stubGlobal("document", {
      documentElement: {
        classList: {
          toggle: (className: string, enabled: boolean) => {
            if (enabled) {
              classes.add(className);
            } else {
              classes.delete(className);
            }
          },
        },
        style: {
          setProperty: (key: string, value: string) => styles.set(key, value),
        },
      },
    });

    initializeDisplayPreferences();

    expect(styles.get("--font-scale")).toBe("1.125");
    expect(classes.has("high-contrast-text")).toBe(true);
  });

  it("falls back to medium font size for unknown values", () => {
    const styles = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => (key === "fontScale" ? "huge" : null),
        setItem: vi.fn(),
      },
    });
    vi.stubGlobal("document", {
      documentElement: {
        classList: { toggle: vi.fn() },
        style: {
          setProperty: (key: string, value: string) => styles.set(key, value),
        },
      },
    });

    initializeDisplayPreferences();

    expect(styles.get("--font-scale")).toBe("1");
  });
});
