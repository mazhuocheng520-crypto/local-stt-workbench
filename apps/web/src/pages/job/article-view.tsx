import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { TranscriptRevision, TranscriptRevisionArticle, TranscriptSegment } from "@local-stt/shared";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { IfMode } from "@/lib/display-mode";
import { stripMarkdownFormatting, useTextToolbar } from "@/components/text-toolbar";
import { cleanChapterTitle } from "../job-helpers";
import {
  formatTimestamp,
  getRevisionDiffItems,
  isRevisionArticleDiff,
  getRevisionFailureSummary,
  revisionToPlainText,
  type JumpToSegmentHandler,
} from "./shared";
import { RevisionErrorCategoryBadges, RevisionProgressCard } from "./progress-cards";

export function PartialRevisionPreview({
  revision,
  segments,
  onJumpToSegment,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  onJumpToSegment: JumpToSegmentHandler;
}) {
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const articleDiff = isRevisionArticleDiff(revision.diff) ? revision.diff : null;
  if (articleDiff) {
    return (
      <div className="rounded-md border bg-background">
        <div className="border-b px-3 py-2 text-sm font-medium">已完成批次结果预览</div>
        <div className="max-h-[520px] overflow-auto p-3">
          <article className="whitespace-pre-wrap text-sm leading-7">{articleDiff.article}</article>
          {articleDiff.chapters.length > 0 && (
            <aside className="mt-4 border-t pt-3">
              <h3 className="text-sm font-medium">章节</h3>
              <ul className="mt-2 space-y-1">
                {articleDiff.chapters.map((chapter) => {
                  const segment = segmentById.get(chapter.anchorSegmentId);
                  return (
                    <li key={`${chapter.anchorSegmentId}-${chapter.title}`}>
                      <button
                        type="button"
                        className="text-left text-sm text-primary hover:underline"
                        onClick={() => onJumpToSegment(chapter.anchorSegmentId, segment?.startMs, "doubt", chapter.title)}
                      >
                        {cleanChapterTitle(chapter.title)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>
          )}
        </div>
      </div>
    );
  }

  const items = getRevisionDiffItems(revision).filter((item) => item.kind !== "question");
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="rounded-md border bg-background">
      <div className="border-b px-3 py-2 text-sm font-medium">已完成批次结果预览</div>
      <div className="max-h-[520px] overflow-auto divide-y">
        {items.slice(0, 80).map((item) => {
          const segment = segmentById.get(item.segmentId);
          const changed = item.originalText !== item.revisedText;
          return (
            <button
              key={item.segmentId}
              type="button"
              className="block w-full px-3 py-3 text-left text-sm hover:bg-accent"
              onClick={() => onJumpToSegment(item.segmentId, segment?.startMs)}
            >
              <span className="mb-1 block text-xs text-muted-foreground">
                第 {segment?.idx ?? "-"} 段{changed ? " · 已改写" : " · 无变化"}
              </span>
              <span className="block whitespace-pre-wrap leading-relaxed">{item.revisedText}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ContinuousRevisionArticle({
  revision,
  segments,
  loading,
  cancelBusy,
  onCancel,
  regenerateBusy,
  onRegenerate,
  retryFailedBusy,
  onRetryFailed,
  onJumpToSegment,
  onHallucinationAction,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  loading: boolean;
  cancelBusy: boolean;
  onCancel: () => void;
  regenerateBusy: boolean;
  onRegenerate: () => void;
  retryFailedBusy: boolean;
  onRetryFailed: () => void;
  onJumpToSegment: JumpToSegmentHandler;
  onHallucinationAction: (segmentId: string, action: "accept" | "reject" | "regenerate") => void;
}) {
  const isMobile = useMediaQuery("(max-width: 768px)");
  const toolbar = useTextToolbar();

  if (loading || revision.status === "pending" || revision.status === "running") {
    return <RevisionProgressCard revision={revision} cancelBusy={cancelBusy} onCancel={onCancel} />;
  }
  if (revision.status === "cancelled") {
    return <p className="p-4 text-sm text-muted-foreground">AI 整理已取消。</p>;
  }
  if (revision.status === "failed") {
    return (
      <div className="p-4">
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">AI 整理失败</p>
          <p className="mt-2 break-words leading-6 text-muted-foreground">
            {getRevisionFailureSummary(revision, "AI 整理失败，错误详情已记录，可调整设置后重试。")}
          </p>
          <RevisionErrorCategoryBadges revision={revision} />
          <Button type="button" className="mt-3" size="sm" variant="outline" disabled={regenerateBusy} onClick={onRegenerate}>
            {regenerateBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
            重新生成
          </Button>
        </div>
      </div>
    );
  }
  if (revision.status === "partial_failure") {
    return (
      <div className="space-y-3 p-4">
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">AI 整理部分完成</p>
          <p className="mt-1">
            {getRevisionFailureSummary(revision, `${revision.partialFailureCount} 批失败，可重试失败批次。`)}
          </p>
          <RevisionErrorCategoryBadges revision={revision} />
          <Button type="button" className="mt-3" size="sm" disabled={retryFailedBusy} onClick={onRetryFailed}>
            {retryFailedBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
            重试失败批次
          </Button>
        </div>
        {revision.mode !== "summary" && (isRevisionArticleDiff(revision.diff) || getRevisionDiffItems(revision).length > 0) && (
          <PartialRevisionPreview revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
        )}
      </div>
    );
  }

  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const hallucinationBySegmentId = new Map((revision.hallucinationSegments ?? []).map((item) => [item.segmentId, item]));
  const articleDiff = isRevisionArticleDiff(revision.diff) ? revision.diff : null;
  const items = getRevisionDiffItems(revision).filter((item) => item.kind !== "question");
  const summaryText = revision.mode === "summary" ? revisionToPlainText(revision) : "";
  const articleStyle: CSSProperties = {
    fontSize: toolbar.fontSize,
    lineHeight: toolbar.lineHeight,
  };
  const articleClassName = cn(
    "overflow-auto p-4 text-base",
    toolbar.fullscreen ? "min-h-0 flex-1" : "h-[calc(100dvh-330px)] min-h-[460px]"
  );
  if (summaryText && items.length === 0) {
    const text = toolbar.plainText ? stripMarkdownFormatting(summaryText) : summaryText;
    return (
      <article className={cn(articleClassName, "whitespace-pre-wrap")} style={articleStyle}>
        <PostCheckNotice revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
        {renderHighlightedText(text, toolbar.searchQuery)}
      </article>
    );
  }
  if (articleDiff && revision.mode !== "doubts") {
    const text = toolbar.plainText ? stripMarkdownFormatting(articleDiff.article) : articleDiff.article;
    return (
      <div className={articleClassName} style={articleStyle}>
        <PostCheckNotice revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
        <article className="whitespace-pre-wrap leading-7">
          {renderClickableArticleChapters(text, articleDiff.chapters, segmentById, toolbar.searchQuery, onJumpToSegment)}
        </article>
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">暂无整理稿内容。</p>;
  }

  return (
    <article className={articleClassName} style={articleStyle}>
      <PostCheckNotice revision={revision} segments={segments} onJumpToSegment={onJumpToSegment} />
      {items.map((item, index) => {
        const segment = segmentById.get(item.segmentId);
        const flagged = hallucinationBySegmentId.has(item.segmentId);
        const text = toolbar.plainText ? stripMarkdownFormatting(item.revisedText) : item.revisedText;
        return (
          <span
            key={`${item.segmentId}-${index}`}
            className={cn("group relative", flagged && isMobile ? "my-2 inline-flex max-w-full flex-col rounded-md" : "inline")}
          >
            <button
            type="button"
            className={cn(
              "mr-1 rounded px-1 text-left align-baseline hover:bg-accent focus:bg-accent focus:outline-none",
              flagged && "bg-yellow-200"
            )}
            title={segment ? `跳到 ${formatTimestamp(segment.startMs, true)}` : "跳到原文段"}
            onClick={() => onJumpToSegment(item.segmentId, segment?.startMs, "doubt", text)}
          >
            {renderHighlightedText(text, toolbar.searchQuery)}
            </button>
            {flagged && (
              <IfMode mode="standard">
                <span
                  className={cn(
                    isMobile
                      ? "mt-1 flex flex-wrap gap-2 rounded-md border bg-popover p-1 text-sm shadow-sm"
                      : "absolute -top-10 left-0 z-10 hidden whitespace-nowrap rounded-md border bg-popover p-1 text-xs shadow group-hover:inline-flex"
                  )}
                >
                  <button type="button" className="min-h-10 rounded px-3 py-2 hover:bg-accent" onClick={() => onHallucinationAction(item.segmentId, "accept")}>
                    ✓ 接受
                  </button>
                  <button type="button" className="min-h-10 rounded px-3 py-2 hover:bg-accent" onClick={() => onHallucinationAction(item.segmentId, "reject")}>
                    ✗ 拒绝
                  </button>
                  <button type="button" className="min-h-10 rounded px-3 py-2 hover:bg-accent" onClick={() => onHallucinationAction(item.segmentId, "regenerate")}>
                    重新生成
                  </button>
                </span>
              </IfMode>
            )}
          </span>
        );
      })}
    </article>
  );
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => (typeof window === "undefined" ? false : window.matchMedia(query).matches));

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);

  return matches;
}

function renderHighlightedText(text: string, query: string): ReactNode {
  const needle = query.trim();
  if (!needle) {
    return text;
  }
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, index) =>
    part.toLowerCase() === needle.toLowerCase() ? (
      <mark key={`${part}-${index}`} className="rounded bg-yellow-200 px-0.5 text-foreground">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function renderClickableArticleChapters(
  text: string,
  chapters: TranscriptRevisionArticle["chapters"],
  segmentById: Map<string, TranscriptSegment>,
  searchQuery: string,
  onJumpToSegment: JumpToSegmentHandler
) {
  const lines = text.split("\n");
  const sortedChapters = [...chapters].sort((a, b) => {
    const segmentA = segmentById.get(a.anchorSegmentId);
    const segmentB = segmentById.get(b.anchorSegmentId);
    return (segmentA?.startMs ?? 0) - (segmentB?.startMs ?? 0);
  });
  const chapterByTitle = new Map(sortedChapters.map((chapter) => [cleanChapterTitle(chapter.title), chapter]));
  const titleMatchedAnchors = new Set(
    lines
      .map((line) => chapterByTitle.get(cleanChapterTitle(line))?.anchorSegmentId)
      .filter((anchorSegmentId): anchorSegmentId is string => Boolean(anchorSegmentId))
  );
  const contentLineIndexes = lines
    .map((line, index) => (line.trim() ? index : -1))
    .filter((index) => index >= 0);
  const fallbackAnchorsByLine = new Map<number, TranscriptRevisionArticle["chapters"]>();
  sortedChapters
    .filter((chapter) => !titleMatchedAnchors.has(chapter.anchorSegmentId))
    .forEach((chapter, index) => {
      const lineIndex = contentLineIndexes[Math.min(index, Math.max(0, contentLineIndexes.length - 1))] ?? 0;
      fallbackAnchorsByLine.set(lineIndex, [...(fallbackAnchorsByLine.get(lineIndex) ?? []), chapter]);
    });

  return lines.map((line, index) => {
    const cleanLine = cleanChapterTitle(line);
    const chapter = chapterByTitle.get(cleanLine);
    const segment = chapter ? segmentById.get(chapter.anchorSegmentId) : null;
    const content = renderHighlightedText(line, searchQuery);
    const anchorChapters = [
      ...(chapter ? [chapter] : []),
      ...(fallbackAnchorsByLine.get(index) ?? []).filter((item) => item.anchorSegmentId !== chapter?.anchorSegmentId),
    ];
    const anchorMarkers = anchorChapters.map((item, markerIndex) => (
      <span
        key={`article-anchor-${item.anchorSegmentId}-${markerIndex}`}
        data-article-chapter-anchor={item.anchorSegmentId}
        className="inline-block h-px w-px scroll-mt-24 align-baseline"
        aria-hidden="true"
      />
    ));
    if (!chapter || !segment) {
      return (
        <span key={`${line}-${index}`}>
          {anchorMarkers}
          {content}
          {index < lines.length - 1 ? "\n" : null}
        </span>
      );
    }
    return (
      <span key={`${line}-${index}`}>
        {anchorMarkers}
        <button
          type="button"
          className="rounded px-1 text-left font-semibold text-primary hover:bg-accent"
          title={`跳到原文 ${formatTimestamp(segment.startMs, true)}`}
          onClick={() => onJumpToSegment(chapter.anchorSegmentId, segment.startMs, "doubt", cleanLine)}
        >
          {content}
        </button>
        {index < lines.length - 1 ? "\n" : null}
      </span>
    );
  });
}

export function PostCheckNotice({
  revision,
  segments,
  onJumpToSegment,
}: {
  revision: TranscriptRevision;
  segments: TranscriptSegment[];
  onJumpToSegment: JumpToSegmentHandler;
}) {
  const items = (revision.hallucinationSegments ?? []).filter((item) => item.segmentId);
  if (items.length === 0) {
    return null;
  }
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  return (
    <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-medium">后置 AI 自检发现 {items.length} 处需要人工确认</p>
      <div className="mt-2 space-y-2">
        {items.slice(0, 8).map((item, index) => {
          const segment = item.segmentId ? segmentById.get(item.segmentId) : null;
          return (
            <button
              key={`${item.segmentId}-${item.start}-${index}`}
              type="button"
              className="block w-full rounded border bg-background/70 px-3 py-2 text-left hover:bg-background"
              onClick={() => item.segmentId ? onJumpToSegment(item.segmentId, segment?.startMs, "doubt", item.text) : undefined}
            >
              <span className="block font-medium">{item.text || `疑点 ${index + 1}`}</span>
              {item.reason ? <span className="mt-1 block text-xs text-muted-foreground">{item.reason}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
