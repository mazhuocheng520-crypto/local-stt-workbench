import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  TranscriptChapter,
  TranscriptRevision,
  TranscriptSegment,
  TranscriptSummaryResult,
} from "@local-stt/shared";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatJobStatusName } from "../_shared";
import {
  cleanChapterTitle,
  formatOverviewParagraphs,
  getOverviewVisibleSlice,
  getWorkbenchSummarySections,
  OVERVIEW_VISIBLE_THRESHOLD,
  SUMMARY_CHAPTER_INITIAL_LIMIT,
  type WorkbenchSummarySection,
  type WorkbenchSummarySectionId,
} from "../job-helpers";
import { findClosestSegmentByMs, formatTimestamp, formatRevisionModeName, type JumpToSegmentHandler } from "./shared";

export function WorkbenchSummaryCard({
  className,
  revision,
  result,
  segments,
  regenerateDisabled,
  regenerateTitle,
  onJumpToSegment,
  polishedRevisionReady,
  polishedRevisionHasArticle,
  onJumpToRevisionChapter,
  targetDictionaryId,
  addedTermSet,
  addingTermKey,
  addingTermBusy,
  onAddSummaryTerm,
  onRegenerate,
}: {
  className?: string;
  revision: TranscriptRevision | null;
  result: TranscriptSummaryResult | null;
  segments: TranscriptSegment[];
  regenerateDisabled: boolean;
  regenerateTitle?: string;
  onJumpToSegment: JumpToSegmentHandler;
  polishedRevisionReady: boolean;
  polishedRevisionHasArticle: boolean;
  onJumpToRevisionChapter: (chapter: TranscriptChapter) => void;
  targetDictionaryId: string;
  addedTermSet: Set<string>;
  addingTermKey: string | null;
  addingTermBusy: boolean;
  onAddSummaryTerm: (term: TranscriptSummaryResult["terms"][number]) => void;
  onRegenerate: () => void;
}) {
  const sections = useMemo(() => getWorkbenchSummarySections(result), [result]);
  const sectionStateKey = sections.map((section) => `${section.id}:${section.count}:${section.defaultOpen}`).join("|");
  const [openSections, setOpenSections] = useState<Record<WorkbenchSummarySectionId, boolean>>(() => createSummarySectionState(sections));
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [chaptersExpanded, setChaptersExpanded] = useState(false);
  const lastSectionStateKeyRef = useRef(sectionStateKey);

  useEffect(() => {
    if (lastSectionStateKeyRef.current === sectionStateKey) {
      return;
    }
    lastSectionStateKeyRef.current = sectionStateKey;
    setOpenSections(createSummarySectionState(sections));
    setChaptersExpanded(false);
  }, [sectionStateKey, sections]);

  const toggleSection = (sectionId: WorkbenchSummarySectionId) => {
    setOpenSections((current) => ({ ...current, [sectionId]: !current[sectionId] }));
  };

  const overviewParagraphs = result?.overview ? formatOverviewParagraphs(result.overview) : [];
  const overviewSlice = getOverviewVisibleSlice(overviewParagraphs, overviewExpanded);
  const visibleChapters = result ? (chaptersExpanded ? result.chapters : result.chapters.slice(0, SUMMARY_CHAPTER_INITIAL_LIMIT)) : [];
  const hasContent = sections.some((section) => section.visible);
  const isRunning = revision?.status === "pending" || revision?.status === "running";
  const revisionChapterButtonTitle = !polishedRevisionReady
    ? "先生成通顺流畅整理稿"
    : !polishedRevisionHasArticle
      ? "当前整理稿没有章节锚点"
      : undefined;
  const termAddDisabledTitle = !targetDictionaryId
    ? "请先到下方「待确认 → 参考词库」下拉里选一个目标词库"
    : undefined;

  useEffect(() => {
    setOverviewExpanded(false);
  }, [result?.overview]);

  if (!revision && !hasContent) {
    return (
      <section className={cn("rounded-lg border bg-card px-4 py-3", className)}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-medium">全文总结归纳</h2>
            <p className="mt-1 text-xs text-muted-foreground">生成全文概要、重点和章节依据</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={regenerateDisabled}
            title={regenerateTitle}
            onClick={onRegenerate}
          >
            生成总结
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className={cn("rounded-lg border bg-card p-4", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">全文总结归纳</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {revision ? `${formatJobStatusName(revision.status)} · ${formatRevisionModeName(revision.mode)}` : "还没有生成总结"}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={regenerateDisabled}
          title={regenerateTitle}
          onClick={onRegenerate}
        >
          {revision ? "重新生成总结" : "生成总结"}
        </Button>
      </div>

      {isRunning ? (
        <p className="mt-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-primary">
          正在生成总结，完成后会自动显示全文概要和章节。
        </p>
      ) : hasContent && result ? (
        <>
        <div className="mt-4 flex flex-wrap gap-2">
          {sections
            .filter((section) => section.visible)
            .map((section) => (
              <Badge key={section.id} variant={section.defaultOpen ? "secondary" : "outline"} className="font-normal">
                {section.label} {section.count}
              </Badge>
            ))}
        </div>
        <div className="mt-3 space-y-3">
          {sections.map((section) => {
            if (!section.visible) {
              return null;
            }
            const open = openSections[section.id];
            return (
              <SummaryFoldSection
                key={section.id}
                label={section.label}
                count={section.count}
                open={open}
                onToggle={() => toggleSection(section.id)}
              >
                {section.id === "overview" && (
                  <div className="space-y-3 text-sm leading-6">
                    <div className={cn("space-y-2 pr-1", overviewExpanded ? "max-h-[70dvh] overflow-auto" : "max-h-40 overflow-hidden")}>
                      {overviewSlice.items.map((paragraph, index) => (
                        <p key={`${paragraph}-${index}`}>{paragraph}</p>
                      ))}
                    </div>
                    {overviewSlice.total > OVERVIEW_VISIBLE_THRESHOLD && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setOverviewExpanded((current) => !current)}>
                        {overviewExpanded ? "收起概要 ▲" : `查看全部 ${overviewSlice.total} 段 ▼`}
                      </Button>
                    )}
                  </div>
                )}

                {section.id === "chapters" && (
                  <div className="space-y-3">
                    {visibleChapters.map((chapter, index) => {
                      const segment = findClosestSegmentByMs(segments, chapter.startMs);
                      return (
                        <article key={`${chapter.title}-${chapter.startMs}-${index}`} className="rounded-md border bg-background/70 p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="min-w-0 text-sm font-semibold">{index + 1}. {cleanChapterTitle(chapter.title)}</p>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!segment}
                                title={segment ? `跳到 ${formatTimestamp(segment.startMs, true)}` : "找不到对应原文段"}
                                onClick={() => {
                                  if (segment) {
                                    onJumpToSegment(segment.id, chapter.startMs);
                                  }
                                }}
                              >
                                在原文中查看 →
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!polishedRevisionReady || !polishedRevisionHasArticle}
                                title={revisionChapterButtonTitle}
                                onClick={() => onJumpToRevisionChapter(chapter)}
                              >
                                在整理稿中查看 →
                              </Button>
                            </div>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatTimestamp(chapter.startMs)} - {formatTimestamp(chapter.endMs)}
                          </p>
                          {chapter.points.length > 0 && (
                            <ul className="mt-2 space-y-1 text-sm leading-6 text-muted-foreground">
                              {chapter.points.map((point, pointIndex) => (
                                <li key={`${point}-${pointIndex}`}>- {stripSummaryListMarker(point)}</li>
                              ))}
                            </ul>
                          )}
                        </article>
                      );
                    })}
                    {result.chapters.length > SUMMARY_CHAPTER_INITIAL_LIMIT && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setChaptersExpanded((current) => !current)}>
                        {chaptersExpanded ? "收起章节 ▲" : `查看全部 ${result.chapters.length} 章 ▼`}
                      </Button>
                    )}
                  </div>
                )}

                {section.id === "terms" && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {result.terms.map((term, index) => {
                      const termKey = targetDictionaryId ? `${targetDictionaryId}:${term.term}` : "";
                      const added = Boolean(termKey && addedTermSet.has(termKey));
                      const addingThisTerm = Boolean(termKey && addingTermKey === termKey);
                      return (
                        <div key={`${term.term}-${index}`} className="rounded-md border bg-background/70 p-3 text-sm">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium">{term.term}</span>
                              <span className="text-muted-foreground">：{term.explanation}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {added && <Badge variant="success">已入库 ✓</Badge>}
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={!targetDictionaryId || added || addingTermBusy}
                                title={added ? "已加入当前词库" : termAddDisabledTitle}
                                onClick={() => onAddSummaryTerm(term)}
                              >
                                {addingThisTerm ? "入库中..." : "+ 入词库"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {section.id === "actionItems" && (
                  <div className="space-y-2">
                    <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                      行动建议会优先结合本次音频和已启用的 AI 记忆；建议正文中应标明「来源：本次音频 / 记忆 / 资料」。
                    </p>
                    <ul className="space-y-1 text-sm leading-6">
                      {result.actionItems.map((item, index) => (
                        <li key={`${item}-${index}`} className="flex gap-2">
                          <span className="text-primary">✓</span>
                          <span>{stripSummaryListMarker(item)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {section.id === "keyPoints" && (
                  <ul className="space-y-1 text-sm leading-6">
                    {result.keyPoints.map((item, index) => (
                      <li key={`${item}-${index}`}>• {stripSummaryListMarker(item)}</li>
                    ))}
                  </ul>
                )}
              </SummaryFoldSection>
            );
          })}
        </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">转写完成后会自动生成全文概要、重点和章节依据。</p>
      )}
    </section>
  );
}

function SummaryFoldSection({
  label,
  count,
  open,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-md border bg-background/50">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-medium"
        onClick={onToggle}
      >
        <span>
          {label} ({count})
        </span>
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="border-t px-3 py-3">{children}</div>}
    </section>
  );
}

function createSummarySectionState(sections: WorkbenchSummarySection[]) {
  return sections.reduce<Record<WorkbenchSummarySectionId, boolean>>(
    (acc, section) => {
      acc[section.id] = section.defaultOpen;
      return acc;
    },
    {
      overview: false,
      chapters: false,
      terms: false,
      actionItems: false,
      keyPoints: false,
    }
  );
}

function stripSummaryListMarker(value: string) {
  return value.replace(/^\s*[-•✓]\s*/, "").trim();
}
