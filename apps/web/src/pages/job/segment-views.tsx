import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useMutation } from "@tanstack/react-query";
import type { ProjectTerm, TranscriptSegment } from "@local-stt/shared";
import { AlertCircle, Loader2, MoreHorizontal, Sparkles, Star } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { IfMode } from "@/lib/display-mode";
import { useTextToolbar } from "@/components/text-toolbar";
import { updateSegment } from "@/lib/api";
import { toUserErrorMessage } from "@/lib/error-messages";
import { normalizeEditableText } from "../job-helpers";
import { formatTimestamp, segmentText } from "./shared";

type SegmentRowProps = {
  segment: TranscriptSegment;
  virtualIndex: number;
  isCurrent: boolean;
  style: CSSProperties;
  measureElement: (node: HTMLDivElement | null) => void;
  registerTextarea: (segmentId: string, node: HTMLTextAreaElement | null) => void;
  onSaved: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
  onFocusSegment: (segmentId: string | null) => void;
  onFocusRelative: (segmentId: string, offset: number) => void;
  onJump: (ms: number) => void;
  onRevise: (segmentId: string) => void;
  onToggleMarked: (segment: TranscriptSegment) => void;
  revisingSegmentId: string | null;
  projectTerms: ProjectTerm[];
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>, segment: TranscriptSegment) => void;
};



