import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme, type ThemeMode } from "@/lib/use-theme";

const nextTheme: Record<ThemeMode, ThemeMode> = {
  system: "light",
  light: "dark",
  dark: "system",
};

const themeLabel: Record<ThemeMode, string> = {
  system: "跟随系统",
  light: "浅色模式",
  dark: "深色模式",
};

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const label = `当前：${themeLabel[theme]}。点击切换。`;

  return (
    <Button
      type="button"
      variant="ghost"
      size={compact ? "icon" : "sm"}
      onClick={() => setTheme(nextTheme[theme])}
      aria-label={label}
      title={label}
      className={compact ? "text-muted-foreground" : "justify-start text-muted-foreground"}
    >
      <Icon className="h-4 w-4" />
      {!compact && <span>{themeLabel[theme]}</span>}
    </Button>
  );
}
