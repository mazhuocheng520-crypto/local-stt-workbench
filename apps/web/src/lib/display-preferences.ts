import { useEffect, useState } from "react";
import { safeReadStorage, safeWriteStorage } from "./safe-storage";

const highContrastStorageKey = "highContrast";
const fontScaleStorageKey = "fontScale";

export type FontScaleOption = "small" | "medium" | "large";

const fontScaleValueByOption: Record<FontScaleOption, string> = {
  small: "0.875",
  medium: "1",
  large: "1.125",
};

export function initializeDisplayPreferences() {
  applyHighContrast(readHighContrastPreference());
  applyFontScale(readFontScalePreference());
}

export function useHighContrastPreference() {
  const [enabled, setEnabled] = useState(readHighContrastPreference);

  useEffect(() => {
    applyHighContrast(enabled);
    safeWriteStorage(highContrastStorageKey, enabled ? "true" : "false");
  }, [enabled]);

  return { enabled, setEnabled };
}

export function useFontScalePreference() {
  const [option, setOption] = useState<FontScaleOption>(readFontScalePreference);

  useEffect(() => {
    applyFontScale(option);
    safeWriteStorage(fontScaleStorageKey, option);
  }, [option]);

  return { option, setOption };
}

function readHighContrastPreference() {
  return safeReadStorage(highContrastStorageKey) === "true";
}

function readFontScalePreference(): FontScaleOption {
  const value = safeReadStorage(fontScaleStorageKey);
  if (value === "small" || value === "large") {
    return value;
  }
  return "medium";
}

function applyHighContrast(enabled: boolean) {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.classList.toggle("high-contrast-text", enabled);
}

function applyFontScale(option: FontScaleOption) {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.style.setProperty("--font-scale", fontScaleValueByOption[option]);
}
