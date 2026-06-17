import { useEffect, useMemo, useState } from "react";
import type { Dictionary, FrequentTerm, TranscriptRevision, TranscriptRevisionDiffItem } from "@local-stt/shared";
import { AlertCircle, ChevronDown, Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { SimpleConfirmDialog } from "@/components/shared-dialogs";
import {
  doubtItemKey,
  getDoubtContext,
  getDoubtSuggestedTerm,
  getDoubtTerm,
  getRevisionDiffItems,
  getVisibleDoubtItems,
  type JumpToSegmentHandler,
  type PendingIgnoreInput,
  type PendingTermInput,
} from "./shared";

export type BatchReplacePrompt = {
  from: string;
  to: string;
  remainingCount: number;
} | null;

export type FrequentTermOccurrence = FrequentTerm["occurrences"][number];

export type FrequentTermEditPrompt =
  | {
      source: "frequent_term";
      term: FrequentTerm;
      occurrence: FrequentTermOccurrence;
      scope: "current" | "all";
      replacement: string;
    }
  | {
      source: "doubt";
      term: string;
      segmentId: string;
      termStart: number;
      termEnd: number;
      context: string;
      replacement: string;
    }
  | null;

type PendingBulkAction =
  | {
      kind: "ignore";
      label: string;
      items: PendingIgnoreInput[];
    }
  | {
      kind: "add";
      label: string;
      items: PendingTermInput[];
    }
  | {
      kind: "postcheck-ignore";
      label: string;
      items: Array<{ revisionId: string; segmentId: string }>;
    };

function renderTermContext(context: string) {
  const match = context.match(/^(.*)\[(.*)](.*)$/);
  if (!match) {
    return context;
  }
  return (
    <>
      {match[1]}
      <mark className="rounded bg-yellow-200 px-1 text-foreground">{match[2]}</mark>
      {match[3]}
    </>
  );
}

export function FrequentTermsPanel({
  open,
  onToggle,
  threshold,
  onThresholdChange,
  terms,
  loading,
  highlightSeq,
  classifiedBy,
  aiFilterEnabled,
  onAiFilterChange,
  precheckStatus,
  precheckFailureCount,
  precheckBusy,
  onRunPrecheck,
  retryFailedBusy,
  onRetryFailedPrecheck,
  onContinueWithoutPrecheck,
  activeTerm,
  onLocate,
  onLocateOccurrence,
  onEditOccurrence,
  onEditDoubt,
  doubtRevision,
  postCheckRevision,
  postCheckActionBusy,
  onPostCheckAction,
  dictionaries,
  targetDictionaryId,
  onTargetDictionaryChange,
  ignoredKeys,
  adding,
  hasSucceededRevision,
  onAddToDictionary,
  onAddManyToDictionary,
  onIgnore,
  onIgnoreMany,
  onJumpToSegment,
  onGoToRevision,
}: {
  open: boolean;
  onToggle: () => void;
  threshold: number;
  onThresholdChange: (value: number) => void;
  terms: FrequentTerm[];
  loading: boolean;
  highlightSeq?: number;
  classifiedBy: "ai" | "fallback" | null;
  aiFilterEnabled: boolean;
  onAiFilterChange: (value: boolean) => void;
  precheckStatus: TranscriptRevision["status"] | null;
  precheckFailureCount: number;
  precheckBusy: boolean;
  onRunPrecheck: () => void;
  retryFailedBusy: boolean;
  onRetryFailedPrecheck: () => void;
  onContinueWithoutPrecheck: () => void;
  activeTerm: string | null;
  onLocate: (term: FrequentTerm) => void;
  onLocateOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence) => void;
  onEditOccurrence: (term: FrequentTerm, occurrence: FrequentTermOccurrence, scope: "current" | "all") => void;
  onEditDoubt: (item: TranscriptRevisionDiffItem) => void;
  doubtRevision: TranscriptRevision | null;
  postCheckRevision: TranscriptRevision | null;
  postCheckActionBusy: boolean;
  onPostCheckAction: (revisionId: string, segmentId: string, action: "accept" | "reject" | "regenerate") => Promise<void>;
  dictionaries: Dictionary[];
  targetDictionaryId: string;
  onTargetDictionaryChange: (value: string) => void;
  ignoredKeys: string[];
  adding: boolean;
  hasSucceededRevision: boolean;
  onAddToDictionary: (input: PendingTermInput) => Promise<void>;
  onAddManyToDictionary: (items: PendingTermInput[]) => Promise<void>;
  onIgnore: (key: string, input: { term?: string; segmentId?: string; source: "frequent_term" | "doubt" }) => void;
  onIgnoreMany: (items: PendingIgnoreInput[]) => Promise<void>;
  onJumpToSegment: JumpToSegmentHandler;
  onGoToRevision: () => void;
}) {
  const [expandedTerm, setExpandedTerm] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"doubts" | "terms" | "postcheck">("doubts");
  const [confirmAction, setConfirmAction] = useState<PendingBulkAction | null>(null);
  const [aiFilterConfirmOpen, setAiFilterConfirmOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [highlightActive, setHighlightActive] = useState(false);
  const doubtItems = doubtRevision ? getRevisionDiffItems(doubtRevision).filter((item) => item.kind === "question") : [];
  const visibleTerms = terms.filter((term) => !ignoredKeys.includes(`frequent_term:${term.term}:${term.firstSegmentId}`));
  const ignoredKeySet = useMemo(() => new Set(ignoredKeys), [ignoredKeys]);
  const visibleDoubts = getVisibleDoubtItems(doubtItems, ignoredKeySet);
  const postCheckItems = postCheckRevision?.hallucinationSegments ?? [];
  const visibleTermIgnores: PendingIgnoreInput[] = visibleTerms.map((term) => ({
    key: `frequent_term:${term.term}:${term.firstSegmentId}`,
    input: { term: term.term, segmentId: term.firstSegmentId, source: "frequent_term" },
  }));
  const visibleDoubtIgnores: PendingIgnoreInput[] = visibleDoubts.map((item) => ({
    key: doubtItemKey(item),
    input: { term: getDoubtTerm(item) || item.revisedText, segmentId: item.segmentId, source: "doubt" },
  }));
  const visibleTermAdds: PendingTermInput[] = targetDictionaryId
    ? visibleTerms.map((term) => ({
        term: term.term,
        dictionaryId: targetDictionaryId,
        segmentId: term.firstSegmentId,
        source: "frequent_term",
      }))
    : [];
  const visibleDoubtAdds: PendingTermInput[] = targetDictionaryId
    ? visibleDoubts
        .flatMap((item): PendingTermInput[] => {
          const term = getDoubtTerm(item);
          const suggestedTerm = getDoubtSuggestedTerm(item);
          return term
            ? [
                {
                  term,
                  dictionaryTerm: suggestedTerm || term,
                  replacement: suggestedTerm ? { from: term, to: suggestedTerm } : undefined,
                  dictionaryId: targetDictionaryId,
                  segmentId: item.segmentId,
                  source: "doubt",
                },
              ]
            : [];
        })
    : [];
  const pendingReviewCount = visibleTerms.length + visibleDoubts.length + postCheckItems.length;
  const tabs = [
    { key: "doubts" as const, label: "词组疑点", count: visibleDoubts.length },
    { key: "terms" as const, label: "高频热词", count: visibleTerms.length },
    { key: "postcheck" as const, label: "整理自检", count: postCheckItems.length },
  ];
  const currentTabLabel = tabs.find((tab) => tab.key === activeTab)?.label ?? "当前分组";
  const postCheckIgnoreItems =
    postCheckRevision
      ? postCheckItems
          .filter((item) => Boolean(item.segmentId))
          .map((item) => ({ revisionId: postCheckRevision.id, segmentId: item.segmentId! }))
      : [];
  const currentIgnoreCount =
    activeTab === "doubts" ? visibleDoubtIgnores.length : activeTab === "terms" ? visibleTermIgnores.length : postCheckIgnoreItems.length;
  const currentAddItems = activeTab === "doubts" ? visibleDoubtAdds : activeTab === "terms" ? visibleTermAdds : [];
  const canAddCurrentTab = activeTab === "doubts" || activeTab === "terms";
  const confirmDisabledTitle = !targetDictionaryId
    ? "先到上方“参考词库”下拉选择一个目标词库"
    : adding || bulkBusy
      ? "正在确认..."
      : undefined;

  useEffect(() => {
    if (!highlightSeq) {
      return;
    }
    setHighlightActive(true);
    const timer = window.setTimeout(() => setHighlightActive(false), 2000);
    return () => window.clearTimeout(timer);
  }, [highlightSeq]);

  const requestIgnoreCurrentTab = () => {
    if (activeTab === "postcheck") {
      setConfirmAction({ kind: "postcheck-ignore", label: currentTabLabel, items: postCheckIgnoreItems });
      return;
    }
    setConfirmAction({
      kind: "ignore",
      label: currentTabLabel,
      items: activeTab === "doubts" ? visibleDoubtIgnores : visibleTermIgnores,
    });
  };

  const requestAddCurrentTab = () => {
    setConfirmAction({ kind: "add", label: currentTabLabel, items: currentAddItems });
  };

  const confirmBulkAction = async () => {
    if (!confirmAction) {
      return;
    }
    setBulkBusy(true);
    try {
      if (confirmAction.kind === "ignore") {
        await onIgnoreMany(confirmAction.items);
      } else if (confirmAction.kind === "add") {
        await onAddManyToDictionary(confirmAction.items);
      } else {
        for (const item of confirmAction.items) {
          await onPostCheckAction(item.revisionId, item.segmentId, "accept");
        }
      }
      setConfirmAction(null);
    } catch {
      // Individual mutations already surface their own toast errors.
    } finally {
      setBulkBusy(false);
    }
  };
  const bulkReplacementCount =
    confirmAction?.kind === "add" ? confirmAction.items.filter((item) => Boolean(item.replacement)).length : 0;
  return (
    <section
      className={cn(
        "rounded-lg border bg-card transition-shadow duration-300",
        highlightActive && "animate-pulse ring-2 ring-primary/60"
      )}
    >
      <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={onToggle}>
        <div>
          <p className="font-medium">热词/疑点待处理</p>
          <p className="mt-1 text-xs text-muted-foreground">确认正确词，替换错误词；处理完再开始 AI 整理。</p>
        </div>
        <Badge variant="outline">{pendingReviewCount} 项</Badge>
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={precheckBusy} onClick={onRunPrecheck}>
              {precheckBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
              {precheckStatus === "succeeded" ? "重新核对词组" : "开始词组核对"}
            </Button>
            <Badge variant={classifiedBy === "ai" ? "secondary" : "outline"}>
              {formatFrequentTermsFilterStatus(classifiedBy, aiFilterEnabled)}
            </Badge>
            {aiFilterEnabled ? (
              <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => onAiFilterChange(false)}>
                切回本地候选
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => setAiFilterConfirmOpen(true)}>
                <Sparkles className="mr-2 h-4 w-4" />
                AI 过滤候选
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={onToggle}>
              收起
            </Button>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              参考词库
              <select
                className="h-9 min-w-40 rounded-md border bg-background px-2 text-sm text-foreground"
                value={targetDictionaryId}
                onChange={(event) => onTargetDictionaryChange(event.target.value)}
              >
                {dictionaries.length === 0 ? <option value="">暂无参考词库</option> : null}
                {dictionaries.map((dictionary) => (
                  <option key={dictionary.id} value={dictionary.id}>
                    {dictionary.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-sm text-muted-foreground">高频阈值</span>
            {[8, 10, 15].map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onThresholdChange(value)}
              >
                {value}
              </Button>
            ))}
            <Badge variant="secondary">当前 {threshold}</Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="sm" variant="outline">
                  更多
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {[3, 5, 7, 8, 10, 12, 15, 20].map((value) => (
                  <DropdownMenuItem key={value} onSelect={() => onThresholdChange(value)}>
                    {value}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {precheckStatus === "partial_failure" && (
            <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-medium">
                    <AlertCircle className="h-4 w-4" />
                    词组核对部分批次失败
                  </p>
                  <p className="mt-1 text-xs leading-5 text-amber-900">
                    LLM 在 {precheckFailureCount || "部分"} 个批次中没能成功识别。已识别到的疑点仍然有效，但完整性不能保证。
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={retryFailedBusy} onClick={onRetryFailedPrecheck}>
                    {retryFailedBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    重试失败批次
                  </Button>
                  <Button type="button" size="sm" onClick={onContinueWithoutPrecheck}>
                    跳过核对继续
                  </Button>
                </div>
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2 border-b pb-3">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                data-testid={`precheck-tab-${tab.key}`}
                className={cn(
                  "inline-flex min-h-9 items-center gap-2 rounded-md border px-3 text-sm",
                  activeTab === tab.key ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent"
                )}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
                <Badge variant="outline" className={activeTab === tab.key ? "border-primary-foreground/40 text-primary-foreground" : undefined}>
                  {tab.count}
                </Badge>
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={currentIgnoreCount === 0 || bulkBusy || postCheckActionBusy}
              onClick={requestIgnoreCurrentTab}
            >
              忽略当前分组全部
            </Button>
            {canAddCurrentTab && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!targetDictionaryId || currentAddItems.length === 0 || adding || bulkBusy}
                title={confirmDisabledTitle}
                onClick={requestAddCurrentTab}
              >
                {adding || bulkBusy ? "正在确认..." : "全部确认入库"}
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              当前 {currentTabLabel} {currentIgnoreCount} 项
            </span>
          </div>
          <div className="mt-3 max-h-96 overflow-auto rounded-md border">
            {activeTab === "doubts" && (
              visibleDoubts.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {precheckBusy ? "AI 词组核对进行中..." : "当前没有 AI 词组核对疑点。"}
                </p>
              ) : (
                <div className="divide-y">
                  {visibleDoubts.map((item) => {
                    const term = getDoubtTerm(item);
                    const suggestedTerm = getDoubtSuggestedTerm(item);
                    const dictionaryTerm = suggestedTerm || term;
                    const context = getDoubtContext(item, term);
                    const key = doubtItemKey(item);
                    const addTitle = dictionaryTerm ? confirmDisabledTitle : "旧核对结果没有拆出可入库词组，请重新核对词组或跳到片段处理";
                    const replaceTitle = suggestedTerm ? `将「${term}」替换为「${suggestedTerm}」` : "手动填写替换词";
                    return (
                      <div key={key} className="grid gap-2 border-l-4 border-red-400 bg-red-50 px-3 py-3 text-sm md:grid-cols-[minmax(0,1fr)_auto]">
                        <div>
                          <Badge variant="destructive">AI 词组核对</Badge>
                          <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[72px_minmax(0,1fr)]">
                            <dt className="text-xs text-muted-foreground">原词</dt>
                            <dd className="break-words font-semibold">{term || "未拆出"}</dd>
                            <dt className="text-xs text-muted-foreground">建议改成</dt>
                            <dd className="break-words font-semibold text-red-700">{suggestedTerm || "待确认"}</dd>
                          </dl>
                          {context ? <p className="mt-1 text-xs leading-5 text-muted-foreground">上下文：{context}</p> : null}
                          {!term ? <p className="mt-1 text-xs leading-5 text-muted-foreground">旧核对结果没有可入库词组，建议重新核对词组或跳到片段手动处理。</p> : null}
                          {term && !suggestedTerm ? <p className="mt-1 text-xs leading-5 text-muted-foreground">旧核对结果没有建议词；重新核对词组后会显示“建议改成”。</p> : null}
                          {item.note ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.note}</p> : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 md:justify-end">
                           <Button
                             type="button"
                             size="sm"
                             disabled={!dictionaryTerm || !targetDictionaryId || adding}
                             title={addTitle}
                             onClick={() =>
                               dictionaryTerm &&
                               void onAddToDictionary({
                                 term: term || dictionaryTerm,
                                 dictionaryTerm,
                                 replacement: suggestedTerm && term ? { from: term, to: suggestedTerm } : undefined,
                                 dictionaryId: targetDictionaryId,
                                 segmentId: item.segmentId,
                                 source: "doubt",
                               })
                             }
                           >
                             {adding ? "正在确认..." : suggestedTerm ? "确认并改原文" : "确认入库"}
                           </Button>
                          <Button type="button" size="sm" variant="outline" disabled={!term} title={replaceTitle} onClick={() => onEditDoubt(item)}>
                            {suggestedTerm ? "手动调整" : "手动改原文"}
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => onJumpToSegment(item.segmentId, undefined, "doubt", term || item.revisedText)}>
                            跳到片段
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => onIgnore(key, { term: term || item.revisedText, segmentId: item.segmentId, source: "doubt" })}>
                            忽略
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
            {activeTab === "terms" && (
              loading ? (
                <p className="p-3 text-sm text-muted-foreground">正在统计高频热词并筛除常用词...</p>
              ) : visibleTerms.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">当前阈值下暂无高频热词。</p>
              ) : (
                <div className="divide-y">
                  {visibleTerms.map((term) => {
                    const firstOccurrence = term.occurrences[0];
                    return (
                      <div key={term.term} className={cn("border-l-4 border-yellow-400 bg-yellow-50", activeTerm === term.term && "bg-yellow-100")}>
                        <div className="grid gap-3 px-3 py-2 text-sm lg:grid-cols-[minmax(0,1fr)_80px_minmax(360px,auto)] lg:items-center">
                          <button type="button" className="truncate text-left font-medium hover:underline" onClick={() => setExpandedTerm(expandedTerm === term.term ? null : term.term)}>
                            <span className="mr-2 text-xs">高频热词</span>
                            {term.term}
                            {term.category === "uncertain" ? <Badge variant="outline" className="ml-2">不确定</Badge> : null}
                          </button>
                          <span className="text-muted-foreground">{term.count} 次</span>
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              data-testid={`precheck-confirm-term-${term.firstSegmentId}`}
                              disabled={!targetDictionaryId || adding}
                              title={confirmDisabledTitle}
                              onClick={() => void onAddToDictionary({ term: term.term, dictionaryId: targetDictionaryId, segmentId: term.firstSegmentId, source: "frequent_term" })}
                            >
                              {adding ? "正在确认..." : "确认入库"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!firstOccurrence}
                              onClick={() => firstOccurrence && onEditOccurrence(term, firstOccurrence, "current")}
                            >
                              替换当前
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!firstOccurrence}
                              onClick={() => firstOccurrence && onEditOccurrence(term, firstOccurrence, "all")}
                            >
                              全部替换
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => onLocate(term)}>跳到片段</Button>
                            <Button type="button" size="sm" variant="ghost" data-testid={`precheck-ignore-term-${term.firstSegmentId}`} onClick={() => onIgnore(`frequent_term:${term.term}:${term.firstSegmentId}`, { term: term.term, segmentId: term.firstSegmentId, source: "frequent_term" })}>忽略</Button>
                          </div>
                        </div>
                        {expandedTerm === term.term && (
                          <div className="space-y-2 border-t bg-background/80 p-3">
                            {term.reason ? <p className="text-xs text-muted-foreground">AI 判断：{term.reason}</p> : null}
                            {term.occurrences.map((occurrence, index) => (
                              <div key={`${term.term}-${occurrence.segmentId}-${occurrence.termStart}-${index}`} className="rounded-md border p-3 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-medium">位置 {index + 1} · 第 {occurrence.segmentIdx + 1} 段</span>
                                  <div className="flex gap-2">
                                    <Button type="button" size="sm" variant="outline" onClick={() => onLocateOccurrence(term, occurrence)}>跳转音频</Button>
                                    <Button type="button" size="sm" onClick={() => onEditOccurrence(term, occurrence, "current")}>替换当前</Button>
                                  </div>
                                </div>
                                <p className="mt-2 text-xs leading-5 text-muted-foreground">{renderTermContext(occurrence.context)}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            )}
            {activeTab === "postcheck" && (
              !hasSucceededRevision ? (
                <div className="space-y-3 p-3 text-sm text-muted-foreground">
                  <p>
                    后置 AI 自检会在「逐句整理 / 通顺流畅 / 总结归纳」完成后自动运行，找出整理稿里可能瞎编、丢字或单位错乱的段落。先完成一次整理，再回来看这里。
                  </p>
                  <Button type="button" size="sm" variant="outline" onClick={onGoToRevision}>
                    去整理 ↓
                  </Button>
                </div>
              ) : !postCheckRevision ? (
                <p className="p-3 text-sm text-muted-foreground">整理完成后这里会显示 AI 自检结果。</p>
              ) : postCheckItems.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">最近一次整理的后置自检未发现需要处理的问题。</p>
              ) : (
                <div className="divide-y">
                  {postCheckItems.map((item, index) => (
                    <div key={`${item.segmentId ?? "none"}-${item.start}-${index}`} className="grid gap-2 border-l-4 border-amber-400 bg-amber-50 px-3 py-3 text-sm md:grid-cols-[minmax(0,1fr)_auto]">
                      <div>
                        <Badge variant="outline">后置自检</Badge>
                        <p className="mt-2 font-medium">{item.text || `疑点 ${index + 1}`}</p>
                        {item.reason ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.reason}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        {item.segmentId ? (
                          <Button type="button" size="sm" variant="outline" onClick={() => onJumpToSegment(item.segmentId!, undefined, undefined, item.text)}>
                            跳到片段
                          </Button>
                        ) : null}
                        {item.segmentId ? (
                          <>
                            <Button type="button" size="sm" variant="outline" disabled={postCheckActionBusy} onClick={() => void onPostCheckAction(postCheckRevision.id, item.segmentId!, "accept")}>接受</Button>
                            <Button type="button" size="sm" variant="outline" disabled={postCheckActionBusy} onClick={() => void onPostCheckAction(postCheckRevision.id, item.segmentId!, "reject")}>拒绝</Button>
                            <Button type="button" size="sm" variant="ghost" disabled={postCheckActionBusy} onClick={() => void onPostCheckAction(postCheckRevision.id, item.segmentId!, "regenerate")}>重新生成</Button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      )}
      {confirmAction && (
        <SimpleConfirmDialog
          title={confirmAction.kind === "add" ? (bulkReplacementCount > 0 ? `全部确认并改原文` : `全部确认入库`) : `忽略 ${confirmAction.label}`}
          description={
            confirmAction.kind === "add"
              ? bulkReplacementCount > 0
                ? `确认 ${confirmAction.items.length} 个${confirmAction.label}并写入当前目标词库，其中 ${bulkReplacementCount} 个会同步替换原文转写分段。已存在的词会跳过。`
                : `确认 ${confirmAction.items.length} 个${confirmAction.label}并写入当前目标词库？已存在的词会跳过，待确认项会从列表移除。`
              : `忽略 ${confirmAction.items.length} 个${confirmAction.label}？此操作不可恢复。`
          }
          busy={bulkBusy}
          busyLabel="处理中..."
          confirmLabel={confirmAction.kind === "add" ? (bulkReplacementCount > 0 ? "确认并改原文" : "全部确认入库") : "确认忽略"}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => void confirmBulkAction()}
        />
      )}
      {aiFilterConfirmOpen && (
        <SimpleConfirmDialog
          title="使用 AI 过滤高频候选？"
          description="这会调用当前 AI 服务，对本地高频候选再做一次分类，可能产生 AI 费用。默认的本地候选不会调用 AI。"
          busy={loading}
          busyLabel="过滤中..."
          confirmLabel="确认使用 AI"
          onCancel={() => setAiFilterConfirmOpen(false)}
          onConfirm={() => {
            setAiFilterConfirmOpen(false);
            onAiFilterChange(true);
          }}
        />
      )}
    </section>
  );
}

function formatFrequentTermsFilterStatus(classifiedBy: "ai" | "fallback" | null, aiFilterEnabled: boolean) {
  if (classifiedBy === "ai") {
    return "AI 已过滤";
  }
  if (aiFilterEnabled && classifiedBy === "fallback") {
    return "AI 过滤失败，已回退本地候选";
  }
  return "本地候选，不调用 AI";
}

export function BatchReplaceDialog({
  prompt,
  busy,
  onReplaceAll,
  onSkip,
  onCurrentOnly,
}: {
  prompt: NonNullable<BatchReplacePrompt>;
  busy: boolean;
  onReplaceAll: () => void;
  onSkip: () => void;
  onCurrentOnly: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">是否批量替换？</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          你刚把「{prompt.from}」改成「{prompt.to}」。这个词在稿子中还出现 {prompt.remainingCount} 次，是否一起替换？
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onSkip}>
            跳过
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onCurrentOnly}>
            仅处理当前
          </Button>
          <Button type="button" disabled={busy} onClick={onReplaceAll}>
            {busy ? "替换中..." : "全部替换"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function FrequentTermEditDialog({
  prompt,
  busy,
  onChange,
  onCancel,
  onSubmit,
}: {
  prompt: NonNullable<FrequentTermEditPrompt>;
  busy: boolean;
  onChange: (replacement: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const isDoubt = prompt.source === "doubt";
  const isReplaceAll = prompt.source === "frequent_term" && prompt.scope === "all";
  const term = prompt.source === "frequent_term" ? prompt.term.term : prompt.term;
  const context = prompt.source === "frequent_term" ? prompt.occurrence.context : prompt.context;
  const title = isDoubt ? "替换词组疑点" : isReplaceAll ? "全部替换高频热词" : "替换当前热词";
  const description = isReplaceAll
    ? `会把这个任务里所有「${term}」替换为下面的新词。`
    : "这里只替换当前片段里标出的这一处。";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {"当前要处理「"}
          {term}
          {"」。"}
          {description}
        </p>
        <div className="mt-4 rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">
          {renderTermContext(context)}
        </div>
        <label className="mt-4 block">
          <span className="text-sm font-medium">替换为</span>
          <textarea
            className="mt-2 min-h-24 w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring"
            value={prompt.replacement}
            onChange={(event) => onChange(event.target.value)}
            autoFocus
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button type="button" disabled={busy || !prompt.replacement.trim()} onClick={onSubmit}>
            {busy ? "替换中..." : isReplaceAll ? "全部替换" : "替换当前"}
          </Button>
        </div>
      </div>
    </div>
  );
}
