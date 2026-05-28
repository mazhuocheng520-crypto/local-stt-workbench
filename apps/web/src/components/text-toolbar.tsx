/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Copy, Eraser, Maximize2, Minimize2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { safeReadStorage, safeWriteStorage } from "@/lib/safe-storage";

const fontSizes = [12, 14, 16, 18, 20, 24] as const;
const lineHeights = [1.4, 1.6, 1.8, 2] as const;

type TextToolbarContextValue = {
  fontSize: number;
  lineHeight: number;
  plainText: boolean;
  fullscreen: boolean;
  searchOpen: boolean;
  searchQuery: string;
  decreaseFontSize: () => void;
  increaseFontSize: () => void;
  setLineHeight: (value: number) => void;
  togglePlainText: () => void;
  toggleFullscreen: () => void;
  setSearchOpen: (value: boolean) => void;
  setSearchQuery: (value: string) => void;
};

const TextToolbarContext = createContext<TextToolbarContextValue | null>(null);

export function TextToolbarProvider({ children }: { children: ReactNode }) {
  const [fontSize, setFontSize] = useState(() => readNumberPreference("workbench.aiText.fontSize", 16, fontSizes));
  const [lineHeight, setLineHeightState] = useState(() => readNumberPreference("workbench.aiText.lineHeight", 1.8, lineHeights));
  const [plainText, setPlainText] = useState(() => safeReadStorage("workbench.aiText.plainText") === "true");
  const [fullscreen, setFullscreen] = useState(() => safeReadStorage("workbench.aiText.fullscreen") === "true");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    safeWriteStorage("workbench.aiText.fontSize", String(fontSize));
  }, [fontSize]);

  useEffect(() => {
    safeWriteStorage("workbench.aiText.lineHeight", String(lineHeight));
  }, [lineHeight]);

  useEffect(() => {
    safeWriteStorage("workbench.aiText.plainText", String(plainText));
  }, [plainText]);

  useEffect(() => {
    safeWriteStorage("workbench.aiText.fullscreen", String(fullscreen));
  }, [fullscreen]);

  const value = useMemo<TextToolbarContextValue>(
    () => ({
      fontSize,
      lineHeight,
      plainText,
      fullscreen,
      searchOpen,
      searchQuery,
      decreaseFontSize: () => setFontSize((current) => fontSizes[Math.max(0, fontSizes.indexOf(current as (typeof fontSizes)[number]) - 1)] ?? 12),
      increaseFontSize: () =>
        setFontSize((current) => fontSizes[Math.min(fontSizes.length - 1, fontSizes.indexOf(current as (typeof fontSizes)[number]) + 1)] ?? 24),
      setLineHeight: (next) => setLineHeightState(lineHeights.includes(next as (typeof lineHeights)[number]) ? next : 1.8),
      togglePlainText: () => setPlainText((current) => !current),
      toggleFullscreen: () => setFullscreen((current) => !current),
      setSearchOpen,
      setSearchQuery,
    }),
    [fontSize, fullscreen, lineHeight, plainText, searchOpen, searchQuery]
  );

  return <TextToolbarContext.Provider value={value}>{children}</TextToolbarContext.Provider>;
}

export function useTextToolbar() {
  const value = useContext(TextToolbarContext);
  if (!value) {
    throw new Error("useTextToolbar must be used within TextToolbarProvider");
  }
  return value;
}

export function TextToolbarFrame({ children, className }: { children: ReactNode; className?: string }) {
  const { fullscreen } = useTextToolbar();
  return (
    <section
      className={cn(
        "min-w-0 rounded-lg border bg-card",
        fullscreen && "fixed inset-3 z-50 flex flex-col overflow-hidden bg-background shadow-2xl",
        className
      )}
    >
      {children}
    </section>
  );
}

export function TextToolbar({
  text,
  onMessage,
}: {
  text: string;
  onMessage?: (message: string, tone?: "success" | "error" | "info") => void;
}) {
  const toolbar = useTextToolbar();
  const stats = countTextStats(toolbar.plainText ? stripMarkdownFormatting(text) : text);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        toolbar.setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toolbar]);

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(toolbar.plainText ? stripMarkdownFormatting(text) : text);
      onMessage?.("已复制整理结果", "success");
    } catch {
      onMessage?.("复制失败，请手动选择文本复制", "error");
    }
  };

  return (
    <div className="border-b bg-muted/20 px-4 py-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs text-muted-foreground">文字工具：</span>
        <Button type="button" variant="outline" size="sm" onClick={toolbar.decreaseFontSize} title="减小字体">
          A-
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={toolbar.increaseFontSize} title="增大字体">
          A+
        </Button>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          行距
          <select
            className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
            value={toolbar.lineHeight}
            onChange={(event) => toolbar.setLineHeight(Number(event.target.value))}
          >
            {lineHeights.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <Button type="button" variant="outline" size="sm" onClick={copyText} title="复制全部整理结果">
          <Copy className="mr-1 h-4 w-4" />
          复制
        </Button>
        <Button type="button" variant={toolbar.plainText ? "default" : "outline"} size="sm" onClick={toolbar.togglePlainText} title="切换纯文本显示">
          <Eraser className="mr-1 h-4 w-4" />
          清除格式
        </Button>
        <Button type="button" variant={toolbar.searchOpen ? "default" : "outline"} size="sm" onClick={() => toolbar.setSearchOpen(!toolbar.searchOpen)} title="查找整理结果">
          <Search className="mr-1 h-4 w-4" />
          查找
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={toolbar.toggleFullscreen} title={toolbar.fullscreen ? "退出全屏" : "全屏阅读"}>
          {toolbar.fullscreen ? <Minimize2 className="mr-1 h-4 w-4" /> : <Maximize2 className="mr-1 h-4 w-4" />}
          全屏
        </Button>
        <span className="text-xs text-muted-foreground">
          字数：{stats.total} · 中文 {stats.chinese} · 英文 {stats.englishWords}
        </span>
      </div>
      {toolbar.searchOpen && (
        <div className="mt-2 flex max-w-sm items-center gap-2">
          <input
            autoFocus
            className="h-9 flex-1 rounded-md border bg-background px-3 text-sm"
            placeholder="查找整理结果"
            value={toolbar.searchQuery}
            onChange={(event) => toolbar.setSearchQuery(event.target.value)}
          />
          <Button type="button" variant="ghost" size="sm" onClick={() => toolbar.setSearchQuery("")}>
            清空
          </Button>
        </div>
      )}
    </div>
  );
}

export function countTextStats(text: string) {
  const normalized = stripMarkdownFormatting(text);
  const chinese = (normalized.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const englishWords = (normalized.match(/[A-Za-z]+(?:['-][A-Za-z]+)?/g) ?? []).length;
  const total = normalized.replace(/\s/g, "").length;
  return { total, chinese, englishWords };
}

export function stripMarkdownFormatting(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, (match) => match.replace(/```[a-z]*|```/gi, ""))
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/(^|\s)[*_~#>`-]+/gm, "$1")
    .replace(/[*_~]+/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readNumberPreference<T extends readonly number[]>(key: string, fallback: number, allowed: T) {
  const value = Number(safeReadStorage(key));
  return allowed.includes(value as T[number]) ? value : fallback;
}
