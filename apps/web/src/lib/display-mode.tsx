import { useMemo, useState, type ReactNode } from "react";
import {
  DisplayModeContext,
  displayModeRank,
  displayModeStorageKey,
  normalizeDisplayMode,
  type DisplayMode,
  type DisplayModeContextValue,
} from "./display-mode-core";
import { safeReadStorage, safeWriteStorage } from "./safe-storage";

export function DisplayModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<DisplayMode>(() => normalizeDisplayMode(safeReadStorage(displayModeStorageKey)));

  const value = useMemo<DisplayModeContextValue>(() => {
    const setMode = (nextMode: DisplayMode) => {
      setModeState(nextMode);
      safeWriteStorage(displayModeStorageKey, nextMode);
    };
    return {
      mode,
      setMode,
      isAtLeast: (requiredMode: DisplayMode) => displayModeRank[mode] >= displayModeRank[requiredMode],
    };
  }, [mode]);

  return <DisplayModeContext.Provider value={value}>{children}</DisplayModeContext.Provider>;
}

export function IfMode({ mode, children }: { mode: DisplayMode; children: ReactNode }) {
  return (
    <DisplayModeContext.Consumer>
      {(displayMode) => {
        if (!displayMode || !displayMode.isAtLeast(mode)) {
          return null;
        }
        return <>{children}</>;
      }}
    </DisplayModeContext.Consumer>
  );
}
