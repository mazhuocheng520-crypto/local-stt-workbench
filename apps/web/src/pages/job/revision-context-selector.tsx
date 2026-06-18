import { useState } from "react";
import type { Dictionary, ReferenceMaterial } from "@local-stt/shared";
import { Link } from "react-router-dom";
import { BookOpen, ChevronDown, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type RevisionContextSelection = {
  dictionaryIds?: string[];
  referenceIds?: string[];
};

export function RevisionContextSelector({
  dictionaries,
  commonDictionaries,
  references,
  selectedDictionaryIds,
  selectedReferenceIds,
  saving,
  onToggleDictionary,
  onToggleReference,
  onRefresh,
}: {
  dictionaries: Dictionary[];
  commonDictionaries: Dictionary[];
  references: ReferenceMaterial[];
  selectedDictionaryIds: string[];
  selectedReferenceIds: string[];
  saving: boolean;
  onToggleDictionary: (id: string) => void;
  onToggleReference: (id: string) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"dictionaries" | "references" | "common">("dictionaries");
  const selectedDictionaryCount = selectedDictionaryIds.length;
  const selectedReferenceCount = selectedReferenceIds.length;
  const availableDictionaryCount = dictionaries.length;
  const selectedDictionaryTerms = dictionaries
    .filter((dictionary) => selectedDictionaryIds.includes(dictionary.id))
    .reduce((sum, dictionary) => sum + dictionaryTermCount(dictionary), 0);
  const selectedReferenceTerms = references
    .filter((reference) => selectedReferenceIds.includes(reference.id))
    .reduce((sum, reference) => sum + referenceTermCount(reference), 0);
  const commonTermCount = commonDictionaries.reduce((sum, dictionary) => sum + dictionaryTermCount(dictionary), 0);
  const estimatedTerms = selectedDictionaryTerms + selectedReferenceTerms + commonTermCount;
  const tabs = [
    { key: "dictionaries" as const, label: "参考词库", count: dictionaries.length },
    { key: "references" as const, label: "参考资料", count: references.length },
    { key: "common" as const, label: "通用词汇", count: commonDictionaries.length },
  ];
  return (
    <div className="basis-full rounded-lg border bg-background/80">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          {saving ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <BookOpen className="h-4 w-4 text-muted-foreground" />}
          <span className="font-medium">本次参考</span>
          <Badge variant={selectedDictionaryCount > 0 ? "secondary" : "outline"}>
            已选词库 {selectedDictionaryCount}/{availableDictionaryCount}
          </Badge>
          <Badge variant="outline">资料 {selectedReferenceCount}</Badge>
          <Badge variant="outline">通用 {commonDictionaries.length}</Badge>
          <span className="truncate text-xs text-muted-foreground">约 {estimatedTerms} 个词</span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen((current) => !current)}>
          {open ? "收起" : "调整"}
          <ChevronDown className={cn("ml-2 h-4 w-4", open && "rotate-180")} />
        </Button>
      </div>
      {open && (
        <div className="grid border-t md:grid-cols-[180px_minmax(0,1fr)]">
          <div className="border-b p-2 md:border-b-0 md:border-r">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm",
                  tab === item.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
                onClick={() => setTab(item.key)}
              >
                <span>{item.label}</span>
                <span className="text-xs opacity-80">{item.count}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0 p-3">
            <div className="max-h-72 space-y-2 overflow-auto pr-1">
              {tab === "dictionaries" &&
                (dictionaries.length === 0 ? (
                  <ReferenceContextEmptyState label="词库" onRefresh={onRefresh} />
                ) : (
                  dictionaries.map((dictionary) => (
                    <ReferenceContextCard
                      key={dictionary.id}
                      name={dictionary.name}
                      count={dictionaryTermCount(dictionary)}
                      updatedAt={dictionary.updatedAt}
                      checked={selectedDictionaryIds.includes(dictionary.id)}
                      onToggle={() => onToggleDictionary(dictionary.id)}
                    />
                  ))
                ))}
              {tab === "references" &&
                (references.length === 0 ? (
                  <ReferenceContextEmptyState label="参考资料" onRefresh={onRefresh} />
                ) : (
                  references.map((reference) => (
                    <ReferenceContextCard
                      key={reference.id}
                      name={reference.name}
                      count={referenceTermCount(reference)}
                      updatedAt={reference.updatedAt}
                      checked={selectedReferenceIds.includes(reference.id)}
                      onToggle={() => onToggleReference(reference.id)}
                    />
                  ))
                ))}
              {tab === "common" &&
                (commonDictionaries.length === 0 ? (
                  <ReferenceContextEmptyState label="通用词汇" onRefresh={onRefresh} />
                ) : (
                  commonDictionaries.map((dictionary) => (
                    <ReferenceContextCard
                      key={dictionary.id}
                      name={dictionary.name}
                      count={dictionaryTermCount(dictionary)}
                      updatedAt={dictionary.updatedAt}
                      checked
                      readOnly
                    />
                  ))
                ))}
            </div>
            <p className="mt-3 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              本次整理将合并 {selectedDictionaryCount} 个已选词库 + {selectedReferenceCount} 个资料 + {commonDictionaries.length} 个通用词库的热词，约 {estimatedTerms} 个词。
              {availableDictionaryCount > 0 && selectedDictionaryCount === 0 ? " 当前没有选中项目/专业词库，可点“调整”加入。" : ""}
            </p>
          </div>
        </div>
      )}
    </div>
  );

}

function ReferenceContextEmptyState({ label, onRefresh }: { label: string; onRefresh: () => void }) {
  return (
    <div className="rounded-md border px-3 py-4 text-sm text-muted-foreground">
      <p>本工作区还没有可选{label}，先到记忆中心创建。</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" asChild>
          <Link to="/app/dictionaries">去记忆中心 →</Link>
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onRefresh}>
          刷新列表
        </Button>
      </div>
    </div>
  );
}

function ReferenceContextCard({
  name,
  count,
  updatedAt,
  checked,
  readOnly,
  onToggle,
}: {
  name: string;
  count: number;
  updatedAt: string;
  checked: boolean;
  readOnly?: boolean;
  onToggle?: () => void;
}) {
  return (
    <label className={cn("flex items-center gap-3 rounded-md border bg-card px-3 py-2 text-sm", readOnly ? "opacity-80" : "cursor-pointer hover:bg-accent")}>
      <input type="checkbox" className="h-4 w-4" checked={checked} disabled={readOnly} onChange={onToggle} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {count} 个词 · 更新于 {formatShortDate(updatedAt)}
        </span>
      </span>
    </label>
  );
}

function dictionaryTermCount(dictionary: Dictionary) {
  return dictionary.entryCount ?? 0;
}

function referenceTermCount(reference: ReferenceMaterial) {
  return reference.termCount ?? reference.terms?.length ?? 0;
}

function formatShortDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "-";
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
