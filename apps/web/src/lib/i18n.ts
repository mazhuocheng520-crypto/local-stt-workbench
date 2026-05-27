import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import enUS from "@/locales/en-US.json";
import zhCN from "@/locales/zh-CN.json";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";

export const languageStorageKey = "language";
export const supportedLanguages = ["zh-CN", "en-US"] as const;
export type SupportedLanguage = (typeof supportedLanguages)[number];

function normalizeLanguage(value: string | null | undefined): SupportedLanguage {
  return value === "en-US" ? "en-US" : "zh-CN";
}

export function getInitialLanguage(): SupportedLanguage {
  const browserLanguage = typeof window === "undefined" ? null : window.navigator.language;
  return normalizeLanguage(safeReadStorage(languageStorageKey) ?? browserLanguage);
}

void i18n.use(initReactI18next).init({
  resources: {
    "zh-CN": { translation: zhCN },
    "en-US": { translation: enUS },
  },
  lng: getInitialLanguage(),
  fallbackLng: "zh-CN",
  interpolation: {
    escapeValue: false,
  },
  returnEmptyString: false,
  parseMissingKeyHandler: (key) => key,
});

export function persistLanguage(language: SupportedLanguage) {
  safeWriteStorage(languageStorageKey, language);
}

export default i18n;
