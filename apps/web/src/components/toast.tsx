import { useCallback, useMemo, useEffect, useRef, useState, type PropsWithChildren } from "react";
import { CircleAlert, CircleCheck, CircleX, Info, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToastContext, type ToastInput, type ToastTone } from "@/lib/toast";
import { cn } from "@/lib/utils";

type ToastItem = ToastInput & {
  id: string;
  tone: ToastTone;
};

const toneClass: Record<ToastTone, string> = {
  info: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/70 dark:bg-sky-950 dark:text-sky-100",
  success: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950 dark:text-emerald-100",
  warning: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950 dark:text-amber-100",
  error: "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/70 dark:bg-rose-950 dark:text-rose-100",
};

const iconMap = {
  info: Info,
  success: CircleCheck,
  warning: CircleAlert,
  error: CircleX,
};

function defaultDuration(tone: ToastTone) {
  return tone === "warning" || tone === "error" ? 12000 : 8000;
}

export function ToastProvider({ children }: PropsWithChildren) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [comfortableToast, setComfortableToast] = useState(false);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      const tone = input.tone ?? "info";
      const id = crypto.randomUUID();
      const item: ToastItem = { ...input, id, tone };
      setItems((current) => [...current.slice(-3), item]);
      const timer = window.setTimeout(() => dismiss(id), input.durationMs ?? defaultDuration(tone));
      timers.current.set(id, timer);
      return id;
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      for (const timer of activeTimers.values()) {
        window.clearTimeout(timer);
      }
      activeTimers.clear();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const fontScale = root.style.getPropertyValue("--font-scale").trim() || "1";
      setComfortableToast(root.classList.contains("high-contrast-text") || fontScale !== "1");
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
    return () => observer.disconnect();
  }, []);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className={cn(
          "fixed z-[80] flex flex-col gap-2",
          comfortableToast
            ? "left-1/2 top-5 w-[min(520px,calc(100vw-32px))] -translate-x-1/2"
            : "bottom-5 right-5 w-[min(360px,calc(100vw-32px))]"
        )}
        role="status"
        aria-live="polite"
      >
        {items.map((item) => {
          const Icon = iconMap[item.tone];
          return (
            <div
              key={item.id}
              role={item.tone === "error" ? "alert" : "status"}
              className={cn("animate-scale-in rounded-xl border p-4 shadow-xl backdrop-blur", toneClass[item.tone])}
            >
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  {item.title && <p className="text-base font-semibold">{item.title}</p>}
                  <p className="text-base leading-6">{item.message}</p>
                  {item.technicalDetails && (
                    <details className="mt-2 text-sm leading-5">
                      <summary className="cursor-pointer font-medium">查看技术详情</summary>
                      <pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap rounded-md bg-black/5 p-2 font-mono text-sm dark:bg-white/10">
                        {item.technicalDetails}
                      </pre>
                    </details>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 hover:bg-black/5 dark:hover:bg-white/10"
                  onClick={() => dismiss(item.id)}
                  aria-label="关闭通知"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
