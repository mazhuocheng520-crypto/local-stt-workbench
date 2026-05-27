import { createContext, useContext } from "react";

export type DisplayMode = "simple" | "standard" | "expert";

export const displayModeStorageKey = "displayMode";

export const displayModeRank: Record<DisplayMode, number> = {
  simple: 0,
  standard: 1,
  expert: 2,
};

export type DisplayModeContextValue = {
  mode: DisplayMode;
  setMode: (mode: DisplayMode) => void;
  isAtLeast: (mode: DisplayMode) => boolean;
};

export const DisplayModeContext = createContext<DisplayModeContextValue | null>(null);

export function useDisplayMode() {
  const context = useContext(DisplayModeContext);
  if (!context) {
    throw new Error("useDisplayMode must be used inside DisplayModeProvider");
  }
  return context;
}

export function normalizeDisplayMode(value: string | null): DisplayMode {
  if (value === "simple" || value === "expert") {
    return value;
  }
  return "standard";
}
