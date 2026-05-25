import type { PropsWithChildren } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/theme-switcher";

export function MarketingLayout({ children }: PropsWithChildren) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm">
              听
            </span>
            <span className="font-semibold">听课记 · 本地版</span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#product" className="hover:text-foreground hover:underline">
              产品
            </a>
            <a href="#flow" className="hover:text-foreground hover:underline">
              流程
            </a>
            <Link to="/app" className="hover:text-foreground hover:underline">
              工作台
            </Link>
            <a href="https://github.com/" target="_blank" rel="noreferrer" className="hover:text-foreground hover:underline">
              GitHub
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeSwitcher compact />
            <Button asChild size="sm">
              <Link to="/app">
                进入工作台
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </header>
      {children}
      <footer className="border-t border-border px-4 py-8 text-sm text-muted-foreground sm:px-6 lg:px-8">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 听课记 · 本地版</p>
          <div className="flex gap-4">
            <Link to="/app" className="hover:text-foreground hover:underline">
              工作台
            </Link>
            <a href="/README.md" className="hover:text-foreground hover:underline">
              README
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
