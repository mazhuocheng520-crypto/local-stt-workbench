import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type HelpHintProps = {
  children: ReactNode;
  className?: string;
  label?: string;
};

export function HelpHint({ children, className, label = "查看帮助" }: HelpHintProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      setOpen((current) => !current);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <span
      className={cn("relative inline-flex align-middle", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <span
        role="button"
        tabIndex={0}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        title={label}
        className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border bg-background text-sm font-semibold text-muted-foreground shadow-sm transition hover:border-primary/50 hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary/40"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onKeyDown={handleKeyDown}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
      </span>
      {open ? (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute left-1/2 top-full z-50 mt-2 w-72 -translate-x-1/2 rounded-lg border border-border bg-popover px-3 py-2 text-left text-sm leading-6 text-popover-foreground shadow-lg"
        >
          {children}
        </span>
      ) : null}
    </span>
  );
}
