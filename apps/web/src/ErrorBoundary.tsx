import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "./lib/error-reporting";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientError(error, { componentStack: info.componentStack }, "react_error_boundary");
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
          <div className="w-full max-w-md rounded-2xl border border-red-100 bg-white p-8 text-center shadow-lg">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-50">
              <svg className="h-7 w-7 text-red-500" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75A9 9 0 1118 15.75M9.75 4.5a9 9 0 00-9 9m9 9a9 9 0 01-9-9" />
              </svg>
            </div>
            <h2 className="mt-5 text-xl font-semibold text-slate-900">页面出错了</h2>
            <p className="mt-2 text-sm text-slate-600">
              抱歉，页面遇到了一些问题。你可以尝试刷新页面。
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-11 rounded-lg bg-slate-900 px-5 py-2.5 text-base font-medium text-white shadow-sm transition-all hover:bg-slate-800 hover:shadow-md"
              >
                刷新页面
              </button>
              <button
                type="button"
                onClick={() => (window.location.href = "/")}
                className="min-h-11 rounded-lg border border-slate-300 px-5 py-2.5 text-base font-medium text-slate-700 transition-all hover:bg-slate-50"
              >
                返回首页
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
