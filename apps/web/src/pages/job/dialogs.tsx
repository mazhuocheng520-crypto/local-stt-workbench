import type { TranscriptRevisionMode } from "@local-stt/shared";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fullRevisionModes } from "./shared";

export function SegmentRevisionModeDialog({
  busy,
  onClose,
  onSelect,
}: {
  busy: boolean;
  onClose: () => void;
  onSelect: (mode: Exclude<TranscriptRevisionMode, "summary">) => void;
}) {
  const modes = fullRevisionModes.filter((mode) => mode.mode !== "summary") as Array<{
    mode: Exclude<TranscriptRevisionMode, "summary">;
    label: string;
    description: string;
  }>;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">选择单段整理方式</h2>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">单段整理适合处理当前这一句话。总结归纳只支持整篇整理。</p>
        <div className="mt-4 grid gap-2">
          {modes.map((mode) => (
            <button
              key={mode.mode}
              type="button"
              disabled={busy}
              className="rounded-md border bg-background p-3 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => onSelect(mode.mode)}
            >
              <span className="font-medium">{mode.label}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{mode.description}</span>
            </button>
          ))}
        </div>
        <div className="mt-5 flex justify-end">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const shortcuts = [
    ["Space", "播放 / 暂停（焦点不在文本框时）"],
    ["← / →", "快退 / 快进 15 秒"],
    ["Tab / Shift+Tab", "切换上一段 / 下一段文本框"],
    ["Ctrl+Enter", "跳转音频到当前编辑段"],
    ["Ctrl+↑ / Ctrl+↓", "调整倍速"],
    ["Esc", "取消当前文本框焦点"],
  ];

  return (
    <div data-testid="shortcuts-dialog" className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">快捷键</h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="mt-4 divide-y rounded-md border">
          {shortcuts.map(([key, value]) => (
            <div key={key} className="grid grid-cols-[150px_minmax(0,1fr)] gap-3 px-3 py-2 text-sm">
              <kbd className="font-mono text-xs text-muted-foreground">{key}</kbd>
              <span>{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
