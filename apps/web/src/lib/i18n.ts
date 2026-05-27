import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import enUS from "@/locales/en-US.json";
import zhCN from "@/locales/zh-CN.json";

export const languageStorageKey = "language";
export const supportedLanguages = ["zh-CN", "en-US"] as const;
export type SupportedLanguage = (typeof supportedLanguages)[number];

function normalizeLanguage(value: string | null | undefined): SupportedLanguage {
  return value === "en-US" ? "en-US" : "zh-CN";
}

export function getInitialLanguage(): SupportedLanguage {
  return normalizeLanguage(window.localStorage.getItem(languageStorageKey) ?? window.navigator.language);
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
  window.localStorage.setItem(languageStorageKey, language);
}

export default i18n;
