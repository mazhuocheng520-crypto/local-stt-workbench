import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  BookOpen,
  Brain,
  Cloud,
  FileText,
  FolderPlus,
  LifeBuoy,
  ListChecks,
  Loader2,
  Moon,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/kbd";
import { apiUrl } from "@/lib/api";
import { useTheme } from "@/lib/use-theme";
import { cn } from "@/lib/utils";

type SearchResult = {
  id: string;
  name: string;
  description?: string | null;
  projectName?: string | null;
  type: "project" | "transcript" | "revision" | "dictionary" | "reference" | "memory";
  href: string;
};

type SearchResponse = {
  projects?: SearchResult[];
  transcripts?: SearchResult[];
  revisions?: SearchResult[];
  dictionaries?: SearchResult[];
  references?: SearchResult[];
  memories?: SearchResult[];
};

type CommandItem = {
  id: string;
  title: string;
  description?: string | null;
  group: string;
  icon: ReactNode;
  onSelect: () => void;
};

function normalizeHref(href: string) {
  if (href.startsWith("/app/")) {
    return href;
  }
  if (href === "/projects/new") {
    return "/app/projects/new";
  }
  if (href.startsWith("/projects/")) {
    return href.replace("/projects/", "/app/projects/");
  }
  if (href === "/dictionaries") {
    return "/app/dictionaries";
  }
  if (href.startsWith("/dictionaries/")) {
    return href.replace("/dictionaries/", "/app/dictionaries/");
  }
  if (href === "/settings") {
    return "/app/settings";
  }
  if (href === "/obsidian") {
    return "/app/obsidian";
  }
  if (href.startsWith("/jobs/")) {
    return href.replace("/jobs/", "/app/jobs/");
  }
  return href;
}

function resultIcon(type: SearchResult["type"]) {
  if (type === "project") {
    return <FolderPlus className="h-4 w-4" />;
  }
  if (type === "dictionary") {
    return <BookOpen className="h-4 w-4" />;
  }
  if (type === "reference") {
    return <Brain className="h-4 w-4" />;
  }
  if (type === "memory") {
    return <Sparkles className="h-4 w-4" />;
  }
  return <FileText className="h-4 w-4" />;
}

function resultGroup(type: SearchResult["type"]) {
  if (type === "project") return "项目";
  if (type === "dictionary") return "词典";
  if (type === "reference") return "参考资料";
  if (type === "memory") return "个人记忆";
  if (type === "revision") return "AI 整理";
  return "转写";
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const abortController = new AbortController();
    const timer = window.setTimeout(async () => {
      if (trimmed.length < 2) {
        setResults(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const response = await fetch(apiUrl(`/api/search?q=${encodeURIComponent(trimmed)}&limit=8`), {
          signal: abortController.signal,
        });
        if (!response.ok) {
          setResults(null);
          return;
        }
        setResults((await response.json()) as SearchResponse);
        setSelectedIndex(0);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setResults(null);
      } finally {
        if (!abortController.signal.aborted) {
          setLoading(false);
        }
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      abortController.abort();
    };
  }, [open, query]);

  const close = () => {
    setQuery("");
    setResults(null);
    setSelectedIndex(0);
    onClose();
  };

  const items = useMemo<CommandItem[]>(() => {
    const quickActions: CommandItem[] = [
      {
        id: "new-project",
        title: "新建项目",
        description: "创建一组课程、访谈或会议录音",
        group: "操作",
        icon: <FolderPlus className="h-4 w-4" />,
        onSelect: () => navigate("/app/projects/new"),
      },
      {
        id: "dictionaries",
        title: "打开记忆中心",
        description: "维护通用词汇、参考资料、错词本和个人记忆",
        group: "操作",
        icon: <BookOpen className="h-4 w-4" />,
        onSelect: () => navigate("/app/dictionaries"),
      },
      {
        id: "obsidian",
        title: "打开 Obsidian 同步",
        description: "配置笔记本文件夹 (Vault) 和笔记格式 (.md) 同步",
        group: "操作",
        icon: <Cloud className="h-4 w-4" />,
        onSelect: () => navigate("/app/obsidian"),
      },
      {
        id: "settings",
        title: "打开设置",
        description: "配置语音识别、火山云盘、AI 服务和主题",
        group: "操作",
        icon: <Settings className="h-4 w-4" />,
        onSelect: () => navigate("/app/settings"),
      },
      {
        id: "setup",
        title: "打开首次配置",
        description: "按配置、建项目、上传、转写 4 步跑通第一次使用",
        group: "操作",
        icon: <ListChecks className="h-4 w-4" />,
        onSelect: () => navigate("/app#setup"),
      },
      {
        id: "support-diagnostics",
        title: "打开支持诊断",
        description: "下载诊断包、查看最近错误并发给维护者",
        group: "操作",
        icon: <LifeBuoy className="h-4 w-4" />,
        onSelect: () => navigate("/app/settings#errors"),
      },
      {
        id: "theme",
        title: theme === "dark" ? "切换到浅色模式" : "切换到深色模式",
        description: "也可以在侧边栏底部切换主题",
        group: "操作",
        icon: theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
        onSelect: () => setTheme(theme === "dark" ? "light" : "dark"),
      },
    ];

    const resultItems: CommandItem[] = [
      ...(results?.projects ?? []),
      ...(results?.transcripts ?? []),
      ...(results?.revisions ?? []),
      ...(results?.dictionaries ?? []),
      ...(results?.references ?? []),
      ...(results?.memories ?? []),
    ].map((result) => ({
      id: `${result.type}-${result.id}`,
      title: result.name,
      description: result.description ?? result.projectName,
      group: resultGroup(result.type),
      icon: resultIcon(result.type),
      onSelect: () => navigate(normalizeHref(result.href)),
    }));

    if (query.trim().length < 2) {
      return quickActions;
    }
    return [...resultItems, ...quickActions];
  }, [navigate, query, results, setTheme, theme]);

  const runSelected = () => {
    const item = items[selectedIndex];
    if (!item) return;
    item.onSelect();
    close();
  };

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0 bg-black/35 backdrop-blur-sm" aria-label="关闭命令面板" onClick={close} />
      <div className="relative z-10 w-full max-w-2xl animate-scale-in overflow-hidden rounded-2xl border border-border bg-background shadow-xl">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSelectedIndex((index) => Math.min(index + 1, Math.max(0, items.length - 1)));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setSelectedIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === "Enter") {
                event.preventDefault();
                runSelected();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              }
            }}
            placeholder="搜索项目、转写、AI 整理、词典词、参考资料或个人记忆..."
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <Kbd>Esc</Kbd>}
          <Button type="button" variant="ghost" size="icon" onClick={close} aria-label="关闭命令面板" title="关闭命令面板">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="max-h-[430px] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-muted-foreground">没有找到匹配结果</div>
          ) : (
            items.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => {
                  item.onSelect();
                  close();
                }}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors",
                  index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted/70"
                )}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.title}</span>
                  {item.description && <span className="block truncate text-xs text-muted-foreground">{item.description}</span>}
                </span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
