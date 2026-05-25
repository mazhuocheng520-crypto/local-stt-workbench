import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Brain, FolderTree, Trash2 } from "lucide-react";
import type {
  CreateDictEntryRequest,
  CreateDictionaryRequest,
  DictEntry,
  Dictionary,
  ErrorCorrection,
  ProjectTerm,
} from "@local-stt/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/loading-skeleton";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import { toUserErrorMessage } from "@/lib/error-messages";
import { triggerBrowserDownload } from "@/lib/download";
import {
  ImportConflictDialog,
  SimpleConfirmDialog,
  StrongNumberConfirmDialog,
} from "@/components/shared-dialogs";
import {
  addErrorCorrectionToDictionary,
  bulkCreateDictionaryEntries,
  bulkProjectTermsToDictionary,
  createDictionary,
  deleteDictionary,
  deleteDictionaryEntry,
  dryRunDictionaryEntries,
  dryRunImportDictionaryCsv,
  exportDictionaryCsv,
  getPersonalMemory,
  ignoreErrorCorrection,
  importDictionaryCsv,
  listErrorCorrections,
  listDictionaries,
  listDictionaryEntries,
  listProjects,
  listProjectTerms,
  savePersonalMemory,
  updateProjectTerm,
  updateDictionary,
  updateDictionaryEntry,
  type DictionaryImportDryRun,
} from "@/lib/api";
import { appTitle, toFirstUserErrorMessage, useDocumentTitle } from "./_shared";

const suggestedDictionaryCategories = ["农资品牌词", "玉米品种词", "农药肥料词", "人名地名", "直播口头词"];
const personalMemorySections = [
  { key: "who", title: "我是谁 / 公司是谁", heading: "我是谁" },
  { key: "business", title: "我的业务领域", heading: "业务领域" },
  { key: "products", title: "常用产品 / 品种 / 品牌", heading: "常用产品、品种、品牌" },
  { key: "customers", title: "常见客户 / 地区", heading: "常见客户和地区" },
  { key: "style", title: "AI 整理时要注意的表达习惯", heading: "表达习惯" },
  { key: "protected", title: "不要乱改的词", heading: "不要乱改的词" },
  { key: "free", title: "自由补充", heading: "自由补充" },
] as const;
type PersonalMemorySectionKey = (typeof personalMemorySections)[number]["key"];
type PersonalMemoryForm = Record<PersonalMemorySectionKey, string>;

const professionalWordLimit = 5000;
const professionalWordMaxLength = 10;
const professionalWordPunctuationPattern = /[\p{P}\p{S}]/u;

type PendingWordSave = {
  entries: CreateDictEntryRequest[];
  dryRun: DictionaryImportDryRun;
};

