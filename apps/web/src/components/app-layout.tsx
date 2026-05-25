import { useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { BookOpen, FolderKanban, Home, Menu, Search, Settings, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Kbd, ModKey } from "@/components/kbd";
import { cn } from "@/lib/utils";

const navItems = [
  { label: "项目", to: "/app", icon: FolderKanban, exact: true },
  { label: "记忆", to: "/app/dictionaries", icon: BookOpen, exact: false },
  { label: "设置", to: "/app/settings", icon: Settings, exact: false },
] as const;

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const location = useLocation();

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-3 border-b border-border px-4">
        <Link to="/" className="flex min-w-0 items-center gap-3" onClick={onNavigate}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm">
            听
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-foreground">听课记</span>
            <span className="block truncate text-xs text-muted-foreground">本地版工作台</span>
          </span>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="工作区导航">
        <Link
          to="/"
          onClick={onNavigate}
          className="mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Home className="h-4 w-4" />
          Landing
        </Link>
        {navItems.map((item) => {
          const active = item.exact ? location.pathname === item.to : location.pathname.startsWith(item.to);
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-border p-3">
        <button
          type="button"
          className="flex w-full items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-accent"
          onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}
        >
          <span className="inline-flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            快速搜索
          </span>
          <span className="inline-flex items-center gap-1">
            <ModKey />
            <Kbd>K</Kbd>
          </span>
        </button>
        <ThemeSwitcher />
      </div>
    </div>
  );
}

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const isWorkbench = location.pathname.startsWith("/app/jobs/");
  const isWideWorkspace =
    isWorkbench ||
    location.pathname === "/app" ||
    location.pathname.startsWith("/app/projects/") ||
    location.pathname.startsWith("/app/dictionaries");

  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-border bg-card/95 backdrop-blur xl:block">
        <SidebarContent />
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 xl:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-background/80 backdrop-blur-sm"
            aria-label="关闭侧边栏"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-border bg-card shadow-xl">
            <div className="absolute right-3 top-3">
              <Button type="button" variant="ghost" size="icon" onClick={() => setSidebarOpen(false)} aria-label="关闭侧边栏">
                <X className="h-4 w-4" />
              </Button>
            </div>
            <SidebarContent onNavigate={() => setSidebarOpen(false)} />
          </aside>
        </div>
      )}

      <div className="xl:pl-64">
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur xl:hidden">
          <Button type="button" variant="ghost" size="icon" onClick={() => setSidebarOpen(true)} aria-label="打开侧边栏">
            <Menu className="h-5 w-5" />
          </Button>
          <Link to="/app" className="text-sm font-semibold">
            听课记
          </Link>
          <ThemeSwitcher compact />
        </div>
        <div
          className={cn(
            "min-h-screen w-full",
            isWorkbench ? "max-w-none px-0 py-0" : "mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
            !isWorkbench && (isWideWorkspace ? "max-w-screen-2xl" : "max-w-7xl")
          )}
        >
          <Outlet />
        </div>
      </div>
    </div>
  );
}
