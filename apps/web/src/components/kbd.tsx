import type { PropsWithChildren } from "react";
import { cn } from "@/lib/utils";

export function Kbd({ children, className }: PropsWithChildren<{ className?: string }>) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1.5 font-mono text-[11px] font-medium text-muted-foreground shadow-sm",
        className
      )}
    >
      {children}
    </kbd>
  );
}

export function ModKey() {
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>;
}
