import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { getObsidianConfig, listErrorReports, saveObsidianConfig, syncAllToObsidian } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { useDocumentTitle } from "./_shared";

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<{ name: string }>;
};

export function ObsidianPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const configQuery = useQuery({ queryKey: ["obsidian-config"], queryFn: getObsidianConfig });
  const errorReportsQuery = useQuery({ queryKey: ["error-reports", "obsidian-auto-sync"], queryFn: () => listErrorReports(20) });
  const [vaultPath, setVaultPath] = useState("");
  const [pickedVaultName, setPickedVaultName] = useState("");
  const [subfolder, setSubfolder] = useState("听课记/");
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [options, setOptions] = useState({
    includeOriginal: true,
    includeAiDraft: true,
    includeSummary: true,
    includeHighlights: true,
    appendDailyNote: false,
  });
  useDocumentTitle("本地笔记同步");

  useEffect(() => {
    const config = configQuery.data;
    if (!config) return;
    setVaultPath(config.vaultPath);
    setSubfolder(config.subfolder || "听课记/");
    setAutoSyncEnabled(config.autoSyncEnabled);
    setOptions(config.syncOptions);
  }, [configQuery.data]);

  const latestAutoSyncError = useMemo(
    () => errorReportsQuery.data?.items.find((report) => report.userAction === "auto_obsidian_sync") ?? null,
    [errorReportsQuery.data?.items]
  );

  const saveMutation = useMutation({
    mutationFn: () => saveObsidianConfig({ vaultPath, subfolder, autoSyncEnabled, syncOptions: options }),
    onSuccess: async () => {
      toast({ tone: "success", message: "本地笔记同步配置已保存" });
      await queryClient.invalidateQueries({ queryKey: ["obsidian-config"] });
    },
    onError: () => toast({ tone: "error", message: "配置保存失败" }),
  });

  const syncMutation = useMutation({
    mutationFn: syncAllToObsidian,
    onSuccess: (result) => toast({ tone: "success", message: `同步完成：${result.results.length} 个任务` }),
    onError: () => toast({ tone: "error", message: "同步失败，请检查笔记本文件夹路径和权限" }),
  });

  const copyVaultPath = async () => {
    const path = vaultPath.trim();
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      toast({ tone: "success", message: "已复制文件夹路径，可在文件管理器地址栏粘贴打开" });
    } catch {
      toast({ tone: "info", message: `请手动复制路径：${path}` });
    }
  };

  const pickVaultDirectory = async () => {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) {
      toast({ tone: "info", message: "当前浏览器不支持文件夹选择，请手动填写完整路径" });
      return;
    }
    try {
      const directory = await picker({ mode: "readwrite" });
      setPickedVaultName(directory.name);
      // 浏览器出于安全限制只会返回文件夹名（不是 C:\... 完整路径），
      // 所以这里不能直接写进 vaultPath，否则会生成无效路径导致同步失败。
      toast({ tone: "info", message: `已选择「${directory.name}」，请在上面手动补全 C:\\ 开头的完整路径` });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      toast({ tone: "error", message: "没有拿到文件夹权限，请重试或手动填写路径" });
    }
  };

  return (
    <div className="space-y-4 animate-fade-in">
      <header className="rounded-lg border bg-card p-4">
        <h1 className="text-2xl font-semibold">本地笔记同步</h1>
        <p className="mt-1 text-base text-muted-foreground">
          同步到本地笔记软件。把转写结果写入笔记本文件夹 <span className="text-sm">(Vault)</span>，并保留笔记属性 <span className="text-sm">(YAML)</span> 和双向链接 <span className="text-sm">(Wiki)</span>。
        </p>
      </header>

      <section className="space-y-4 rounded-lg border bg-card p-4">
        <label className="block text-sm font-medium">
          笔记本文件夹路径 <span className="text-sm text-muted-foreground">(Vault)</span>
          <input
            className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            value={vaultPath}
            onChange={(event) => setVaultPath(event.target.value)}
            placeholder="例如：C:\\Users\\Admin\\Documents\\ObsidianVault"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-background p-3 text-sm">
          <Button type="button" variant="outline" onClick={pickVaultDirectory}>
            选择文件夹
          </Button>
          <p className="text-muted-foreground">
            {pickedVaultName
              ? `浏览器已确认选择「${pickedVaultName}」。出于安全限制，仍请确认上面的完整路径。`
              : "支持的浏览器会弹出文件夹选择；如果只显示文件夹名，请手动补全 C:\\ 开头的完整路径。"}
          </p>
        </div>
        <label className="block text-sm font-medium">
          子文件夹
          <input
            className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            value={subfolder}
            onChange={(event) => setSubfolder(event.target.value)}
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={autoSyncEnabled} onChange={(event) => setAutoSyncEnabled(event.target.checked)} />
          <span>
            自动同步
            <span className="mt-0.5 block text-xs text-muted-foreground">开启后，每条录音转写完成会自动写入上面的笔记本文件夹（需先保存设置）。</span>
          </span>
        </label>
        {latestAutoSyncError && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
            <p className="font-medium">最近一次自动同步失败</p>
            <p className="mt-1">{latestAutoSyncError.message}</p>
            <p className="mt-1 text-xs opacity-80">{new Date(latestAutoSyncError.occurredAt).toLocaleString()}</p>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <Option label="含原文" checked={options.includeOriginal} onChange={(value) => setOptions((current) => ({ ...current, includeOriginal: value }))} />
          <Option label="含 AI 整理" checked={options.includeAiDraft} onChange={(value) => setOptions((current) => ({ ...current, includeAiDraft: value }))} />
          <Option label="含全文总结" checked={options.includeSummary} onChange={(value) => setOptions((current) => ({ ...current, includeSummary: value }))} />
          <Option label="含精华页" checked={options.includeHighlights} onChange={(value) => setOptions((current) => ({ ...current, includeHighlights: value }))} />
          <Option label="追加到当天日记 (Daily Note)" checked={options.appendDailyNote} onChange={(value) => setOptions((current) => ({ ...current, appendDailyNote: value }))} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            保存设置
          </Button>
          <Button type="button" variant="outline" onClick={() => syncMutation.mutate()} disabled={syncMutation.isPending || !vaultPath.trim()}>
            立即同步全部
          </Button>
          <Button type="button" variant="outline" disabled={!vaultPath.trim()} onClick={copyVaultPath}>
            复制文件夹路径
          </Button>
        </div>
      </section>
    </div>
  );
}

function Option({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}
