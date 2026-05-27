import { Check, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";

interface BatchActionBarProps {
  selectedCount: number;
  onClear: () => void;
  onDelete: () => void;
  deleting?: boolean;
}

export function BatchActionBar({ selectedCount, onClear, onDelete, deleting }: BatchActionBarProps) {
  if (selectedCount === 0) return null;

  return (
    <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 animate-slide-up">
      <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-3 shadow-xl">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-white text-xs">
            <Check className="h-3 w-3" />
          </div>
          <span className="font-medium text-slate-900">已选择 {selectedCount} 项</span>
        </div>
        <div className="h-6 w-px bg-slate-200" />
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={onClear}
            disabled={deleting}
            className="h-10"
          >
            取消选择
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={onDelete}
            disabled={deleting}
            className="h-10 gap-1.5"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deleting ? "删除中..." : "删除"}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
}

export function BatchCheckbox({ checked, onCheckedChange, className }: CheckboxProps) {
  return (
    <button
      type="button"
      onClick={() => onCheckedChange(!checked)}
      aria-label={checked ? "取消选择" : "选择"}
      title={checked ? "取消选择" : "选择"}
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded border transition-colors",
        checked
          ? "border-slate-900 bg-slate-900 text-white"
          : "border-slate-300 bg-white text-transparent hover:border-slate-400",
        className
      )}
    >
      {checked && <Check className="h-3.5 w-3.5" />}
    </button>
  );
}
