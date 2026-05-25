import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed bg-card px-6 py-12 text-center shadow-sm",
        className
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-xl border bg-muted text-muted-foreground">{icon}</div>
      <h2 className="mt-5 text-lg font-semibold tracking-normal text-foreground">{title}</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">{description}</p>
      {(action || secondaryAction) && (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {action}
          {secondaryAction && (
            <Button asChild variant="outline">
              {secondaryAction}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
