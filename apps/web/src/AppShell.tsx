import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "./ErrorBoundary";
import { SearchDialog } from "./components/SearchDialog";
import { AuditHistory } from "./components/AuditHistory";

const ProjectListPage = lazy(() => import("./pages/project-list").then((module) => ({ default: module.ProjectListPage })));
const NewProjectPage = lazy(() => import("./pages/new-project").then((module) => ({ default: module.NewProjectPage })));
const ProjectDetailPage = lazy(() => import("./pages/project-detail").then((module) => ({ default: module.ProjectDetailPage })));
const DictionaryListPage = lazy(() => import("./pages/dictionary-list").then((module) => ({ default: module.DictionaryListPage })));
const NewDictionaryPage = lazy(() => import("./pages/new-dictionary").then((module) => ({ default: module.NewDictionaryPage })));
const DictionaryDetailPage = lazy(() => import("./pages/dictionary-detail").then((module) => ({ default: module.DictionaryDetailPage })));
const SettingsPage = lazy(() => import("./pages/settings").then((module) => ({ default: module.SettingsPage })));
const JobPage = lazy(() => import("./pages/job").then((module) => ({ default: module.JobPage })));

function PageFallback() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <div className="text-center animate-fade-in">
        <div className="flex justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-slate-200 border-t-slate-900" />
        </div>
        <p className="mt-4 text-sm text-slate-600">正在加载页面...</p>
      </div>
    </main>
  );
}

export default function AppShell() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === "Escape") {
        setSearchOpen(false);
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
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
      <AuditHistory open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<ProjectListPage />} />
          <Route path="/projects/new" element={<NewProjectPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/dictionaries" element={<DictionaryListPage />} />
          <Route path="/dictionaries/new" element={<NewDictionaryPage />} />
          <Route path="/dictionaries/:id" element={<DictionaryDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/jobs/:id" element={<JobPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
