import type { PropsWithChildren } from "react";
import { CheckCircle2, CircleAlert, CircleDot, CircleX, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

const toneClass: Record<StatusTone, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300",
  warning: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300",
  danger: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300",
  info: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/70 dark:bg-sky-950/50 dark:text-sky-300",
  neutral: "border-border bg-muted text-muted-foreground",
};

const iconMap = {
  success: CheckCircle2,
  warning: CircleAlert,
  danger: CircleX,
  info: Loader2,
  neutral: CircleDot,
};

export function StatusPill({
  tone = "neutral",
  children,
  className,
  spinning,
}: PropsWithChildren<{ tone?: StatusTone; className?: string; spinning?: boolean }>) {
  const Icon = iconMap[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
        toneClass[tone],
        className
      )}
    >
      <Icon className={cn("h-3.5 w-3.5", (spinning || tone === "info") && "animate-spin")} />
      {children}
    </span>
  );
}
