import { useCallback, useEffect, useMemo, useState } from "react";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";

export type ThemeMode = "light" | "dark" | "system";

const storageKey = "theme";

function getSystemTheme(): "light" | "dark" {
  if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

function applyTheme(mode: ThemeMode) {
  const resolved = mode === "system" ? getSystemTheme() : mode;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (typeof window === "undefined") {
      return "system";
    }
    const stored = safeReadStorage(storageKey);
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
  });
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">(() =>
    typeof window === "undefined" ? "light" : getSystemTheme()
  );

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const refresh = () => {
      applyTheme(theme);
      setResolvedTheme(theme === "system" ? getSystemTheme() : theme);
    };
    refresh();
    media.addEventListener("change", refresh);
    return () => media.removeEventListener("change", refresh);
  }, [theme]);

  const setTheme = useCallback((nextTheme: ThemeMode) => {
    safeWriteStorage(storageKey, nextTheme);
    setThemeState(nextTheme);
  }, []);

  return useMemo(() => ({ theme, resolvedTheme, setTheme }), [theme, resolvedTheme, setTheme]);
}

export function initializeTheme() {
  const stored = safeReadStorage(storageKey);
  const theme: ThemeMode = stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
  applyTheme(theme);
}
