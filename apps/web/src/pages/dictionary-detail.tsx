import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type Table } from "@tanstack/react-table";
import { Link, Navigate, useParams } from "react-router-dom";
import type { CreateDictEntryRequest, CreateDictionaryRequest, DictEntry } from "@local-stt/shared";
import { Button } from "@/components/ui/button";
import { ImportConflictDialog, SimpleConfirmDialog } from "@/components/shared-dialogs";
import { triggerBrowserDownload } from "@/lib/download";
import { toUserErrorMessage } from "@/lib/error-messages";
import {
  createDictionaryEntry,
  deleteDictionaryEntry,
  dryRunImportDictionaryCsv,
  exportDictionaryCsv,
  getDictionary,
  importDictionaryCsv,
  listDictionaryEntries,
  updateDictionary,
  updateDictionaryEntry,
  type DictionaryImportDryRun,
} from "@/lib/api";
import { appTitle, toFirstUserErrorMessage, useDocumentTitle } from "./_shared";
import { emptyDictionaryForm, emptyEntryDraft, type DictionaryFormState, type EntryDraft } from "./_dictionary-shared";

export function DictionaryDetailPage() {
  const { id } = useParams<{ id: string }>();
  useDocumentTitle(`记忆 · ${appTitle}`);
  const queryClient = useQueryClient();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [form, setForm] = useState<DictionaryFormState>(emptyDictionaryForm);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ file: File; dryRun: DictionaryImportDryRun } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entryDraft, setEntryDraft] = useState<EntryDraft>(emptyEntryDraft);
  const [entryDeleteTarget, setEntryDeleteTarget] = useState<DictEntry | null>(null);

  const dictionaryQuery = useQuery({
    queryKey: ["dictionary", id],
    queryFn: () => getDictionary(id!),
    enabled: Boolean(id),
  });
  const entriesQuery = useQuery({
    queryKey: ["dictionary", id, "entries", query, page],
    queryFn: () => listDictionaryEntries(id!, { q: query || undefined, page, size: 20 }),
    enabled: Boolean(id),
  });

  useEffect(() => {
    const dictionary = dictionaryQuery.data;
    if (!dictionary) {
      return;
    }
    setForm({
      name: dictionary.name,
      scope: dictionary.scope,
      projectId: dictionary.projectId ?? "",
      description: dictionary.description ?? "",
      priority: String(dictionary.priority),
      enabled: dictionary.enabled,
    });
  }, [dictionaryQuery.data]);

  const invalidateDictionary = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["dictionaries"] }),
      queryClient.invalidateQueries({ queryKey: ["dictionary", id] }),
      queryClient.invalidateQueries({ queryKey: ["dictionary", id, "entries"] }),
    ]);
  };

  const updateMetaMutation = useMutation({
    mutationFn: (input: Partial<CreateDictionaryRequest>) => updateDictionary(id!, input),
    onSuccess: invalidateDictionary,
  });
  const createEntryMutation = useMutation({
    mutationFn: (input: CreateDictEntryRequest) => createDictionaryEntry(id!, input),
    onSuccess: async () => {
      setAddOpen(false);
      await invalidateDictionary();
    },
  });
  const updateEntryMutation = useMutation({
    mutationFn: ({ entryId, input }: { entryId: string; input: Partial<CreateDictEntryRequest> }) =>
      updateDictionaryEntry(entryId, input),
    onSuccess: async () => {
      setEditingId(null);
      await invalidateDictionary();
    },
  });
  const deleteEntryMutation = useMutation({
    mutationFn: deleteDictionaryEntry,
    onSuccess: async () => {
      setEntryDeleteTarget(null);
      await invalidateDictionary();
    },
  });
  const dryRunImportMutation = useMutation({
    mutationFn: (file: File) => dryRunImportDictionaryCsv(id!, file),
    onSuccess: (result, file) => {
      if (result.conflictCount > 0) {
        setPendingImport({ file, dryRun: result });
        return;
      }
      importMutation.mutate({ file, mode: "skip" });
    },
  });
  const importMutation = useMutation({
    mutationFn: ({ file, mode }: { file: File; mode: "skip" | "overwrite" }) => importDictionaryCsv(id!, file, mode),
    onSuccess: async () => {
      setPendingImport(null);
      await invalidateDictionary();
    },
  });
  const exportMutation = useMutation({
    mutationFn: () => exportDictionaryCsv(id!),
    onSuccess: (result) => triggerBrowserDownload(result.blob, result.filename),
  });

  const startEditing = useCallback((entry: DictEntry) => {
    setEditingId(entry.id);
    setEntryDraft(entryToDraft(entry));
  }, []);
  const saveEditing = useCallback(() => {
    if (!editingId) {
      return;
    }
    updateEntryMutation.mutate({ entryId: editingId, input: buildEntryInput(entryDraft) });
  }, [editingId, entryDraft, updateEntryMutation]);

  const columns = useMemo<ColumnDef<DictEntry>[]>(
    () => [
      {
        header: "错词",
        accessorKey: "pattern",
        cell: ({ row }) =>
          renderEntryCell(row.original, editingId, entryDraft, setEntryDraft, "pattern", saveEditing, () =>
            setEditingId(null)
          ),
      },
      {
        header: "正确词",
        accessorKey: "replacement",
        cell: ({ row }) =>
          renderEntryCell(row.original, editingId, entryDraft, setEntryDraft, "replacement", saveEditing, () =>
            setEditingId(null)
          ),
      },
      {
        header: "启用",
        accessorKey: "enabled",
        cell: ({ row }) => (
          <input
            type="checkbox"
            checked={row.original.enabled}
            onChange={(event) => updateEntryMutation.mutate({ entryId: row.original.id, input: { enabled: event.target.checked } })}
          />
        ),
      },
      {
        header: "操作",
        cell: ({ row }) => (
          <div className="flex gap-2">
            {editingId === row.original.id ? (
              <>
                <Button size="sm" onClick={saveEditing}>
                  保存
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                  取消
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline" onClick={() => startEditing(row.original)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setEntryDeleteTarget(row.original)}
                >
                  删除
                </Button>
              </>
            )}
          </div>
        ),
      },
    ],
    [editingId, entryDraft, saveEditing, startEditing, updateEntryMutation]
  );
  const table = useReactTable({
    data: entriesQuery.data?.items ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  if (dictionaryQuery.isLoading) {
    return <main className="mx-auto min-h-screen max-w-6xl px-6 py-8 text-sm text-muted-foreground">正在加载记忆...</main>;
  }

  if (dictionaryQuery.isError || !dictionaryQuery.data) {
    return <main className="mx-auto min-h-screen max-w-6xl px-6 py-8 text-sm text-destructive">记忆加载失败</main>;
  }

  const totalPages = Math.max(1, Math.ceil((entriesQuery.data?.total ?? 0) / 20));
  const isDefaultGlobalDictionary =
    dictionaryQuery.data.scope === "global" && dictionaryQuery.data.name === "通用词汇";

  if (isDefaultGlobalDictionary) {
    return <Navigate to="/dictionaries" replace />;
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link to="/dictionaries" className="text-sm text-muted-foreground hover:underline">
            返回记忆
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-normal">{dictionaryQuery.data.name}</h1>
          <p className="mt-2 text-sm text-muted-foreground">条目数：{dictionaryQuery.data.entryCount ?? 0}</p>
        </div>
      </header>

      {!isDefaultGlobalDictionary && (
        <section className="rounded-lg border p-5">
          <h2 className="text-lg font-medium">词典信息</h2>
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              updateMetaMutation.mutate(buildDictionaryInput(form));
            }}
          >
            <DictionaryFormFields form={form} onChange={setForm} />
            {updateMetaMutation.isError && (
              <p className="text-sm text-destructive">{toUserErrorMessage(updateMetaMutation.error, "词库保存失败，请稍后重试")}</p>
            )}
            <Button type="submit" disabled={updateMetaMutation.isPending}>
              {updateMetaMutation.isPending ? "正在保存..." : "保存词典信息"}
            </Button>
          </form>
        </section>
      )}

      <section className="rounded-lg border">
        <div className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-medium">条目</h2>
            <p className="text-xs text-muted-foreground">双击行可行内编辑，Esc 取消，Enter 保存。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="h-10 w-56 rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="搜索错词"
            />
            <Button type="button" onClick={() => setAddOpen(true)}>
              新增条目
            </Button>
            <Button type="button" variant="outline" onClick={() => importInputRef.current?.click()}>
              导入 CSV
            </Button>
            <input
              ref={importInputRef}
              className="hidden"
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  dryRunImportMutation.mutate(file);
                }
                event.currentTarget.value = "";
              }}
            />
            <Button type="button" variant="outline" disabled={exportMutation.isPending} onClick={() => exportMutation.mutate()}>
              导出 CSV
            </Button>
          </div>
        </div>
        {(createEntryMutation.isError ||
          updateEntryMutation.isError ||
          deleteEntryMutation.isError ||
          dryRunImportMutation.isError ||
          importMutation.isError) && (
          <p className="px-5 pt-4 text-sm text-destructive">
            {toFirstUserErrorMessage(
              [createEntryMutation.error, updateEntryMutation.error, deleteEntryMutation.error, dryRunImportMutation.error, importMutation.error],
              ""
            )}
          </p>
        )}
        <DataTable
          table={table}
          emptyText={entriesQuery.isLoading ? "正在加载条目..." : "还没有条目"}
          onRowDoubleClick={(entry) => startEditing(entry as DictEntry)}
        />
        <div className="flex items-center justify-between border-t px-5 py-3 text-sm text-muted-foreground">
          <span>
            第 {page} / {totalPages} 页，共 {entriesQuery.data?.total ?? 0} 条
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
              上一页
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      </section>

      {addOpen && (
        <EntryDialog
          title="新增条目"
          submitLabel={createEntryMutation.isPending ? "正在保存..." : "保存"}
          onClose={() => setAddOpen(false)}
          onSubmit={(input) => createEntryMutation.mutate(input)}
        />
      )}
      {entryDeleteTarget && (
        <SimpleConfirmDialog
          title={`确认删除「${entryDeleteTarget.pattern}」？`}
          description="删除后，这个词不会再作为热词参考。"
          busy={deleteEntryMutation.isPending}
          confirmLabel="删除"
          onCancel={() => setEntryDeleteTarget(null)}
          onConfirm={() => deleteEntryMutation.mutate(entryDeleteTarget.id)}
        />
      )}
      {pendingImport && (
        <ImportConflictDialog
          dryRun={pendingImport.dryRun}
          busy={importMutation.isPending}
          onCancel={() => setPendingImport(null)}
          onSkip={() => importMutation.mutate({ file: pendingImport.file, mode: "skip" })}
          onOverwrite={() => importMutation.mutate({ file: pendingImport.file, mode: "overwrite" })}
        />
      )}
    </main>
  );
}


