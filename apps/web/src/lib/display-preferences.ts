import { useEffect, useState } from "react";
import { safeReadStorage, safeWriteStorage } from "./safe-storage";

const highContrastStorageKey = "highContrast";

export function initializeDisplayPreferences() {
  applyHighContrast(readHighContrastPreference());
}

export function useHighContrastPreference() {
  const [enabled, setEnabled] = useState(readHighContrastPreference);

  useEffect(() => {
    applyHighContrast(enabled);
    safeWriteStorage(highContrastStorageKey, enabled ? "true" : "false");
  }, [enabled]);

  return { enabled, setEnabled };
}

function readHighContrastPreference() {
  return safeReadStorage(highContrastStorageKey) === "true";
}

function applyHighContrast(enabled: boolean) {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.classList.toggle("high-contrast-text", enabled);
}