export function SegmentRow({
  segment,
  virtualIndex,
  isCurrent,
  style,
  measureElement,
  registerTextarea,
  onSaved,
  onFocusSegment,
  onFocusRelative,
  onJump,
  onRevise,
  onToggleMarked,
  revisingSegmentId,
  projectTerms,
  onContextMenu,
}: SegmentRowProps) {
  const toolbar = useTextToolbar();
  const [draft, setDraft] = useState(segmentText(segment));
  const [saveError, setSaveError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const serverText = segmentText(segment);
  const lastServerTextRef = useRef(serverText);

  const saveMutation = useMutation({
    mutationFn: (input: { value: string; beforeText: string }) => updateSegment(segment.id, input.value),
    onSuccess: (updated, input) => {
      setSaveError(null);
      lastServerTextRef.current = input.value;
      onSaved(updated, input.beforeText, input.value);
    },
    onError: (error) => setSaveError(toUserErrorMessage(error, "保存失败")),
  });

  useEffect(() => {
    const previousServerText = lastServerTextRef.current;
    if (previousServerText === serverText) {
      return;
    }
    lastServerTextRef.current = serverText;
    if (draft !== previousServerText && draft !== serverText) {
      setSaveError("检测到另一窗口更新了这一段。请复制当前内容后刷新页面，避免覆盖别人刚保存的修改。");
      return;
    }
    setSaveError(null);
    setDraft(serverText);
  }, [draft, serverText]);

  useLayoutEffect(() => {
    resizeTextarea(textareaRef.current);
  }, [draft]);

  useEffect(() => {
    if (saveError || draft === serverText) {
      return;
    }
    const timer = window.setTimeout(() => {
      saveMutation.mutate({ value: draft, beforeText: serverText });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [draft, saveError, saveMutation, serverText]);

  const handleRowBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (!nextTarget || !event.currentTarget.contains(nextTarget as Node)) {
      onFocusSegment(null);
    }
  };

  return (
    <div
      ref={measureElement}
      data-index={virtualIndex}
      data-segment-id={segment.id}
      className="px-3 py-2"
      style={style}
      onFocusCapture={() => onFocusSegment(segment.id)}
      onBlurCapture={handleRowBlur}
      onContextMenu={(event) => onContextMenu(event, segment)}
    >
      <div
        role="group"
        tabIndex={0}
        aria-label={`第 ${segment.idx + 1} 段，按 R 可标记精华`}
        className={cn(
          "grid gap-3 rounded-md border bg-background px-3 py-3 transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40 sm:grid-cols-[84px_minmax(0,1fr)_104px]",
          isCurrent && "border-blue-200 bg-blue-50 dark:border-primary/50 dark:bg-primary/10",
          segment.isMarked && "border-yellow-300 bg-yellow-50"
        )}
      >
        <button
          type="button"
          className="relative pt-2 text-left text-sm font-medium text-primary hover:underline"
          title={formatTimestamp(segment.startMs, true)}
          onClick={() => onJump(segment.startMs)}
        >
          {isCurrent && <span className="absolute -left-3 top-0 h-full w-1 rounded-full bg-blue-600" />}
          [{formatTimestamp(segment.startMs)}]
          <span className="mt-1 block text-xs font-normal text-muted-foreground">
            {formatSpeakerLabel(segment.speakerId)}
          </span>
        </button>
        <div>
          {projectTerms.length > 0 && (
            <div className="mb-2 rounded-md border bg-muted/20 px-3 py-2 text-sm leading-6">
              {renderProjectTermMarks(draft, projectTerms)}
            </div>
          )}
          <textarea
            ref={(node) => {
              textareaRef.current = node;
              registerTextarea(segment.id, node);
            }}
            className="min-h-[54px] resize-none overflow-hidden rounded-md border bg-card px-3 py-2 text-sm leading-6 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            style={{ fontSize: toolbar.fontSize, lineHeight: toolbar.lineHeight }}
            value={draft}
            onChange={(event) => {
              setSaveError(null);
              setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Tab") {
                event.preventDefault();
                onFocusRelative(segment.id, event.shiftKey ? -1 : 1);
                return;
              }
              if (event.key === "Enter" && event.ctrlKey) {
                event.preventDefault();
                onJump(segment.startMs);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        </div>
        <div className="flex items-start justify-start gap-2 pt-1 sm:justify-center sm:pt-3">
          <button
            type="button"
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded hover:bg-accent",
              segment.isMarked ? "text-yellow-600" : "text-muted-foreground hover:text-foreground"
            )}
            title={segment.isMarked ? "取消精华标记" : "标记为精华"}
            aria-label={segment.isMarked ? "取消精华标记" : "标记为精华"}
            onClick={() => onToggleMarked(segment)}
          >
            <Star className={cn("h-4 w-4", segment.isMarked && "fill-current")} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-10 w-10 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                title="更多分段操作"
                aria-label={`第 ${segment.idx + 1} 段更多操作`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => onJump(segment.startMs)}>播放本段</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFocusRelative(segment.id, -1)}>跳到上一段</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFocusRelative(segment.id, 1)}>跳到下一段</DropdownMenuItem>
              <IfMode mode="standard">
                <DropdownMenuItem disabled={revisingSegmentId === segment.id} onSelect={() => onRevise(segment.id)}>
                  {revisingSegmentId === segment.id ? "AI 校对中..." : "AI 校对此段"}
                </DropdownMenuItem>
              </IfMode>
            </DropdownMenuContent>
          </DropdownMenu>
          {saveMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : saveError ? (
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded hover:bg-accent"
              title={saveError}
              aria-label="重试保存这一段"
              onClick={() => saveMutation.mutate({ value: draft, beforeText: serverText })}
            >
              <AlertCircle className="h-4 w-4 text-destructive" />
            </button>
          ) : (
            <span
              className={cn(
                "mt-0.5 h-3 w-3 rounded-full border",
                segment.edited ? "border-blue-600 bg-blue-600" : "border-muted-foreground bg-transparent"
              )}
              title={segment.edited ? "已编辑" : "未编辑"}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function ContinuousTranscriptView({
  segments,
  activeSegmentId,
  activeTerm,
  projectTerms,
  onJump,
  onSaved,
  onRevise,
  revisingSegmentId,
}: {
  segments: TranscriptSegment[];
  activeSegmentId: string | null;
  activeTerm: string | null;
  projectTerms: ProjectTerm[];
  onJump: (ms: number) => void;
  onSaved: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
  onRevise?: (segmentId: string) => void;
  revisingSegmentId?: string | null;
}) {
  const toolbar = useTextToolbar();
  return (
    <div className="h-[calc(100dvh-178px)] min-h-[520px] overflow-auto p-4">
      <article className="rounded-lg border bg-background p-5 text-base leading-8" style={{ fontSize: toolbar.fontSize, lineHeight: toolbar.lineHeight }}>
        {segments.map((segment) => (
          <ContinuousSegmentChunk
            key={segment.id}
            segment={segment}
            active={segment.id === activeSegmentId}
            activeTerm={activeTerm}
            projectTerms={projectTerms}
            onJump={onJump}
            onSaved={onSaved}
            onRevise={onRevise}
            revisingSegmentId={revisingSegmentId ?? null}
          />
        ))}
      </article>
    </div>
  );
}

function ContinuousSegmentChunk({
  segment,
  active,
  activeTerm,
  projectTerms,
  onJump,
  onSaved,
  onRevise,
  revisingSegmentId,
}: {
  segment: TranscriptSegment;
  active: boolean;
  activeTerm: string | null;
  projectTerms: ProjectTerm[];
  onJump: (ms: number) => void;
  onSaved: (segment: TranscriptSegment, beforeText?: string, afterText?: string) => void;
  onRevise?: (segmentId: string) => void;
  revisingSegmentId: string | null;
}) {
  const text = segmentText(segment);
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const saveMutation = useMutation({
    mutationFn: (value: string) => updateSegment(segment.id, value),
    onSuccess: (updated, value) => onSaved(updated, text, value),
  });

  useEffect(() => {
    if (spanRef.current && spanRef.current.textContent !== text) {
      spanRef.current.textContent = text;
    }
  }, [text]);

  const save = () => {
    const value = normalizeEditableText(spanRef.current?.textContent ?? "").trim();
    if (value && value !== text) {
      saveMutation.mutate(value);
    }
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLSpanElement>) => {
    event.preventDefault();
    insertPlainTextAtSelection(normalizeEditableText(event.clipboardData.getData("text/plain")));
  };

  const revising = revisingSegmentId === segment.id;

  return (
    <>
    <span
      ref={spanRef}
      contentEditable
      suppressContentEditableWarning
      title={`第 ${segment.idx + 1} 段 · ${formatTimestamp(segment.startMs, true)}`}
      className={cn(
        "mx-0.5 rounded px-1 outline-none hover:bg-accent focus:bg-accent",
        active && "bg-blue-100",
        activeTerm && text.includes(activeTerm) && "ring-1 ring-yellow-300"
      )}
      onClick={() => onJump(segment.startMs)}
      onPaste={handlePaste}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.ctrlKey) {
          event.preventDefault();
          onJump(segment.startMs);
        }
      }}
    >
      {projectTerms.length > 0 ? renderProjectTermMarks(text, projectTerms) : text}
    </span>
    {onRevise ? (
      <IfMode mode="standard">
        <button
          type="button"
          data-testid={`segment-revise-${segment.id}`}
          className="mx-0.5 inline-flex h-6 w-6 items-center justify-center rounded border align-baseline text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          title={revising ? "AI 校对中..." : "AI 校对此段"}
          aria-label={`AI 校对第 ${segment.idx + 1} 段`}
          disabled={revising}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onRevise(segment.id);
          }}
        >
          {revising ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        </button>
      </IfMode>
    ) : null}
    </>
  );
}

function renderProjectTermMarks(text: string, projectTerms: ProjectTerm[]) {
  const terms = projectTerms
    .filter((term) => term.enabled && term.term.trim())
    .sort((a, b) => Array.from(b.term).length - Array.from(a.term).length);
  if (terms.length === 0) {
    return text;
  }

  const ranges: Array<{ start: number; end: number; term: ProjectTerm }> = [];
  for (const term of terms) {
    let start = text.indexOf(term.term);
    while (start >= 0) {
      const end = start + term.term.length;
      if (!ranges.some((range) => start < range.end && end > range.start)) {
        ranges.push({ start, end, term });
      }
      start = text.indexOf(term.term, end);
    }
  }

  if (ranges.length === 0) {
    return text;
  }

  ranges.sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push(text.slice(cursor, range.start));
    }
    parts.push(
      <span
        key={`${range.start}-${range.end}-${range.term.id}`}
        className="project-term-mark"
        title={`项目术语：${range.term.term}（来自 ${range.term.assetName ?? "手工添加"}）`}
      >
        {text.slice(range.start, range.end)}
      </span>
    );
    cursor = range.end;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

function formatSpeakerLabel(speakerId?: string | null) {
  if (!speakerId) {
    return "单说话人";
  }
  const match = speakerId.match(/\d+/);
  if (!match) {
    return `说话人 ${speakerId}`;
  }
  const index = Number(match[0]);
  if (!Number.isFinite(index)) {
    return `说话人 ${speakerId}`;
  }
  return `说话人 ${String.fromCharCode(65 + Math.max(0, index % 26))}`;
}

function insertPlainTextAtSelection(text: string) {
  if (typeof document.execCommand === "function" && document.execCommand("insertText", false, text)) {
    return;
  }

  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return;
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  range.insertNode(document.createTextNode(text));
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function resizeTextarea(node: HTMLTextAreaElement | null) {
  if (!node) {
    return;
  }
  node.style.height = "auto";
  node.style.height = `${node.scrollHeight}px`;
}
