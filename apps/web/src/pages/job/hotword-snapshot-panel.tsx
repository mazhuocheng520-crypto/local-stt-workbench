import type { TranscriptJob } from "@local-stt/shared";
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatTransportName } from "../_shared";
import { formatProviderName } from "./shared";

export function JobHotwordSnapshotPanel({ job }: { job: TranscriptJob }) {
  const snapshot = job.hotwordSnapshot;
  if (!snapshot) {
    return (
      <section data-testid="hotword-snapshot-panel" className="rounded-lg border bg-card/95 px-4 py-3 text-sm shadow-sm backdrop-blur">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <div>
            <p className="font-medium">本次热词快照</p>
            <JobRuntimeBadges job={job} />
            <p className="mt-1 text-muted-foreground">
              这个任务只记录到热词数量 {job.hotwordCount ?? 0}，没有完整快照。新创建的任务会保存“本次实际使用了哪些已确认热词”。
            </p>
          </div>
        </div>
      </section>
    );
  }

  const groups = snapshot.items.reduce((result, item) => {
    const key = item.sourceLabel || formatJobHotwordSource(item.source);
    const current = result.get(key) ?? [];
    current.push(item);
    result.set(key, current);
    return result;
  }, new Map<string, typeof snapshot.items>());
  const visibleItems = snapshot.items.slice(0, 80);

  return (
    <section data-testid="hotword-snapshot-panel" className="rounded-lg border bg-card/95 px-4 py-3 shadow-sm backdrop-blur">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-sm font-medium">本次热词快照</p>
          <JobRuntimeBadges job={job} />
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            创建任务时已固定快照，只把已确认热词传给识别引擎。后续词库变化不会改写这次任务的记录。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="success">已传入 {snapshot.includedCount}</Badge>
          {snapshot.filteredCount > 0 ? <Badge variant="warning">格式拦截 {snapshot.filteredCount}</Badge> : null}
          {snapshot.clippedCount > 0 ? <Badge variant="warning">超上限 {snapshot.clippedCount}</Badge> : null}
          <Badge variant="outline">{formatHotwordSnapshotTime(snapshot.generatedAt)}</Badge>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
        {Array.from(groups.entries()).map(([label, items]) => (
          <span key={label} className="rounded-full border bg-background px-2.5 py-1">
            {label} {items.length}
          </span>
        ))}
      </div>
      {visibleItems.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">本次没有可传入的已确认热词。</p>
      ) : (
        <div className="mt-3 max-h-28 overflow-auto rounded-md border bg-background p-2">
          <div className="flex flex-wrap gap-1.5">
            {visibleItems.map((item) => (
              <span key={`${item.source}:${item.word}`} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" title={item.sourceLabel}>
                {item.word}
              </span>
            ))}
            {snapshot.items.length > visibleItems.length ? (
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                还有 {snapshot.items.length - visibleItems.length} 个
              </span>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function JobRuntimeBadges({ job }: { job: TranscriptJob }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <Badge variant="outline" className="font-normal">
        {formatProviderName(job.provider)}
      </Badge>
      <Badge variant={job.transport === "flash" ? "info" : "secondary"} className="font-normal">
        {formatTransportName(job.transport)}
      </Badge>
      <Badge variant="outline" className="font-normal">
        已应用 {job.hotwordCount ?? 0} 个热词
      </Badge>
    </div>
  );
}

function formatJobHotwordSource(source: NonNullable<TranscriptJob["hotwordSnapshot"]>["items"][number]["source"]) {
  if (source === "common_dictionary") return "通用词汇";
  if (source === "selected_dictionary") return "本次选择词典";
  if (source === "reference_material") return "关联参考资料";
  return "项目术语";
}

function formatHotwordSnapshotTime(value: string) {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) {
    return "快照时间未知";
  }
  return time.toLocaleString("zh-CN", { hour12: false });
}
