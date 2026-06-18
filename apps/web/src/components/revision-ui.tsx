import { Copy, FileDown, Loader2, Sparkles } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type {
  RevisionEstimate,
  TranscriptRevision,
  TranscriptRevisionArticle,
  TranscriptRevisionDiffItem,
  TranscriptSummaryResult,
} from "@local-stt/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ExternalServiceDisclosure } from "@/components/external-service-disclosure";
import { cn } from "@/lib/utils";

function isRevisionArticleDiff(diff: TranscriptRevision["diff"]): diff is TranscriptRevisionArticle {
  return !Array.isArray(diff) && typeof diff.article === "string" && Array.isArray(diff.chapters);
}

function getRevisionDiffItems(revision: TranscriptRevision): TranscriptRevisionDiffItem[] {
  return Array.isArray(revision.diff) ? revision.diff : [];
}

export function RevisionCompareView({
  revision,
  loading,
  busy,
  onSetAccepted,
  onApply,
  onJumpToMs,
}: {
  revision: TranscriptRevision | null;
  loading: boolean;
  busy: boolean;
  onSetAccepted: (
    revision: TranscriptRevision,
    items: Array<Pick<TranscriptRevisionDiffItem, "segmentId" | "accepted">>
  ) => void;
  onApply: (revision: TranscriptRevision) => void;
  onJumpToMs?: (ms: number) => void;
}) {
  if (loading) {
    return <p className="p-4 text-sm text-muted-foreground">正在加载 AI 整理任务...</p>;
  }

  if (!revision) {
    return <p className="p-4 text-sm text-muted-foreground">还没有 AI 整理结果。点击顶部按钮开始。</p>;
  }

  if (revision.status === "pending" || revision.status === "running") {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        AI 整理中，请稍等...
      </div>
    );
  }

  if (revision.status === "failed") {
    return <p className="p-4 text-sm text-destructive">{revision.errorMessage ?? "AI 整理失败"}</p>;
  }

  if (revision.mode === "summary") {
    return <SummaryResultView revision={revision} onJumpToMs={onJumpToMs} />;
  }

  if (revision.mode === "doubts") {
    return (
      <QuestionResultView
        revision={revision}
        busy={busy}
        onSetAccepted={onSetAccepted}
        onApply={onApply}
      />
    );
  }

  return (
    <DiffResultView
      revision={revision}
      busy={busy}
      onSetAccepted={onSetAccepted}
      onApply={onApply}
    />
  );
}

