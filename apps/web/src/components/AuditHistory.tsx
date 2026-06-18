import { AlertCircle, Clock, Download, Filter, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { exportAuditLogsCsv, getAuditLogStats, listAuditLogs, type AuditAction, type AuditLog, type EntityType } from "@/lib/api";
import { triggerBrowserDownload } from "@/lib/download";
import { Button } from "./ui/button";
import { formatAuditHistoryError, formatAuditRelativeTime } from "./audit-history-helpers";

const actionLabels: Record<string, string> = {
  create: "创建",
  update: "更新",
  delete: "删除",
  upload: "上传",
  transcribe: "转录",
  export: "导出",
  import: "导入",
  settings_update: "设置更新",
};

const entityTypeLabels: Record<string, string> = {
  project: "项目",
  media: "媒体",
  transcript: "转录",
  revision: "校对版本",
  dictionary: "字典",
  dict_entry: "词条",
  error_correction: "错词",
  project_asset: "项目资料",
  project_term: "项目术语",
  reference_material: "参考资料",
  backup: "备份",
  batch_job: "批量任务",
  obsidian_config: "本地笔记配置",
  llm_profile: "AI 配置",
  prompt_template: "提示词模板",
  personal_memory: "个人记忆",
  settings: "设置",
};

const actionColors: Record<string, string> = {
  create: "bg-emerald-100 text-emerald-700",
  update: "bg-blue-100 text-blue-700",
  delete: "bg-red-100 text-red-700",
  upload: "bg-purple-100 text-purple-700",
  transcribe: "bg-amber-100 text-amber-700",
  export: "bg-cyan-100 text-cyan-700",
  import: "bg-cyan-100 text-cyan-700",
  settings_update: "bg-slate-100 text-slate-700",
};

const actionFilterOptions: Array<{ value: "all" | AuditAction; label: string }> = [
  { value: "all", label: "全部动作" },
  { value: "create", label: "创建" },
  { value: "update", label: "更新" },
  { value: "delete", label: "删除" },
  { value: "upload", label: "上传" },
  { value: "transcribe", label: "转录" },
  { value: "export", label: "导出" },
  { value: "import", label: "导入" },
  { value: "settings_update", label: "设置更新" },
];

const entityFilterOptions: Array<{ value: "all" | EntityType; label: string }> = [
  { value: "all", label: "全部实体" },
  { value: "project", label: "项目" },
  { value: "media", label: "媒体" },
  { value: "transcript", label: "转录" },
  { value: "revision", label: "校对版本" },
  { value: "dictionary", label: "字典" },
  { value: "dict_entry", label: "词条" },
  { value: "error_correction", label: "错词" },
  { value: "project_asset", label: "项目资料" },
  { value: "project_term", label: "项目术语" },
  { value: "reference_material", label: "参考资料" },
  { value: "backup", label: "备份" },
  { value: "batch_job", label: "批量任务" },
  { value: "obsidian_config", label: "本地笔记配置" },
  { value: "llm_profile", label: "AI 配置" },
  { value: "prompt_template", label: "提示词模板" },
  { value: "personal_memory", label: "个人记忆" },
  { value: "settings", label: "设置" },
];

interface Props {
  open: boolean;
  onClose: () => void;
}

export function AuditHistory({ open, onClose }: Props) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [stats, setStats] = useState<{ total: number; byAction: Record<string, number>; byEntityType: Record<string, number> } | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [statsError, setStatsError] = useState("");
  const [exportError, setExportError] = useState("");
  const [entityFilter, setEntityFilter] = useState<"all" | EntityType>("all");
  const [actionFilter, setActionFilter] = useState<"all" | AuditAction>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setLogsError("");
    try {
      const result = await listAuditLogs({
        limit: 50,
        entityType: entityFilter === "all" ? undefined : entityFilter,
        action: actionFilter === "all" ? undefined : actionFilter,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      setLogs(result.logs);
    } catch (error) {
      setLogsError(formatAuditHistoryError(error, "操作历史加载失败，请稍后重试"));
    } finally {
      setLoading(false);
    }
  }, [actionFilter, dateFrom, dateTo, entityFilter]);

  const loadStats = useCallback(async () => {
    setStatsError("");
    try {
      const result = await getAuditLogStats();
      setStats(result);
    } catch (error) {
      setStatsError(formatAuditHistoryError(error, "统计加载失败"));
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadLogs();
      void loadStats();
    }
  }, [open, loadLogs, loadStats]);

  async function handleExportCsv() {
    setExporting(true);
    setExportError("");
    try {
      const result = await exportAuditLogsCsv({
        entityType: entityFilter === "all" ? undefined : entityFilter,
        action: actionFilter === "all" ? undefined : actionFilter,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      triggerBrowserDownload(result.blob, result.filename);
    } catch (error) {
      setExportError(formatAuditHistoryError(error, "导出操作历史失败，请稍后重试"));
    } finally {
      setExporting(false);
    }
  }

  function formatChanges(log: AuditLog) {
    if (!log.changes) return null;

    const parts: string[] = [];

    if (log.action === "delete") {
      const deleted = log.changes.deleted as Record<string, unknown> | undefined;
      if (deleted) {
        if (log.entityType === "project") {
          parts.push(`媒体: ${deleted.mediaCount ?? 0} 个`);
        }
      }
    } else if (log.action === "create" || log.action === "update") {
      if (log.changes.name) parts.push(`名称: ${log.changes.name as string}`);
      if (log.changes.pattern) parts.push(`模式: ${log.changes.pattern as string}`);
      if (log.changes.replacement) parts.push(`替换: ${log.changes.replacement as string}`);
    } else if (log.action === "settings_update") {
      const keys = log.changes.updatedKeys as string[] | undefined;
      if (keys) parts.push(`更新 ${keys.length} 项设置`);
    }

    return parts.length > 0 ? parts.join(" · ") : null;
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-16 animate-fade-in" role="dialog" aria-modal="true" onClick={onClose}>
      <div
        className="w-full max-w-3xl max-h-[80vh] bg-white rounded-2xl shadow-2xl overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-slate-600" />
            <h2 className="text-lg font-semibold text-slate-900">操作历史</h2>
            {stats && (
              <span className="text-sm text-slate-500 font-normal">
                ({stats.total} 条记录)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              onClick={loadLogs}
              disabled={loading}
              className="min-h-11 gap-1.5"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              刷新
            </Button>
            <Button variant="ghost" onClick={handleExportCsv} disabled={exporting} className="min-h-11 gap-1.5">
              <Download className="h-4 w-4" />
              导出 CSV
            </Button>
            <Button variant="ghost" onClick={onClose} className="min-h-11">
              关闭
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-6 py-3 border-b border-slate-100 bg-slate-50">
          <Filter className="h-4 w-4 text-slate-500" />
          <select
            value={entityFilter}
            onChange={(event) => setEntityFilter(event.target.value as typeof entityFilter)}
            className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-700 outline-none focus:border-slate-400"
          >
            {entityFilterOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            value={actionFilter}
            onChange={(event) => setActionFilter(event.target.value as typeof actionFilter)}
            className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-700 outline-none focus:border-slate-400"
          >
            {actionFilterOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={(event) => setDateFrom(event.target.value)}
            className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-700 outline-none focus:border-slate-400"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(event) => setDateTo(event.target.value)}
            className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-700 outline-none focus:border-slate-400"
          />
        </div>

        {(statsError || exportError) && (
          <div className="border-b border-rose-100 bg-rose-50 px-6 py-3 text-sm text-rose-700">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                {statsError && <p>{statsError}</p>}
                {exportError && <p>{exportError}</p>}
              </div>
            </div>
          </div>
        )}

        <div className="overflow-y-auto max-h-[60vh] p-4">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="h-8 w-8 animate-spin rounded-full border-3 border-slate-200 border-t-slate-900" />
            </div>
          ) : logsError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-rose-800">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 flex-1 gap-2">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-medium">操作历史加载失败</p>
                    <p className="mt-1 text-sm leading-6 text-rose-700">{logsError}</p>
                  </div>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadLogs()}>
                  <RefreshCw className="mr-2 h-4 w-4" />
                  重试
                </Button>
              </div>
            </div>
          ) : logs.length === 0 ? (
            <div className="text-center py-12 text-slate-500">
              <Clock className="h-12 w-12 mx-auto mb-3 text-slate-300" />
              <p>暂无操作记录</p>
            </div>
          ) : (
            <div className="space-y-2">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 hover:bg-slate-100 transition-colors"
                >
                  <div className={`px-2 py-1 rounded-full text-xs font-medium ${actionColors[log.action] || "bg-slate-100 text-slate-600"}`}>
                    {actionLabels[log.action] || log.action}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900">
                        {entityTypeLabels[log.entityType] || log.entityType}
                      </span>
                      {log.entityName && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-700 truncate">{log.entityName}</span>
                        </>
                      )}
                    </div>
                    {formatChanges(log) && (
                      <p className="text-sm text-slate-500 mt-0.5">{formatChanges(log)}</p>
                    )}
                    <p className="text-xs text-slate-400 mt-1">{formatAuditRelativeTime(log.createdAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