export function DictionaryListPage() {
  useDocumentTitle(`记忆 · ${appTitle}`);
  const queryClient = useQueryClient();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [memoryTab, setMemoryTab] = useState<"dictionary" | "errors" | "project-terms" | "personal">("dictionary");
  const [wordDraft, setWordDraft] = useState("");
  const [wordError, setWordError] = useState("");
  const [selectedDictionaryId, setSelectedDictionaryId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedProjectTermIds, setSelectedProjectTermIds] = useState<string[]>([]);
  const [projectTermDrafts, setProjectTermDrafts] = useState<Record<string, string>>({});
  const [correctionWordDrafts, setCorrectionWordDrafts] = useState<Record<string, string>>({});
  const [newCategoryName, setNewCategoryName] = useState("");
  const [renamingDictionaryId, setRenamingDictionaryId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [personalMemoryForm, setPersonalMemoryForm] = useState<PersonalMemoryForm>(() => emptyPersonalMemoryForm());
  const [personalMemoryDraft, setPersonalMemoryDraft] = useState("");
  const [personalMemorySavedContent, setPersonalMemorySavedContent] = useState("");
  const [personalMemorySaveState, setPersonalMemorySaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [pendingWordSave, setPendingWordSave] = useState<PendingWordSave | null>(null);
  const [pendingCsvImport, setPendingCsvImport] = useState<{ file: File; dryRun: DictionaryImportDryRun } | null>(null);
  const [entryDeleteTarget, setEntryDeleteTarget] = useState<DictEntry | null>(null);
  const [categoryDeleteTarget, setCategoryDeleteTarget] = useState<Dictionary | null>(null);
  const [selectedEntryIds, setSelectedEntryIds] = useState<string[]>([]);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleteConfirmValue, setBatchDeleteConfirmValue] = useState("");
  const dictionariesQuery = useQuery({ queryKey: ["dictionaries"], queryFn: () => listDictionaries() });
  const projectsQuery = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const errorCorrectionsQuery = useQuery({
    queryKey: ["error-corrections", "pending"],
    queryFn: () => listErrorCorrections("pending"),
  });
  const personalMemoryQuery = useQuery({ queryKey: ["personal-memory"], queryFn: () => getPersonalMemory() });
  const projectTermsQuery = useQuery({
    queryKey: ["project-terms", selectedProjectId, "dictionary-page"],
    queryFn: () => listProjectTerms(selectedProjectId!, { size: professionalWordLimit }),
    enabled: Boolean(selectedProjectId),
  });
  const globalDictionaries = useMemo(
    () => (dictionariesQuery.data ?? []).filter((dictionary) => dictionary.scope === "global"),
    [dictionariesQuery.data]
  );
  const defaultDictionary = globalDictionaries.find((dictionary) => dictionary.name === "通用词汇") ?? globalDictionaries[0] ?? null;
  const selectedDictionary =
    globalDictionaries.find((dictionary) => dictionary.id === selectedDictionaryId) ?? defaultDictionary;
  const commonEntriesQuery = useQuery({
    queryKey: ["dictionary", selectedDictionary?.id, "entries", "all"],
    queryFn: () => listDictionaryEntries(selectedDictionary!.id, { size: professionalWordLimit }),
    enabled: Boolean(selectedDictionary?.id),
  });
  const commonEntries = useMemo(() => commonEntriesQuery.data?.items ?? [], [commonEntriesQuery.data]);
  const selectedEntries = useMemo(
    () => commonEntries.filter((entry) => selectedEntryIds.includes(entry.id)),
    [commonEntries, selectedEntryIds]
  );
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? projects[0] ?? null;
  const projectTerms = useMemo(() => projectTermsQuery.data?.items ?? [], [projectTermsQuery.data]);
  const selectedProjectTerms = useMemo(
    () => projectTerms.filter((term) => selectedProjectTermIds.includes(term.id)),
    [projectTerms, selectedProjectTermIds]
  );
  const pendingCorrections = errorCorrectionsQuery.data?.items ?? [];

  useEffect(() => {
    if (!selectedDictionaryId && defaultDictionary?.id) {
      setSelectedDictionaryId(defaultDictionary.id);
      return;
    }
    if (selectedDictionaryId && !globalDictionaries.some((dictionary) => dictionary.id === selectedDictionaryId)) {
      setSelectedDictionaryId(defaultDictionary?.id ?? null);
    }
  }, [defaultDictionary?.id, globalDictionaries, selectedDictionaryId]);

  useEffect(() => {
    if (!selectedProjectId && projects[0]?.id) {
      setSelectedProjectId(projects[0].id);
      return;
    }
    if (selectedProjectId && !projects.some((project) => project.id === selectedProjectId)) {
      setSelectedProjectId(projects[0]?.id ?? null);
    }
  }, [projects, selectedProjectId]);

  useEffect(() => {
    setSelectedEntryIds((current) => {
      const filtered = current.filter((entryId) => commonEntries.some((entry) => entry.id === entryId));
      return filtered.length === current.length && filtered.every((entryId, index) => entryId === current[index]) ? current : filtered;
    });
  }, [commonEntries]);

  useEffect(() => {
    setSelectedProjectTermIds((current) => {
      const filtered = current.filter((termId) => projectTerms.some((term) => term.id === termId));
      return filtered.length === current.length && filtered.every((termId, index) => termId === current[index]) ? current : filtered;
    });
  }, [projectTerms]);

  useEffect(() => {
    if (personalMemoryQuery.data) {
      const parsed = parsePersonalMemoryMarkdown(personalMemoryQuery.data.content);
      const normalized = buildPersonalMemoryMarkdown(parsed);
      setPersonalMemoryForm(parsed);
      setPersonalMemoryDraft(normalized);
      setPersonalMemorySavedContent(normalized);
      setPersonalMemorySaveState("saved");
    }
  }, [personalMemoryQuery.data]);

  const invalidateCommonDictionary = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["dictionaries"] }),
      queryClient.invalidateQueries({ queryKey: ["dictionary", selectedDictionary?.id, "entries"] }),
    ]);
  };

  const bulkSaveMutation = useMutation({
    mutationFn: ({ entries, mode }: { entries: CreateDictEntryRequest[]; mode: "skip" | "overwrite" }) =>
      bulkCreateDictionaryEntries(selectedDictionary!.id, entries, mode),
    onSuccess: async () => {
      setPendingWordSave(null);
      setWordDraft("");
      await invalidateCommonDictionary();
    },
  });
  const dryRunWordMutation = useMutation({
    mutationFn: (entries: CreateDictEntryRequest[]) => dryRunDictionaryEntries(selectedDictionary!.id, entries),
    onSuccess: (dryRun, entries) => {
      if (dryRun.conflictCount > 0) {
        setPendingWordSave({ entries, dryRun });
        return;
      }
      bulkSaveMutation.mutate({ entries, mode: "skip" });
    },
  });
  const updateEntryMutation = useMutation({
    mutationFn: ({ entryId, input }: { entryId: string; input: Partial<CreateDictEntryRequest> }) =>
      updateDictionaryEntry(entryId, input),
    onSuccess: invalidateCommonDictionary,
  });
  const deleteEntryMutation = useMutation({
    mutationFn: deleteDictionaryEntry,
    onSuccess: async () => {
      setEntryDeleteTarget(null);
      await invalidateCommonDictionary();
    },
  });
  const batchDeleteEntriesMutation = useMutation({
    mutationFn: async (entryIds: string[]) => {
      for (const entryId of entryIds) {
        await deleteDictionaryEntry(entryId);
      }
      return entryIds.length;
    },
    onSuccess: async () => {
      setSelectedEntryIds([]);
      setBatchDeleteOpen(false);
      setBatchDeleteConfirmValue("");
      await invalidateCommonDictionary();
    },
  });
  const dryRunImportMutation = useMutation({
    mutationFn: (file: File) => dryRunImportDictionaryCsv(selectedDictionary!.id, file),
    onSuccess: (dryRun, file) => {
      if (dryRun.conflictCount > 0) {
        setPendingCsvImport({ file, dryRun });
        return;
      }
      importMutation.mutate({ file, mode: "skip" });
    },
  });
  const importMutation = useMutation({
    mutationFn: ({ file, mode }: { file: File; mode: "skip" | "overwrite" }) =>
      importDictionaryCsv(selectedDictionary!.id, file, mode),
    onSuccess: async () => {
      setPendingCsvImport(null);
      await invalidateCommonDictionary();
    },
  });
  const exportMutation = useMutation({
    mutationFn: () => exportDictionaryCsv(selectedDictionary!.id),
    onSuccess: (result) => triggerBrowserDownload(result.blob, result.filename),
  });
  const createCategoryMutation = useMutation({
    mutationFn: (name: string) =>
      createDictionary({
        name,
        scope: "global",
        description: "通用词汇分组",
        enabled: true,
        priority: 100,
      }),
    onSuccess: async (dictionary) => {
      setNewCategoryName("");
      setSelectedDictionaryId(dictionary.id);
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });
  const updateCategoryMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CreateDictionaryRequest> }) => updateDictionary(id, input),
    onSuccess: async (dictionary) => {
      setRenamingDictionaryId(null);
      setRenameDraft("");
      setSelectedDictionaryId(dictionary.id);
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });
  const deleteCategoryMutation = useMutation({
    mutationFn: deleteDictionary,
    onSuccess: async () => {
      setCategoryDeleteTarget(null);
      setSelectedDictionaryId(defaultDictionary?.id ?? null);
      await queryClient.invalidateQueries({ queryKey: ["dictionaries"] });
    },
  });
  const ignoreCorrectionMutation = useMutation({
    mutationFn: ignoreErrorCorrection,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["error-corrections"] });
    },
  });
  const addCorrectionToDictionaryMutation = useMutation({
    mutationFn: ({ correctionId, word }: { correctionId: string; word: string }) =>
      addErrorCorrectionToDictionary(correctionId, selectedDictionary!.id, word),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["error-corrections"] }),
        queryClient.invalidateQueries({ queryKey: ["dictionary", selectedDictionary?.id, "entries"] }),
        queryClient.invalidateQueries({ queryKey: ["dictionaries"] }),
      ]);
    },
  });
  const updateProjectTermMutation = useMutation({
    mutationFn: ({ termId, input }: { termId: string; input: { enabled?: boolean; term?: string } }) =>
      updateProjectTerm(termId, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["project-terms"] });
    },
  });
  const projectTermsToDictionaryMutation = useMutation({
    mutationFn: (termIds: string[]) => bulkProjectTermsToDictionary(selectedProject!.id, termIds, selectedDictionary!.id),
    onSuccess: async () => {
      setSelectedProjectTermIds([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["dictionary", selectedDictionary?.id, "entries"] }),
        queryClient.invalidateQueries({ queryKey: ["dictionaries"] }),
      ]);
    },
  });
  const personalMemoryMutation = useMutation({
    mutationFn: savePersonalMemory,
    onMutate: () => setPersonalMemorySaveState("saving"),
    onSuccess: async (saved) => {
      const parsed = parsePersonalMemoryMarkdown(saved.content);
      const normalized = buildPersonalMemoryMarkdown(parsed);
      setPersonalMemoryForm(parsed);
      setPersonalMemoryDraft(normalized);
      setPersonalMemorySavedContent(normalized);
      setPersonalMemorySaveState("saved");
      await queryClient.invalidateQueries({ queryKey: ["personal-memory"] });
    },
    onError: () => setPersonalMemorySaveState("error"),
  });

  useEffect(() => {
    if (memoryTab !== "personal" || personalMemoryQuery.isLoading) {
      return;
    }
    if (personalMemoryDraft === personalMemorySavedContent) {
      return;
    }
    const timer = window.setTimeout(() => {
      personalMemoryMutation.mutate(personalMemoryDraft);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [memoryTab, personalMemoryDraft, personalMemorySavedContent, personalMemoryQuery.isLoading, personalMemoryMutation]);

  const saveWords = () => {
    setWordError("");
    try {
      const entries = buildProfessionalWordEntriesFromText(wordDraft);
      dryRunWordMutation.mutate(entries);
    } catch (error) {
      setWordError(toUserErrorMessage(error, "专业词格式不正确"));
    }
  };

  const actionError =
    wordError ||
    toFirstUserErrorMessage(
      [
        dryRunWordMutation.error,
        bulkSaveMutation.error,
        updateEntryMutation.error,
        deleteEntryMutation.error,
        batchDeleteEntriesMutation.error,
        dryRunImportMutation.error,
        importMutation.error,
        exportMutation.error,
        createCategoryMutation.error,
        updateCategoryMutation.error,
        deleteCategoryMutation.error,
        ignoreCorrectionMutation.error,
        addCorrectionToDictionaryMutation.error,
        updateProjectTermMutation.error,
        projectTermsToDictionaryMutation.error,
      ],
      ""
    );

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow={[{ label: "工作区", to: "/app" }, { label: "记忆中心" }]}
        title="记忆中心"
        description="统一管理通用词典、校对错词、项目词典和个人记忆，让转写和 AI 整理更贴近你的真实业务。"
        actions={
          <div className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
            <Badge variant="outline">{globalDictionaries.length} 个词典</Badge>
            <Badge variant="outline">{pendingCorrections.length} 条错词</Badge>
          </div>
        }
      />

      <div className="panel flex w-fit flex-wrap p-1">
        {[
          { key: "dictionary", label: "词典", icon: BookOpen },
          { key: "errors", label: "错词本", icon: Brain },
          { key: "project-terms", label: "项目词典", icon: FolderTree },
          { key: "personal", label: "个人记忆", icon: Brain },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              className={cn(
                "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm transition-colors",
                memoryTab === tab.key ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
              onClick={() => setMemoryTab(tab.key as typeof memoryTab)}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {dictionariesQuery.isLoading && <LoadingSkeleton variant="detail" />}
      {dictionariesQuery.isError && <p className="text-sm text-destructive">记忆加载失败</p>}
      {memoryTab !== "dictionary" && actionError && <p className="text-sm text-destructive">{actionError}</p>}

      {memoryTab === "personal" && (
        <section className="rounded-lg border bg-card">
          <div className="border-b px-5 py-4">
            <h2 className="text-xl font-semibold">个人记忆</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              这里填写你的个人背景、业务领域、常用词汇，AI 校对和整理时会自动参考。例如：“我叫马卓成，做农资生意，公司叫久龙农资，主推状元398和京科271，客户主要是黑龙江巴彦县周边的种植大户。”
            </p>
          </div>
          <div className="p-5">
            <div className="grid gap-4 lg:grid-cols-2">
              {personalMemorySections.map((section) => (
                <label key={section.key} className={cn("block", section.key === "free" && "lg:col-span-2")}>
                  <span className="text-sm font-medium">{section.title}</span>
                  <textarea
                    className="mt-2 min-h-28 w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring"
                    value={personalMemoryForm[section.key]}
                    onChange={(event) => {
                      const next = { ...personalMemoryForm, [section.key]: event.target.value };
                      setPersonalMemoryForm(next);
                      setPersonalMemoryDraft(buildPersonalMemoryMarkdown(next));
                      setPersonalMemorySaveState("idle");
                    }}
                    placeholder={getPersonalMemoryPlaceholder(section.key)}
                  />
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                当前 {personalMemoryDraft.length} 字，800ms 后自动保存。建议写真实背景和常用名词，不要写账号密码。
              </p>
              <p
                className={cn(
                  "text-xs",
                  personalMemorySaveState === "error" ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {personalMemorySaveState === "saving"
                  ? "保存中..."
                  : personalMemorySaveState === "saved"
                    ? "已保存"
                    : personalMemorySaveState === "error"
                      ? toUserErrorMessage(personalMemoryMutation.error, "保存失败")
                      : personalMemoryDraft === personalMemorySavedContent
                        ? "已保存"
                        : "等待自动保存"}
              </p>
            </div>
          </div>
        </section>
      )}

      {memoryTab === "dictionary" && <section className="rounded-lg border bg-card">
        <div className="border-b px-5 py-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-3xl">
              <h2 className="text-xl font-semibold">词典 · 通用词汇分组</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                按场景自由分组管理专业词，转写前可以勾选要参考的分组。比如品牌词、品种词、直播口头词都可以分开管。
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                带数字或英文字母的词建议改成汉字表达，如“奥迪A4L → 奥迪A四L”，识别更准。
              </p>
            </div>
            <Badge variant="secondary">当前分组 {commonEntriesQuery.data?.total ?? selectedDictionary?.entryCount ?? 0} 个词，上限 5000</Badge>
          </div>
        </div>
        <div className="grid gap-5 p-5 xl:grid-cols-[300px_minmax(0,380px)_minmax(0,1fr)]">
          <aside className="rounded-lg border bg-background p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium">分组</h3>
              <Badge variant="outline">{globalDictionaries.length} 个</Badge>
            </div>
            {globalDictionaries.length <= 1 && (
              <div className="mt-3 rounded-md border border-dashed bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">建议按场景分组管理，点击下方按钮快速创建：</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {suggestedDictionaryCategories
                    .filter((name) => !globalDictionaries.some((dictionary) => dictionary.name === name))
                    .map((name) => (
                      <Button
                        key={name}
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={createCategoryMutation.isPending}
                        onClick={() => createCategoryMutation.mutate(name)}
                      >
                        {name}
                      </Button>
                    ))}
                </div>
              </div>
            )}
            <div className="mt-3 space-y-2">
              {globalDictionaries.map((dictionary) => {
                const isSelected = selectedDictionary?.id === dictionary.id;
                const isDefault = dictionary.name === "通用词汇";
                return (
                  <div
                    key={dictionary.id}
                    className={cn(
                      "rounded-md border p-2 text-sm",
                      isSelected ? "border-primary bg-primary/5" : "bg-card"
                    )}
                  >
                    {renamingDictionaryId === dictionary.id ? (
                      <div className="space-y-2">
                        <input
                          className="h-9 w-full rounded-md border px-2 text-sm"
                          value={renameDraft}
                          onChange={(event) => setRenameDraft(event.target.value)}
                          autoFocus
                        />
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={!renameDraft.trim() || updateCategoryMutation.isPending}
                            onClick={() => updateCategoryMutation.mutate({ id: dictionary.id, input: { name: renameDraft.trim() } })}
                          >
                            保存
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => setRenamingDictionaryId(null)}>
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="w-full text-left"
                          onClick={() => setSelectedDictionaryId(dictionary.id)}
                        >
                          <span className="block truncate font-medium">{dictionary.name}</span>
                          <span className="mt-1 block text-xs text-muted-foreground">{dictionary.entryCount ?? 0} 个词</span>
                        </button>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={dictionary.enabled}
                              onChange={(event) =>
                                updateCategoryMutation.mutate({ id: dictionary.id, input: { enabled: event.target.checked } })
                              }
                            />
                            启用
                          </label>
                          <div className="flex gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setRenamingDictionaryId(dictionary.id);
                                setRenameDraft(dictionary.name);
                              }}
                            >
                              改名
                            </Button>
                            {!isDefault && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-destructive"
                                onClick={() => setCategoryDeleteTarget(dictionary)}
                              >
                                删除
                              </Button>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex gap-2">
              <input
                className="h-10 min-w-0 flex-1 rounded-md border px-3 text-sm"
                value={newCategoryName}
                onChange={(event) => setNewCategoryName(event.target.value)}
                placeholder="新分组名称"
              />
              <Button
                type="button"
                disabled={!newCategoryName.trim() || createCategoryMutation.isPending}
                onClick={() => createCategoryMutation.mutate(newCategoryName.trim())}
              >
                新建
              </Button>
            </div>
          </aside>

          <div>
            <label className="block">
              <span className="text-sm font-medium">批量录入专业词</span>
              <textarea
                className="mt-2 min-h-48 w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring"
                value={wordDraft}
                onChange={(event) => setWordDraft(event.target.value)}
                placeholder={"每行一个专业词，例如：\n状元398\n久龙农资\n京科271"}
              />
            </label>
            <p className="mt-2 text-xs text-muted-foreground">
              单词长度 1-10 字；不能包含逗号、句号、括号等标点或符号；数字和英文字母允许。
            </p>
            {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" disabled={!selectedDictionary || dryRunWordMutation.isPending || bulkSaveMutation.isPending} onClick={saveWords}>
                {dryRunWordMutation.isPending || bulkSaveMutation.isPending ? "保存中..." : "保存到词典"}
              </Button>
              <Button type="button" variant="outline" disabled={!selectedDictionary || dryRunImportMutation.isPending || importMutation.isPending} onClick={() => importInputRef.current?.click()}>
                {dryRunImportMutation.isPending || importMutation.isPending ? "导入中..." : "导入 CSV"}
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
            </div>
          </div>

          <div className="rounded-lg border bg-background">
            <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="font-medium">已保存的词</h3>
                <p className="mt-1 text-xs text-muted-foreground">可以临时停用，也可以删除。</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectedEntryIds.length > 0 && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={batchDeleteEntriesMutation.isPending}
                    onClick={() => {
                      setBatchDeleteOpen(true);
                      setBatchDeleteConfirmValue("");
                    }}
                  >
                    批量删除 {selectedEntryIds.length} 个
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!selectedDictionary || exportMutation.isPending}
                  onClick={() => exportMutation.mutate()}
                >
                  {exportMutation.isPending ? "导出中..." : "导出 CSV"}
                </Button>
              </div>
            </div>
            {commonEntriesQuery.isLoading ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">正在加载...</p>
            ) : commonEntries.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">当前分组还没有专业词。</p>
            ) : (
              <div className="max-h-[620px] divide-y overflow-auto">
                {commonEntries.map((entry) => (
                  <div key={entry.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                    <input
                      type="checkbox"
                      checked={selectedEntryIds.includes(entry.id)}
                      aria-label={`选择 ${entry.pattern}`}
                      onChange={(event) =>
                        setSelectedEntryIds((current) =>
                          event.target.checked
                            ? [...new Set([...current, entry.id])]
                            : current.filter((entryId) => entryId !== entry.id)
                        )
                      }
                    />
                    <input
                      type="checkbox"
                      checked={entry.enabled}
                      aria-label={`启用 ${entry.pattern}`}
                      onChange={(event) =>
                        updateEntryMutation.mutate({ entryId: entry.id, input: { enabled: event.target.checked } })
                      }
                    />
                    <span className={cn("min-w-0 flex-1 truncate", !entry.enabled && "text-muted-foreground line-through")}>
                      {entry.pattern}
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-destructive"
                      onClick={() => setEntryDeleteTarget(entry)}
                      aria-label={`删除 ${entry.pattern}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>}

      {memoryTab === "errors" && (
        <section className="rounded-lg border bg-card">
          <div className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-xl font-semibold">错词本</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                工作台里保存过的分段修改会自动进入这里。确认是常用专业词后，可以加入当前选择的通用词典。
              </p>
            </div>
            <Badge variant="secondary">{pendingCorrections.length} 条待处理</Badge>
          </div>
          {errorCorrectionsQuery.isLoading ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">正在加载错词本...</p>
          ) : pendingCorrections.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">暂无待处理错词。你在工作台保存过分段修改后，这里会自动出现记录。</p>
          ) : (
            <div className="divide-y">
              {pendingCorrections.map((correction) => {
                const word = correctionWordDrafts[correction.id] ?? buildErrorCorrectionWord(correction);
                return (
                  <div key={correction.id} className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_260px]">
                    <div className="min-w-0 space-y-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {correction.projectName && <Badge variant="outline">{correction.projectName}</Badge>}
                        {correction.mediaName && <span>{correction.mediaName}</span>}
                        <span>{new Date(correction.createdAt).toLocaleString("zh-CN")}</span>
                      </div>
                      <div className="grid gap-3 md:grid-cols-2">
                        <div className="rounded-md border bg-muted/20 p-3">
                          <p className="text-xs text-muted-foreground">原文</p>
                          <p className="mt-2 text-sm leading-6">{correction.originalText}</p>
                        </div>
                        <div className="rounded-md border bg-background p-3">
                          <p className="text-xs text-muted-foreground">改后</p>
                          <p className="mt-2 text-sm leading-6">{correction.editedText}</p>
                        </div>
                      </div>
                    </div>
                    <div className="space-y-3">
                      <label className="block">
                        <span className="text-xs font-medium text-muted-foreground">加入词典的词</span>
                        <input
                          className="mt-2 h-10 w-full rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                          value={word}
                          onChange={(event) =>
                            setCorrectionWordDrafts((current) => ({ ...current, [correction.id]: event.target.value }))
                          }
                          maxLength={professionalWordMaxLength}
                        />
                      </label>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          className="flex-1"
                          disabled={!selectedDictionary || !word.trim() || addCorrectionToDictionaryMutation.isPending}
                          onClick={() => addCorrectionToDictionaryMutation.mutate({ correctionId: correction.id, word: word.trim() })}
                        >
                          {addCorrectionToDictionaryMutation.isPending ? "加入中..." : "加入词典"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={ignoreCorrectionMutation.isPending}
                          onClick={() => ignoreCorrectionMutation.mutate(correction.id)}
                        >
                          {ignoreCorrectionMutation.isPending ? "忽略中..." : "忽略"}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {memoryTab === "project-terms" && (
        <section className="rounded-lg border bg-card">
          <div className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h2 className="text-xl font-semibold">项目词典</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                项目资料提取出的关键词会进入这里。你可以启用、改名、导出，也可以批量加入当前通用词典。
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                className="h-10 rounded-md border bg-background px-3 text-sm"
                value={selectedProject?.id ?? ""}
                onChange={(event) => {
                  setSelectedProjectId(event.target.value || null);
                  setSelectedProjectTermIds([]);
                }}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                disabled={projectTerms.length === 0}
                onClick={() => exportProjectTermsCsv(selectedProject?.name ?? "项目词典", projectTerms)}
              >
                导出 CSV
              </Button>
            </div>
          </div>
          {projectsQuery.isLoading ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">正在加载项目...</p>
          ) : projects.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">还没有项目。创建项目并上传资料后，项目词典会出现在这里。</p>
          ) : projectTermsQuery.isLoading ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">正在加载项目词典...</p>
          ) : projectTerms.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">当前项目还没有提取词。先在项目详情页上传课程资料，系统会自动提取关键词。</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
                <p className="text-sm text-muted-foreground">共 {projectTermsQuery.data?.total ?? projectTerms.length} 个项目词</p>
                <Button
                  type="button"
                  disabled={
                    selectedProjectTerms.length === 0 ||
                    !selectedDictionary ||
                    !selectedProject ||
                    projectTermsToDictionaryMutation.isPending
                  }
                  onClick={() => projectTermsToDictionaryMutation.mutate(selectedProjectTerms.map((term) => term.id))}
                >
                  {projectTermsToDictionaryMutation.isPending ? "加入中..." : `加入当前词典 ${selectedProjectTerms.length} 个`}
                </Button>
              </div>
              <div className="divide-y">
                {projectTerms.map((term) => {
                  const draft = projectTermDrafts[term.id] ?? term.term;
                  const dirty = draft.trim() && draft.trim() !== term.term;
                  return (
                    <div key={term.id} className="grid gap-3 px-5 py-3 text-sm lg:grid-cols-[28px_80px_minmax(0,1fr)_130px] lg:items-center">
                      <input
                        type="checkbox"
                        checked={selectedProjectTermIds.includes(term.id)}
                        aria-label={`选择 ${term.term}`}
                        onChange={(event) =>
                          setSelectedProjectTermIds((current) =>
                            event.target.checked
                              ? [...new Set([...current, term.id])]
                              : current.filter((termId) => termId !== term.id)
                          )
                        }
                      />
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={term.enabled}
                          onChange={(event) =>
                            updateProjectTermMutation.mutate({ termId: term.id, input: { enabled: event.target.checked } })
                          }
                        />
                        启用
                      </label>
                      <input
                        className="h-10 min-w-0 rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                        value={draft}
                        onChange={(event) => setProjectTermDrafts((current) => ({ ...current, [term.id]: event.target.value }))}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">频次 {term.frequency}</span>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!dirty || updateProjectTermMutation.isPending}
                          onClick={() => updateProjectTermMutation.mutate({ termId: term.id, input: { term: draft.trim() } })}
                        >
                          {updateProjectTermMutation.isPending ? "保存中..." : "保存"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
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
      {categoryDeleteTarget && (
        <SimpleConfirmDialog
          title={`删除分组「${categoryDeleteTarget.name}」？`}
          description="此分组下的专业词会一并删除。该操作不可恢复。"
          busy={deleteCategoryMutation.isPending}
          confirmLabel="删除分组"
          onCancel={() => setCategoryDeleteTarget(null)}
          onConfirm={() => deleteCategoryMutation.mutate(categoryDeleteTarget.id)}
        />
      )}
      {batchDeleteOpen && (
        <StrongNumberConfirmDialog
          count={selectedEntries.length}
          value={batchDeleteConfirmValue}
          busy={batchDeleteEntriesMutation.isPending}
          onValueChange={setBatchDeleteConfirmValue}
          onCancel={() => {
            setBatchDeleteOpen(false);
            setBatchDeleteConfirmValue("");
          }}
          onConfirm={() => batchDeleteEntriesMutation.mutate(selectedEntries.map((entry) => entry.id))}
        />
      )}
      {pendingWordSave && (
        <ImportConflictDialog
          dryRun={pendingWordSave.dryRun}
          busy={bulkSaveMutation.isPending}
          onCancel={() => setPendingWordSave(null)}
          onSkip={() => bulkSaveMutation.mutate({ entries: pendingWordSave.entries, mode: "skip" })}
          onOverwrite={() => bulkSaveMutation.mutate({ entries: pendingWordSave.entries, mode: "overwrite" })}
        />
      )}
      {pendingCsvImport && (
        <ImportConflictDialog
          dryRun={pendingCsvImport.dryRun}
          busy={importMutation.isPending}
          onCancel={() => setPendingCsvImport(null)}
          onSkip={() => importMutation.mutate({ file: pendingCsvImport.file, mode: "skip" })}
          onOverwrite={() => importMutation.mutate({ file: pendingCsvImport.file, mode: "overwrite" })}
        />
      )}
    </div>
  );
}

function buildErrorCorrectionWord(correction: ErrorCorrection) {
  const preferred = sanitizeProfessionalWord(correction.editedText);
  if (preferred) {
    return preferred;
  }
  return sanitizeProfessionalWord(correction.originalText);
}

function sanitizeProfessionalWord(value: string) {
  return Array.from(value.replace(/\s+/g, " ").trim())
    .filter((char) => !professionalWordPunctuationPattern.test(char))
    .join("")
    .slice(0, professionalWordMaxLength);
}

function exportProjectTermsCsv(projectName: string, terms: ProjectTerm[]) {
  const lines = ["专业词", ...terms.map((term) => escapeCsvCell(term.term))];
  const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
  triggerBrowserDownload(blob, `${sanitizeDownloadName(projectName)}-项目词典.csv`);
}

function sanitizeDownloadName(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "项目词典";
}

function escapeCsvCell(value: string) {
  if (!/[",\r\n]/.test(value)) {
    return value;
  }
  return `"${value.replace(/"/g, '""')}"`;
}

function buildProfessionalWordEntriesFromText(text: string): CreateDictEntryRequest[] {
  const words = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (words.length === 0) {
    throw new Error("请先输入专业词，每行一个。");
  }
  if (words.length > professionalWordLimit) {
    throw new Error(`一次最多保存 ${professionalWordLimit} 个专业词。`);
  }

  return words.map((word) => {
    validateProfessionalWordForUi(word);
    return toProfessionalWordEntry(word);
  });
}

function emptyPersonalMemoryForm(): PersonalMemoryForm {
  return Object.fromEntries(personalMemorySections.map((section) => [section.key, ""])) as PersonalMemoryForm;
}

function buildPersonalMemoryMarkdown(form: PersonalMemoryForm) {
  return personalMemorySections
    .map((section) => `## ${section.heading}\n${form[section.key].trim()}`)
    .join("\n\n")
    .trim();
}

function parsePersonalMemoryMarkdown(content: string): PersonalMemoryForm {
  const form = emptyPersonalMemoryForm();
  const trimmed = content.trim();
  if (!trimmed) {
    return form;
  }

  let matched = false;
  for (const section of personalMemorySections) {
    const match = trimmed.match(new RegExp(`##\\s*${escapeRegExp(section.heading)}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`));
    if (match) {
      form[section.key] = match[1]?.trim() ?? "";
      matched = true;
    }
  }

  if (!matched) {
    form.free = trimmed;
  }
  return form;
}

function getPersonalMemoryPlaceholder(key: PersonalMemorySectionKey) {
  switch (key) {
    case "who":
      return "例如：我叫马卓成，公司叫久龙农资，主要做农资生意。";
    case "business":
      return "例如：玉米品种、农药、肥料、种植户服务、直播讲课。";
    case "products":
      return "例如：状元398、京科271、2甲4氯、BB肥。";
    case "customers":
      return "例如：黑龙江巴彦县周边种植大户、农资零售店、合作社。";
    case "style":
      return "例如：整理时保留农民能听懂的话，不要写得太官方。";
    case "protected":
      return "例如：久龙农资、状元398、京科271这些词不要乱改。";
    case "free":
      return "其他你希望 AI 长期记住的背景。";
  }
}

function toProfessionalWordEntry(word: string, enabled = true): CreateDictEntryRequest {
  return {
    pattern: word,
    replacement: word,
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled,
    note: null,
  };
}

function validateProfessionalWordForUi(word: string) {
  const length = Array.from(word).length;
  if (length < 1 || length > professionalWordMaxLength) {
    throw new Error(`专业词“${word}”长度必须是 1-10 个字。`);
  }
  if (professionalWordPunctuationPattern.test(word)) {
    throw new Error(`专业词“${word}”不能包含标点或符号，只允许文字、数字、英文字母和空格。`);
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
