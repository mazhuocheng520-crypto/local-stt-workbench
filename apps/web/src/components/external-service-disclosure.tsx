import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { buildExternalServiceDisclosure, type ExternalServiceDisclosureKind } from "./external-service-disclosure-copy";

export function ExternalServiceDisclosure({
  kind,
  className,
  compact = false,
}: {
  kind: ExternalServiceDisclosureKind;
  className?: string;
  compact?: boolean;
}) {
  const copy = buildExternalServiceDisclosure(kind);

  return (
    <aside
      className={cn(
        "rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-left text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-100",
        className
      )}
    >
      <div className="flex items-start gap-2">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-medium">{copy.title}</p>
          {!compact && <p className="mt-1 text-amber-900/85 dark:text-amber-100/80">{copy.lead}</p>}
          <ul className="mt-2 space-y-1">
            {copy.items.map((item) => (
              <li key={item} className="flex gap-2">
                <span aria-hidden="true">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </aside>
  );
}
