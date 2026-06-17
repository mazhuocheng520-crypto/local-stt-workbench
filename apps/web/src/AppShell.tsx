import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Outlet, Route, Routes, useParams } from "react-router-dom";
import { ErrorBoundary } from "./ErrorBoundary";
import { CommandPalette } from "./components/command-palette";
import { AuditHistory } from "./components/AuditHistory";
import { AppLayout } from "./components/app-layout";

const LandingPage = lazy(() => import("./pages/landing").then((module) => ({ default: module.LandingPage })));
const ProjectListPage = lazy(() => import("./pages/project-list").then((module) => ({ default: module.ProjectListPage })));
const NewProjectPage = lazy(() => import("./pages/new-project").then((module) => ({ default: module.NewProjectPage })));
const ProjectDetailPage = lazy(() => import("./pages/project-detail").then((module) => ({ default: module.ProjectDetailPage })));
const DictionaryListPage = lazy(() => import("./pages/dictionary-list").then((module) => ({ default: module.DictionaryListPage })));
const NewDictionaryPage = lazy(() => import("./pages/new-dictionary").then((module) => ({ default: module.NewDictionaryPage })));
const DictionaryDetailPage = lazy(() => import("./pages/dictionary-detail").then((module) => ({ default: module.DictionaryDetailPage })));
const SettingsPage = lazy(() => import("./pages/settings").then((module) => ({ default: module.SettingsPage })));
const JobPage = lazy(() => import("./pages/job").then((module) => ({ default: module.JobPage })));
const JobWorkspacePage = lazy(() => import("./pages/job-workspace").then((module) => ({ default: module.JobWorkspacePage })));
const HighlightsPage = lazy(() => import("./pages/highlights").then((module) => ({ default: module.HighlightsPage })));
const BatchJobsPage = lazy(() => import("./pages/batch-jobs").then((module) => ({ default: module.BatchJobsPage })));
const ObsidianPage = lazy(() => import("./pages/obsidian").then((module) => ({ default: module.ObsidianPage })));
const TrashPage = lazy(() => import("./pages/trash").then((module) => ({ default: module.TrashPage })));
const NotFoundPage = lazy(() => import("./pages/not-found").then((module) => ({ default: module.NotFoundPage })));

function PageFallback() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <div className="text-center animate-fade-in">
        <div className="flex justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-slate-200 border-t-slate-900" />
        </div>
        <p className="mt-4 text-sm text-slate-600 dark:text-zinc-400">正在加载页面...</p>
      </div>
    </main>
  );
}

function LegacyProjectRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/app/projects/${id}`} replace />;
}

function LegacyDictionaryRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/app/dictionaries/${id}`} replace />;
}

function LegacyJobRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/app/jobs/${id}`} replace />;
}

export default function AppShell() {
  const [commandOpen, setCommandOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommandOpen(true);
      }
      if (e.key === "Escape") {
        setCommandOpen(false);
        setHistoryOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    const handleOpenHistory = () => setHistoryOpen(true);
    window.addEventListener("open-history", handleOpenHistory);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("open-history", handleOpenHistory);
    };
  }, []);

  return (
    <ErrorBoundary>
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} />
      <AuditHistory open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/app" element={<AppLayout />}>
            <Route index element={<ProjectListPage />} />
            <Route path="projects/new" element={<NewProjectPage />} />
            <Route path="projects/:id" element={<ProjectDetailPage />} />
            <Route path="dictionaries" element={<DictionaryListPage />} />
            <Route path="dictionaries/new" element={<NewDictionaryPage />} />
            <Route path="dictionaries/:id" element={<DictionaryDetailPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="jobs/:id" element={<Outlet />}>
              <Route index element={<JobWorkspacePage />} />
              <Route path="v2" element={<JobWorkspacePage />} />
              <Route path="legacy" element={<JobPage />} />
              <Route path="highlights" element={<HighlightsPage />} />
            </Route>
            <Route path="batch-jobs" element={<BatchJobsPage />} />
            <Route path="obsidian" element={<ObsidianPage />} />
            <Route path="trash" element={<TrashPage />} />
          </Route>
          <Route path="/projects/new" element={<Navigate to="/app/projects/new" replace />} />
          <Route path="/projects/:id" element={<LegacyProjectRedirect />} />
          <Route path="/dictionaries" element={<Navigate to="/app/dictionaries" replace />} />
          <Route path="/dictionaries/new" element={<Navigate to="/app/dictionaries/new" replace />} />
          <Route path="/dictionaries/:id" element={<LegacyDictionaryRedirect />} />
          <Route path="/settings" element={<Navigate to="/app/settings" replace />} />
          <Route path="/jobs/:id" element={<LegacyJobRedirect />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
