import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Cloud,
  FileText,
  FolderOpen,
  LifeBuoy,
  ListChecks,
  Menu,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { OfflineBanner } from "@/components/offline-banner";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Kbd, ModKey } from "@/components/kbd";
import { listBatchJobs, listProjects, listRecentTranscriptJobs } from "@/lib/api";
import { useDisplayMode } from "@/lib/display-mode-core";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";

function openQuickSearch() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
}

function SidebarContent({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const location = useLocation();
  const displayMode = useDisplayMode();
  const projectsQuery = useQuery({ queryKey: ["projects", "sidebar"], queryFn: listProjects });
  const recentJobsQuery = useQuery({ queryKey: ["recent-jobs", "sidebar"], queryFn: listRecentTranscriptJobs });
  const projects = projectsQuery.data ?? [];
  const recentJobs = (recentJobsQuery.data ?? []).slice(0, 5);
  const showAdvancedNavigation =
    displayMode.mode !== "simple" ||
    location.pathname.startsWith("/app/batch-jobs") ||
    location.pathname.startsWith("/app/obsidian");

  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-16 items-center gap-3 border-b border-border px-4", collapsed && "justify-center px-2")}>
        <Link to="/app" className="flex min-w-0 items-center gap-3" onClick={onNavigate} title={t("app.name")}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground shadow-sm">
            听
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-foreground">{t("app.name")}</span>
              <span className="block truncate text-xs text-muted-foreground">{t("app.subtitle")}</span>
            </span>
          )}
        </Link>
      </div>

      <nav className={cn("flex-1 space-y-5 overflow-y-auto px-3 py-4", collapsed && "px-2")} aria-label={t("app.subtitle")}>
        <button
          type="button"
          className={cn(
            "flex w-full items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            collapsed && "justify-center px-2"
          )}
          onClick={openQuickSearch}
          title={t("nav.quickSearch")}
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <Search className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">{t("nav.quickSearch")}</span>}
          </span>
          {!collapsed && (
            <span className="inline-flex items-center gap-1 text-xs">
              <ModKey />
              <Kbd>K</Kbd>
            </span>
          )}
        </button>

        <Link
          to="/app/projects/new"
          onClick={onNavigate}
          title={t("nav.newProject")}
          className={cn(
            "flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90",
            collapsed && "justify-center px-2"
          )}
        >
          <Plus className="h-4 w-4" />
          {!collapsed && t("nav.newProject")}
        </Link>

        <SidebarSection collapsed={collapsed} icon={<FolderOpen className="h-4 w-4" />} title={t("nav.projects")}>
          {projectsQuery.isLoading ? (
            <LoadingSkeleton variant="list" className="border-0 bg-transparent shadow-none" />
          ) : projects.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{t("nav.noProjects")}</p>
          ) : (
            <div className="space-y-1">
              {projects.map((project) => {
                const active = location.pathname === `/app/projects/${project.id}`;
                return (
                  <Link
                    key={project.id}
                    to={`/app/projects/${project.id}`}
                    onClick={onNavigate}
                    className={cn(
                      "flex min-w-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
                      active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <FileText className="h-4 w-4 shrink-0" />
                    <span className="truncate">{project.name}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </SidebarSection>

        <SidebarSection collapsed={collapsed} icon={<Clock3 className="h-4 w-4" />} title={t("nav.recentJobs")}>
          {recentJobsQuery.isLoading ? (
            <LoadingSkeleton variant="list" className="border-0 bg-transparent shadow-none" />
          ) : recentJobs.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{t("nav.noRecentJobs")}</p>
          ) : (
            <div className="space-y-1">
              {recentJobs.map((job) => {
                const active = location.pathname === `/app/jobs/${job.id}`;
                return (
                  <Link
                    key={job.id}
                    to={`/app/jobs/${job.id}`}
                    onClick={onNavigate}
                    className={cn(
                      "block rounded-md px-3 py-2 text-sm transition-colors",
                      active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <span className="block truncate">{job.mediaName}</span>
                    <span className="block truncate text-xs text-muted-foreground">{job.projectName}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </SidebarSection>
      </nav>

      <div className={cn("space-y-2 border-t border-border p-3", collapsed && "px-2")}>
        <SidebarMenuLink
          collapsed={collapsed}
          active={location.pathname.startsWith("/app/settings") && location.hash !== "#errors"}
          to="/app/settings"
          onNavigate={onNavigate}
          title={t("nav.settings")}
          icon={<Settings className="h-4 w-4" />}
        />
        <SidebarMenuLink
          collapsed={collapsed}
          active={location.pathname.startsWith("/app/settings") && location.hash === "#errors"}
          to="/app/settings#errors"
          onNavigate={onNavigate}
          title="支持诊断"
          icon={<LifeBuoy className="h-4 w-4" />}
        />
        <SidebarMenuLink
          collapsed={collapsed}
          active={location.pathname.startsWith("/app/dictionaries")}
          to="/app/dictionaries"
          onNavigate={onNavigate}
          title={t("nav.memory")}
          icon={<BookOpen className="h-4 w-4" />}
        />
        {showAdvancedNavigation && (
          <>
            <SidebarMenuLink
              collapsed={collapsed}
              active={location.pathname.startsWith("/app/batch-jobs")}
              to="/app/batch-jobs"
              onNavigate={onNavigate}
              title={t("nav.batchJobs")}
              icon={<ListChecks className="h-4 w-4" />}
            />
            <SidebarMenuLink
              collapsed={collapsed}
              active={location.pathname.startsWith("/app/obsidian")}
              to="/app/obsidian"
              onNavigate={onNavigate}
              title={t("nav.obsidian")}
              icon={<Cloud className="h-4 w-4" />}
            />
          </>
        )}
        <LanguageSwitcher compact={collapsed} />
        <ThemeSwitcher compact={collapsed} />
      </div>
    </div>
  );
}

function SidebarMenuLink({
  collapsed,
  active,
  to,
  onNavigate,
  title,
  icon,
}: {
  collapsed: boolean;
  active: boolean;
  to: string;
  onNavigate?: () => void;
  title: string;
  icon: ReactNode;
}) {
  return (
    <Link
      to={to}
      onClick={onNavigate}
      title={title}
      className={cn(
        "flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors",
        active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
        collapsed && "justify-center px-2"
      )}
    >
      {icon}
      {!collapsed && title}
    </Link>
  );
}

function SidebarSection({
  collapsed,
  icon,
  title,
  children,
}: {
  collapsed: boolean;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  if (collapsed) {
    return (
      <div className="flex justify-center rounded-lg px-2 py-2 text-muted-foreground" title={title}>
        {icon}
      </div>
    );
  }

  return (
    <section>
      <div className="mb-2 flex items-center gap-2 px-3 text-xs font-medium text-muted-foreground">
        {icon}
        <span>{title}</span>
      </div>
      {children}
    </section>
  );
}

export function AppLayout() {
  const { t } = useTranslation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const isWorkbench = location.pathname.startsWith("/app/jobs/");
  const isWideWorkspace =
    isWorkbench ||
    location.pathname === "/app" ||
    location.pathname.startsWith("/app/projects/") ||
    location.pathname.startsWith("/app/dictionaries") ||
    location.pathname.startsWith("/app/batch-jobs") ||
    location.pathname.startsWith("/app/obsidian");
  const desktopSidebarWidth = desktopCollapsed ? "xl:pl-20" : "xl:pl-72";
  const batchJobsQuery = useQuery({
    queryKey: ["batch-jobs", "global-toast"],
    queryFn: listBatchJobs,
    refetchInterval: 2000,
  });
  const activeBatchJob = (batchJobsQuery.data ?? []).find((job) => job.status === "pending" || job.status === "running");

  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <OfflineBanner />
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden border-r border-border bg-card/95 backdrop-blur xl:block",
          desktopCollapsed ? "w-20" : "w-72"
        )}
      >
        <SidebarContent collapsed={desktopCollapsed} />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="absolute -right-5 top-20 h-10 w-10 rounded-full bg-background"
          onClick={() => setDesktopCollapsed((current) => !current)}
          aria-label={desktopCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
          title={desktopCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
        >
          {desktopCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </Button>
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 xl:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-background/80 backdrop-blur-sm"
            aria-label={t("nav.closeSidebar")}
            title={t("nav.closeSidebar")}
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-border bg-card shadow-xl">
            <div className="absolute right-3 top-3">
              <Button type="button" variant="ghost" size="icon" onClick={() => setSidebarOpen(false)} aria-label={t("nav.closeSidebar")} title={t("nav.closeSidebar")}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <SidebarContent onNavigate={() => setSidebarOpen(false)} />
          </aside>
        </div>
      )}

      <div className={desktopSidebarWidth}>
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur xl:hidden">
          <Button type="button" variant="ghost" size="icon" onClick={() => setSidebarOpen(true)} aria-label={t("nav.openSidebar")} title={t("nav.openSidebar")}>
            <Menu className="h-5 w-5" />
          </Button>
          <Link to="/app" className="text-sm font-semibold">
            {t("app.name")}
          </Link>
          <div className="flex items-center gap-1">
            <LanguageSwitcher compact />
            <ThemeSwitcher compact />
          </div>
        </div>
        <main
          ref={mainRef}
          tabIndex={-1}
          className={cn(
            "min-h-screen w-full outline-none",
            isWorkbench ? "max-w-none px-0 py-0" : "mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
            !isWorkbench && (isWideWorkspace ? "max-w-screen-2xl" : "max-w-7xl")
          )}
        >
          <Outlet />
          {activeBatchJob && (
            <Link
              to="/app/batch-jobs"
              className="fixed bottom-4 right-4 z-50 rounded-lg border bg-card px-4 py-3 text-sm shadow-lg hover:bg-accent"
            >
              <span className="block font-medium">
                {t("status.batchRunning", { done: activeBatchJob.done + activeBatchJob.failed, total: activeBatchJob.total })}
              </span>
              <span className="mt-1 block text-sm text-muted-foreground">{t("status.batchHint")}</span>
            </Link>
          )}
        </main>
      </div>
    </div>
  );
}