function DataTable<T>({
  table,
  emptyText,
  onRowDoubleClick,
}: {
  table: Table<T>;
  emptyText: string;
  onRowDoubleClick?: (row: T) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <th key={header.id} className="px-4 py-3 font-medium">
                  {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y">
          {table.getRowModel().rows.length === 0 ? (
            <tr>
              <td className="px-4 py-6 text-center text-muted-foreground" colSpan={table.getAllLeafColumns().length}>
                {emptyText}
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                className="hover:bg-accent/40"
                onDoubleClick={() => onRowDoubleClick?.(row.original)}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-4 py-3 align-middle">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function DictionaryFormFields({
  form,
  onChange,
}: {
  form: DictionaryFormState;
  onChange: (next: DictionaryFormState) => void;
}) {
  const patchForm = (patch: Partial<DictionaryFormState>) => onChange({ ...form, ...patch });
  return (
    <div className="grid gap-4">
      <label className="block md:col-span-2">
        <span className="text-sm font-medium">名称</span>
        <input
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={form.name}
          onChange={(event) => patchForm({ name: event.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 pt-7 text-sm">
        <input type="checkbox" checked={form.enabled} onChange={(event) => patchForm({ enabled: event.target.checked })} />
        启用
      </label>
      <label className="block md:col-span-2">
        <span className="text-sm font-medium">描述</span>
        <textarea
          className="mt-2 min-h-24 w-full rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={form.description}
          onChange={(event) => patchForm({ description: event.target.value })}
        />
      </label>
    </div>
  );
}

function EntryDialog({
  title,
  submitLabel,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (input: CreateDictEntryRequest) => void;
}) {
  const [draft, setDraft] = useState<EntryDraft>(emptyEntryDraft);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4" role="dialog" aria-modal="true">
      <form
        className="w-full max-w-lg rounded-lg border bg-background p-5 shadow-xl"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(buildEntryInput(draft));
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="mt-4 space-y-4">
          <EntryDraftFields draft={draft} onChange={setDraft} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit">{submitLabel}</Button>
        </div>
      </form>
    </div>
  );
}

function EntryDraftFields({
  draft,
  onChange,
}: {
  draft: EntryDraft;
  onChange: (next: EntryDraft) => void;
}) {
  const patch = (next: Partial<EntryDraft>) => onChange({ ...draft, ...next });
  return (
    <>
      <label className="block">
        <span className="text-sm font-medium">错词</span>
        <input
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={draft.pattern}
          onChange={(event) => patch({ pattern: event.target.value })}
          autoFocus
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">正确词</span>
        <input
          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={draft.replacement}
          onChange={(event) => patch({ replacement: event.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => patch({ enabled: event.target.checked })} />
        启用
      </label>
    </>
  );
}

function renderEntryCell(
  entry: DictEntry,
  editingId: string | null,
  draft: EntryDraft,
  setDraft: (updater: (current: EntryDraft) => EntryDraft) => void,
  field: "pattern" | "replacement" | "priority",
  onSave: () => void,
  onCancel: () => void
) {
  if (editingId !== entry.id) {
    return <span>{field === "priority" ? entry.priority : entry[field]}</span>;
  }
  return (
    <input
      className="h-9 w-full rounded-md border px-2 text-sm outline-none focus:ring-2 focus:ring-ring"
      type={field === "priority" ? "number" : "text"}
      value={draft[field]}
      onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))}
      onKeyDown={(event) =>
        handleEntryEditKey(event, onSave, () => {
          setDraft(() => entryToDraft(entry));
          onCancel();
        })
      }
      autoFocus={field === "pattern"}
    />
  );
}

function handleEntryEditKey(event: ReactKeyboardEvent, onSave: () => void, onCancel: () => void) {
  if (event.key === "Enter") {
    event.preventDefault();
    onSave();
  }
  if (event.key === "Escape") {
    event.preventDefault();
    onCancel();
  }
}

function buildDictionaryInput(form: DictionaryFormState): CreateDictionaryRequest {
  return {
    name: form.name.trim(),
    scope: form.scope,
    projectId: form.scope === "project" ? form.projectId || null : null,
    description: form.description.trim() || null,
    enabled: form.enabled,
    priority: Number.parseInt(form.priority || "100", 10),
  };
}

function buildEntryInput(draft: EntryDraft): CreateDictEntryRequest {
  return {
    pattern: draft.pattern.trim(),
    replacement: draft.replacement.trim(),
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled: draft.enabled,
    note: null,
  };
}

function entryToDraft(entry: DictEntry): EntryDraft {
  return {
    pattern: entry.pattern,
    replacement: entry.replacement,
    matchType: entry.matchType,
    caseSensitive: entry.caseSensitive,
    priority: String(entry.priority),
    enabled: entry.enabled,
    note: entry.note ?? "",
  };
}