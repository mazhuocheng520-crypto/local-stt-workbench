import { describe, expect, it } from "vitest";
import { getGuardedNavigationHref, type NavigationGuardInput } from "./use-unsaved-changes";

const baseInput: NavigationGuardInput = {
  defaultPrevented: false,
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  href: "http://127.0.0.1:5173/app",
  target: "",
  download: false,
  currentHref: "http://127.0.0.1:5173/app/settings",
};

describe("getGuardedNavigationHref", () => {
  it("returns the next same-origin href for ordinary internal navigation", () => {
    expect(getGuardedNavigationHref(baseInput)).toBe("http://127.0.0.1:5173/app");
  });

  it("does not guard the current href", () => {
    expect(
      getGuardedNavigationHref({
        ...baseInput,
        href: baseInput.currentHref,
      })
    ).toBeNull();
  });

  it("does not guard external or new-window navigation", () => {
    expect(getGuardedNavigationHref({ ...baseInput, href: "https://example.com" })).toBeNull();
    expect(getGuardedNavigationHref({ ...baseInput, target: "_blank" })).toBeNull();
  });

  it("does not guard modified clicks or download links", () => {
    expect(getGuardedNavigationHref({ ...baseInput, ctrlKey: true })).toBeNull();
    expect(getGuardedNavigationHref({ ...baseInput, button: 1 })).toBeNull();
    expect(getGuardedNavigationHref({ ...baseInput, download: true })).toBeNull();
  });
});
