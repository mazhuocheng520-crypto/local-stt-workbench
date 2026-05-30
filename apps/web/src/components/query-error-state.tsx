import { AlertCircle, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toUserErrorMessage } from "@/lib/error-messages";
import { cn } from "@/lib/utils";

type RetryableQuery = {
  error?: unknown;
  isFetching?: boolean;
  refetch: () => unknown;
};

export function QueryErrorState({
  query,
  title,
  description,
  className,
}: {
  query: RetryableQuery;
  title: string;
  description?: string;
  className?: string;
}) {
  const message = query.error ? toUserErrorMessage(query.error) : description ?? "请稍后重试。";

  return (
    <div className={cn("rounded-lg border border-destructive/30 bg-destructive/5 p-5 text-sm", className)}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-medium text-destructive">
            <AlertCircle className="h-4 w-4" />
            {title}
          </div>
          <p className="mt-2 break-words leading-6 text-muted-foreground">{message}</p>
          {description && message !== description ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
          ) : null}
        </div>
        <Button type="button" variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
          重试
        </Button>
      </div>
    </div>
  );
}
