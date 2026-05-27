import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import AppShell from "./AppShell";
import { ToastProvider } from "./components/toast";
import { DisplayModeProvider } from "./lib/display-mode";
import { initializeDisplayPreferences } from "./lib/display-preferences";
import { installGlobalErrorReporting } from "./lib/error-reporting";
import { initializeTheme } from "./lib/use-theme";
import "./lib/i18n";
import "./index.css";

const queryClient = new QueryClient();

initializeTheme();
initializeDisplayPreferences();
installGlobalErrorReporting();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <DisplayModeProvider>
          <BrowserRouter>
            <AppShell />
          </BrowserRouter>
        </DisplayModeProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>
);
