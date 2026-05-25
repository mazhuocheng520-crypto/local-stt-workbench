import { createErrorReport } from "./api";

let installed = false;

export function reportClientError(error: unknown, context?: Record<string, unknown>, userAction?: string) {
  const normalized = normalizeError(error);
  void createErrorReport({
    source: "web",
    message: normalized.message,
    stack: normalized.stack,
    context: {
      path: window.location.pathname,
      ...context,
    },
    userAction,
  }).catch(() => {
    // 错误上报不能反过来打断用户当前操作。
  });
}

export function installGlobalErrorReporting() {
  if (installed) {
    return;
  }
  installed = true;

  window.addEventListener("error", (event) => {
    reportClientError(event.error ?? event.message, { filename: event.filename, lineno: event.lineno, colno: event.colno }, "window.error");
  });

  window.addEventListener("unhandledrejection", (event) => {
    reportClientError(event.reason, undefined, "unhandledrejection");
  });
}

function normalizeError(error: unknown) {
  if (error instanceof Error) {
    return {
      message: error.message || "前端错误",
      stack: error.stack ?? null,
    };
  }
  if (typeof error === "string") {
    return { message: error, stack: null };
  }
  return { message: "前端错误", stack: null };
}
