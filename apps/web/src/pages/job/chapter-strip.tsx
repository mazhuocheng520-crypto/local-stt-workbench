import { useState } from "react";
import type { TranscriptChapter, TranscriptSegment } from "@local-stt/shared";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cleanChapterTitle } from "../job-helpers";
import { findClosestSegmentByMs, formatTimestamp, type JumpToSegmentHandler } from "./shared";

export function ChapterStrip({
  chapters,
  currentTimeMs,
  segments,
  onJumpToSegment,
}: {
  chapters: TranscriptChapter[];
  currentTimeMs: number;
  segments: TranscriptSegment[];
  onJumpToSegment: JumpToSegmentHandler;
}) {
  const [expanded, setExpanded] = useState(false);
  const compactChapters = chapters.slice(0, 12);
  const remainingCount = Math.max(0, chapters.length - compactChapters.length);
  if (chapters.length === 0) {
    return (
      <div>
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-sm font-medium">章节自动划分</p>
          <Badge variant="outline">0 段</Badge>
        </div>
        <p className="text-sm text-muted-foreground">生成全文总结后显示章节横条。</p>
      </div>
    );
  }
  if (!expanded) {
    return (
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-sm font-medium">章节自动划分</p>
          <Button type="button" size="sm" variant="outline" onClick={() => setExpanded(true)}>
            展开全部
            <ChevronDown className="ml-2 h-4 w-4" />
          </Button>
        </div>
        <div className="flex min-h-8 items-center gap-2 overflow-x-auto pb-1">
          {compactChapters.map((chapter, index) => {
            const active = currentTimeMs >= chapter.startMs && currentTimeMs < chapter.endMs;
            const segment = findClosestSegmentByMs(segments, chapter.startMs);
            return (
              <button
                key={`${chapter.title}-${chapter.startMs}-${index}`}
                type="button"
                className={cn(
                  "flex h-8 max-w-56 shrink-0 items-center gap-2 rounded-full border px-3 text-left text-xs transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
                )}
                onClick={() => segment ? onJumpToSegment(segment.id, chapter.startMs, undefined, cleanChapterTitle(chapter.title)) : undefined}
              >
                <span className="font-medium">{index + 1}</span>
                <span className="truncate">{truncateChapterTitle(cleanChapterTitle(chapter.title))}</span>
                <span className="opacity-75">{formatTimestamp(chapter.startMs)}</span>
              </button>
            );
          })}
          {remainingCount > 0 ? (
            <button
              type="button"
              className="h-8 shrink-0 rounded-full border bg-muted px-3 text-xs text-muted-foreground hover:bg-accent"
              onClick={() => setExpanded(true)}
            >
              还有 {remainingCount} 个
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-medium">章节自动划分</p>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{chapters.length} 段</Badge>
          <Button type="button" size="sm" variant="outline" onClick={() => setExpanded(false)}>
            收起
            <ChevronDown className="ml-2 h-4 w-4 rotate-180" />
          </Button>
        </div>
      </div>
      {chapters.length === 0 ? (
        <p className="text-sm text-muted-foreground">生成全文总结后显示章节横条。</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {chapters.map((chapter, index) => {
            const active = currentTimeMs >= chapter.startMs && currentTimeMs < chapter.endMs;
            const segment = findClosestSegmentByMs(segments, chapter.startMs);
            return (
              <button
                key={`${chapter.title}-${chapter.startMs}-${index}`}
                type="button"
                className={cn(
                  "min-h-0 rounded-md border px-3 py-3 text-left text-sm transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
                )}
                onClick={() => segment ? onJumpToSegment(segment.id, chapter.startMs, "doubt", cleanChapterTitle(chapter.title)) : undefined}
              >
                <span className="block font-medium leading-5">{index + 1}. {cleanChapterTitle(chapter.title)}</span>
                <span className="mt-1 block text-xs opacity-80">{formatTimestamp(chapter.startMs)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function truncateChapterTitle(title: string) {
  const chars = Array.from(title);
  return chars.length > 12 ? `${chars.slice(0, 12).join("")}...` : title;
}