function DiffResultView({
  revision,
  busy,
  onSetAccepted,
  onApply,
}: {
  revision: TranscriptRevision;
  busy: boolean;
  onSetAccepted: (
    revision: TranscriptRevision,
    items: Array<Pick<TranscriptRevisionDiffItem, "segmentId" | "accepted">>
  ) => void;
  onApply: (revision: TranscriptRevision) => void;
}) {
  const diff = getRevisionDiffItems(revision);
  const changedItems = diff.filter((item) => item.originalText !== item.revisedText);
  const unchangedItems = diff.filter((item) => item.originalText === item.revisedText);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const visibleItems = useMemo(() => (showUnchanged ? diff : changedItems), [changedItems, diff, showUnchanged]);
  const acceptedCount = diff.filter((item) => item.accepted === true).length;

  if (isRevisionArticleDiff(revision.diff)) {
    return <ArticleResultView revision={revision} />;
  }

  return (
    <div className="flex h-[calc(100dvh-178px)] min-h-[520px] flex-col">
      <ResultToolbar
        left={
          <>
            {formatRevisionModeName(revision.mode)}：共 {diff.length} 段，变化 {changedItems.length} 段，已接受 {acceptedCount} 段
            {revision.finalCost !== null && <span className="ml-2">实际费用约 {formatRevisionCost(revision)}</span>}
          </>
        }
      >
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onSetAccepted(revision, diff.map((item) => ({ segmentId: item.segmentId, accepted: true })))}
        >
          一键全部接受
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onSetAccepted(revision, diff.map((item) => ({ segmentId: item.segmentId, accepted: false })))}
        >
          一键全部拒绝
        </Button>
        {unchangedItems.length > 0 && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => setShowUnchanged((current) => !current)}>
            {showUnchanged ? "折叠未修改段" : "展开全部"}
          </Button>
        )}
        <Button type="button" disabled={busy || acceptedCount === 0} onClick={() => onApply(revision)}>
          {busy ? "处理中..." : "应用已勾选的修订"}
        </Button>
      </ResultToolbar>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="space-y-3">
          {!showUnchanged && unchangedItems.length > 0 && (
            <button
              type="button"
              className="w-full rounded-md border border-dashed bg-muted/20 px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent"
              onClick={() => setShowUnchanged(true)}
            >
              {unchangedItems.length} 段未修改，点击展开查看全部。
            </button>
          )}
          {visibleItems.length === 0 ? (
            <p className="rounded-md border bg-muted/20 p-4 text-sm text-muted-foreground">AI 没有发现需要修改的段。</p>
          ) : visibleItems.map((item) => {
            const index = diff.findIndex((candidate) => candidate.segmentId === item.segmentId);
            const changed = item.originalText !== item.revisedText;
            return (
              <div key={item.segmentId} className={cn("rounded-md border p-3", changed ? "bg-yellow-50" : "bg-muted/20")}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-xs text-muted-foreground">第 {index + 1} 段</span>
                  <AcceptButtons revision={revision} item={item} busy={busy || !changed} onSetAccepted={onSetAccepted} />
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <TextPanel title="原文" text={item.originalText} />
                  <TextPanel title="整理后" text={item.revisedText} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ArticleResultView({ revision }: { revision: TranscriptRevision }) {
  const article = isRevisionArticleDiff(revision.diff) ? revision.diff : null;
  if (!article) {
    return <p className="p-4 text-sm text-muted-foreground">暂无整理稿内容。</p>;
  }

  return (
    <div className="h-[calc(100dvh-178px)] min-h-[520px] overflow-auto p-4">
      <article className="whitespace-pre-wrap text-base leading-7">{article.article}</article>
      {article.chapters.length > 0 && (
        <aside className="mt-4 border-t pt-4">
          <h3 className="text-sm font-medium">章节</h3>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {article.chapters.map((chapter) => (
              <li key={`${chapter.anchorSegmentId}-${chapter.title}`}>{chapter.title}</li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}

function QuestionResultView({
  revision,
  busy,
  onSetAccepted,
  onApply,
}: {
  revision: TranscriptRevision;
  busy: boolean;
  onSetAccepted: (
    revision: TranscriptRevision,
    items: Array<Pick<TranscriptRevisionDiffItem, "segmentId" | "accepted">>
  ) => void;
  onApply: (revision: TranscriptRevision) => void;
}) {
  const questions = getRevisionDiffItems(revision);
  const acceptedCount = questions.filter((item) => item.accepted === true).length;

  return (
    <div className="flex h-[calc(100dvh-178px)] min-h-[520px] flex-col">
      <ResultToolbar
        left={
          <>
            疑点标注：发现 {questions.length} 处需要确认
            {revision.finalCost !== null && <span className="ml-2">实际费用约 {formatRevisionCost(revision)}</span>}
          </>
        }
      >
        <Button
          type="button"
          variant="outline"
          disabled={busy || questions.length === 0}
          onClick={() => onSetAccepted(revision, questions.map((item) => ({ segmentId: item.segmentId, accepted: false })))}
        >
          全部保留原文
        </Button>
        <Button type="button" disabled={busy || acceptedCount === 0} onClick={() => onApply(revision)}>
          {busy ? "处理中..." : "应用已采纳建议"}
        </Button>
      </ResultToolbar>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {questions.length === 0 ? (
          <p className="rounded-md border bg-muted/20 p-4 text-sm text-muted-foreground">AI 没发现明显疑点。</p>
        ) : (
          <div className="space-y-3">
            {questions.map((item, index) => (
              <div key={item.segmentId} className="rounded-md border bg-orange-50 p-3">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">待确认 {index + 1}</Badge>
                    <span className="text-xs text-muted-foreground">{item.note ?? "AI 认为这里需要人工确认"}</span>
                  </div>
                  <AcceptButtons revision={revision} item={item} busy={busy} onSetAccepted={onSetAccepted} />
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <TextPanel title="原文" text={item.originalText} />
                  <TextPanel title="AI 建议" text={item.revisedText} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryResultView({ revision, onJumpToMs }: { revision: TranscriptRevision; onJumpToMs?: (ms: number) => void }) {
  const result = revision.contentJson as TranscriptSummaryResult | null;
  if (!result) {
    return <p className="p-4 text-sm text-muted-foreground">总结归纳结果为空。</p>;
  }
  const markdown = buildSummaryMarkdown(result);

  return (
    <div className="h-[calc(100dvh-178px)] min-h-[520px] overflow-auto p-4">
      <div className="space-y-4">
        <section className="rounded-lg border bg-muted/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground">总结归纳</p>
              <h2 className="mt-1 text-xl font-semibold">全文概要</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              {revision.finalCost !== null && <Badge variant="outline">实际费用约 {formatRevisionCost(revision)}</Badge>}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void navigator.clipboard?.writeText(markdown)}
              >
                <Copy className="mr-2 h-4 w-4" />
                复制全文
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadText(markdown, `总结归纳-${new Date(revision.createdAt).toISOString().slice(0, 10)}.md`)
                }
              >
                <FileDown className="mr-2 h-4 w-4" />
                导出笔记格式 (.md)
              </Button>
            </div>
          </div>
          <p className="mt-3 text-sm leading-6">{result.overview}</p>
        </section>

        <section className="rounded-lg border p-4">
          <h3 className="font-semibold">章节速览</h3>
          <div className="mt-3 space-y-3">
            {result.chapters.map((chapter, index) => (
              <div key={`${chapter.title}-${index}`} className="rounded-md border bg-background p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-medium">{chapter.title}</h4>
                  <button
                    type="button"
                    className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => onJumpToMs?.(chapter.startMs)}
                  >
                    {formatHhMmSs(chapter.startMs)} - {formatHhMmSs(chapter.endMs)}
                  </button>
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6">
                  {chapter.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-lg border p-4">
          <h3 className="font-semibold">要点回顾</h3>
          {result.keyPoints.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">暂无要点。</p>
          ) : (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6">
              {result.keyPoints.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border p-4">
            <h3 className="font-semibold">专业术语</h3>
            <div className="mt-3 space-y-2">
              {result.terms.length === 0 ? (
                <p className="text-sm text-muted-foreground">暂无术语。</p>
              ) : (
                result.terms.map((term) => (
                  <div key={term.term} className="rounded-md bg-muted/30 p-3 text-sm">
                    <p className="font-medium">{term.term}</p>
                    <p className="mt-1 text-muted-foreground">{term.explanation}</p>
                  </div>
                ))
              )}
            </div>
          </div>
          <div className="rounded-lg border p-4">
            <h3 className="font-semibold">待办事项</h3>
            {result.actionItems.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">暂无待办。</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm leading-6">
                {result.actionItems.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" aria-label={`待办：${item}`} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function ResultToolbar({ left, children }: { left: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
      <div className="text-sm text-muted-foreground">{left}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function AcceptButtons({
  revision,
  item,
  busy,
  onSetAccepted,
}: {
  revision: TranscriptRevision;
  item: TranscriptRevisionDiffItem;
  busy: boolean;
  onSetAccepted: (
    revision: TranscriptRevision,
    items: Array<Pick<TranscriptRevisionDiffItem, "segmentId" | "accepted">>
  ) => void;
}) {
  return (
    <div className="flex gap-2">
      <Button
        size="sm"
        variant={item.accepted === true ? "default" : "outline"}
        disabled={busy}
        onClick={() => onSetAccepted(revision, [{ segmentId: item.segmentId, accepted: true }])}
      >
        接受
      </Button>
      <Button
        size="sm"
        variant={item.accepted === false ? "default" : "outline"}
        disabled={busy}
        onClick={() => onSetAccepted(revision, [{ segmentId: item.segmentId, accepted: false }])}
      >
        拒绝
      </Button>
    </div>
  );
}

function TextPanel({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded border bg-background p-3 text-sm leading-6">
      <p className="mb-2 text-xs text-muted-foreground">{title}</p>
      {text}
    </div>
  );
}

function buildSummaryMarkdown(result: TranscriptSummaryResult) {
  const chapters = result.chapters
    .map(
      (chapter) =>
        `## ${chapter.title}\n\n时间：${formatHhMmSs(chapter.startMs)} - ${formatHhMmSs(chapter.endMs)}\n\n${chapter.points
          .map((point) => `- ${point}`)
          .join("\n")}`
    )
    .join("\n\n");
  const keyPoints = result.keyPoints.length ? result.keyPoints.map((point) => `- ${point}`).join("\n") : "暂无";
  const actionItems = result.actionItems.length ? result.actionItems.map((item) => `- [ ] ${item}`).join("\n") : "暂无";
  const terms = result.terms.length
    ? result.terms.map((term) => `- **${term.term}**：${term.explanation}`).join("\n")
    : "暂无";
  return `# 总结归纳\n\n## 全文概要\n\n${result.overview}\n\n${chapters}\n\n## 要点回顾\n\n${keyPoints}\n\n## 待办事项\n\n${actionItems}\n\n## 专业术语\n\n${terms}\n`;
}

function downloadText(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RevisionEstimateDialog({
  estimate,
  busy,
  onCancel,
  onConfirm,
}: {
  estimate: RevisionEstimate;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">确认生成 {formatRevisionModeName(estimate.mode)}</h2>
        </div>
        <div className="mt-4 space-y-2 rounded-md border bg-muted/20 p-3 text-sm">
          <p>当前模型：{estimate.model}</p>
          <p>整理模式：{formatRevisionModeName(estimate.mode)}</p>
          <p>分段数量：{estimate.segmentCount}</p>
          <p>预估输入 token：{formatTokenCount(estimate.inputTokens)}</p>
          <p>预估总 token：{formatTokenCount(estimate.totalTokens)}</p>
          <p className="font-medium">预计花费：{formatEstimateCostRange(estimate)}</p>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {estimate.pricingNote || "费用按当前模型和 token 档位估算，实际费用以最终消耗为准。"}
        </p>
        <ExternalServiceDisclosure kind="ai-estimate" compact className="mt-3" />
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button type="button" data-testid="revision-estimate-confirm" onClick={onConfirm} disabled={busy}>
            {busy ? "正在创建..." : "确认并生成"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function formatRevisionModeName(mode: string) {
  if (mode === "verbatim" || mode === "sentence") {
    return "逐句整理";
  }
  if (mode === "polished" || mode === "fluent" || mode === "smooth") {
    return "通顺流畅整理";
  }
  if (mode === "summary") {
    return "总结归纳";
  }
  if (mode === "doubts" || mode === "suspicious") {
    return "疑点标注";
  }
  return "AI 整理";
}

function formatHhMmSs(valueMs: number) {
  const totalSeconds = Math.max(0, Math.floor(valueMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
}

function formatTokenCount(value: number) {
  if (value >= 10000) {
    return `${(value / 10000).toFixed(1)} 万`;
  }
  return value.toLocaleString("zh-CN");
}

function formatMoney(value: number) {
  return value.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".00");
}

function formatEstimateCostRange(estimate: RevisionEstimate) {
  const currency = estimate.estimatedCostCurrency ?? inferCostCurrency(estimate.provider, estimate.model);
  const low = estimate.estimatedCostLow && estimate.estimatedCostLow > 0 ? estimate.estimatedCostLow : estimate.estimatedCost;
  const high = estimate.estimatedCostHigh && estimate.estimatedCostHigh > 0 ? estimate.estimatedCostHigh : estimate.estimatedCost;
  const lowText = formatCostValue(low, currency);
  const highText = formatCostValue(high, currency);
  return lowText === highText ? highText : `${lowText} - ${highText}`;
}

function formatRevisionCost(revision: TranscriptRevision) {
  return formatCostValue(revision.finalCost ?? 0, inferCostCurrency(revision.provider, revision.model));
}

function formatCostValue(value: number, currency: "CNY" | "USD") {
  return `${currency === "USD" ? "$" : "¥"}${formatMoney(value)}`;
}

function inferCostCurrency(provider: string, model: string): "CNY" | "USD" {
  const normalizedProvider = provider.toLowerCase();
  const normalizedModel = model.toLowerCase();
  return normalizedProvider === "volcengine" || normalizedModel.includes("doubao") ? "CNY" : "USD";
}
