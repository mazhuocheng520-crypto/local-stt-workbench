import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { persistLanguage, type SupportedLanguage } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { i18n, t } = useTranslation();
  const current = i18n.resolvedLanguage === "en-US" ? "en-US" : "zh-CN";
  const next: SupportedLanguage = current === "zh-CN" ? "en-US" : "zh-CN";
  const nextLabel = next === "zh-CN" ? t("language.zh") : t("language.en");

  const switchLanguage = () => {
    persistLanguage(next);
    void i18n.changeLanguage(next);
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size={compact ? "icon" : "sm"}
      className={cn(!compact && "w-full justify-start")}
      onClick={switchLanguage}
      aria-label={`${t("language.label")}：${nextLabel}`}
      title={`${t("language.label")}：${nextLabel}`}
    >
      <Languages className="h-4 w-4" />
      {!compact && <span>{nextLabel}</span>}
    </Button>
  );
}
