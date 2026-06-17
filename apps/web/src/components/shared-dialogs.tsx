import { Button } from "@/components/ui/button";
import type { DictionaryImportDryRun } from "@/lib/api";

export function SimpleConfirmDialog({
  title,
  description,
  busy,
  busyLabel = "删除中...",
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  busy: boolean;
  busyLabel?: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="destructive" data-testid="simple-confirm-confirm" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function StrongNumberConfirmDialog({
  count,
  value,
  busy,
  onValueChange,
  onCancel,
  onConfirm,
}: {
  count: number;
  value: string;
  busy: boolean;
  onValueChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const canConfirm = value.trim() === String(count) && count > 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">确认批量删除 {count} 个词？</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">请输入数字 {count} 才能确认。删除后这些词不会再作为热词参考。</p>
        <input
          className="mt-4 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={String(count)}
        />
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={!canConfirm || busy}>
            {busy ? "删除中..." : "确认批量删除"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function StrongTextConfirmDialog({
  title,
  description,
  expectedValue,
  value,
  busy,
  busyLabel = "删除中...",
  confirmLabel,
  inputLabel = "确认名称",
  onValueChange,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  expectedValue: string;
  value: string;
  busy: boolean;
  busyLabel?: string;
  confirmLabel: string;
  inputLabel?: string;
  onValueChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const canConfirm = value.trim() === expectedValue.trim() && expectedValue.trim().length > 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
        <p className="mt-4 rounded-md border bg-muted/40 px-3 py-2 text-sm font-medium break-all">{expectedValue}</p>
        <label className="mt-4 block text-sm font-medium" htmlFor="strong-text-confirm-input">
          {inputLabel}
        </label>
        <input
          id="strong-text-confirm-input"
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder="输入上方完整名称"
          autoFocus
        />
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={!canConfirm || busy}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ImportConflictDialog({
  dryRun,
  busy,
  onCancel,
  onSkip,
  onOverwrite,
}: {
  dryRun: DictionaryImportDryRun;
  busy: boolean;
  onCancel: () => void;
  onSkip: () => void;
  onOverwrite: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">发现 {dryRun.conflictCount} 条重复</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          本次共 {dryRun.total} 个词。重复词可以跳过，也可以覆盖已有记录。
        </p>
        <div className="mt-4 max-h-56 overflow-auto rounded-md border">
          {dryRun.conflicts.slice(0, 20).map((conflict, index) => (
            <div key={`${conflict.pattern}-${index}`} className="border-b px-3 py-2 text-sm last:border-b-0">
              <p className="font-medium">{conflict.pattern}</p>
              <p className="text-xs text-muted-foreground">
                已有：{conflict.existingReplacement}；本次：{conflict.replacement}
              </p>
            </div>
          ))}
          {dryRun.conflictCount > 20 && (
            <p className="px-3 py-2 text-xs text-muted-foreground">只显示前 20 条，其余会按你的选择处理。</p>
          )}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" variant="outline" onClick={onSkip} disabled={busy}>
            跳过重复
          </Button>
          <Button type="button" onClick={onOverwrite} disabled={busy}>
            覆盖已有
          </Button>
        </div>
      </div>
    </div>
  );
}
