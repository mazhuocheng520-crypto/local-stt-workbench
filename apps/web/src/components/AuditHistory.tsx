import { Clock, Filter, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { getAuditLogStats, listAuditLogs, type AuditLog } from "@/lib/api";
import { Button } from "./ui/button";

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
  dictionary: "字典",
  dict_entry: "词条",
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

interface Props {
  open: boolean;
  onClose: () => void;
}

export function AuditHistory({ open, onClose }: Props) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [stats, setStats] = useState<{ total: number; byAction: Record<string, number>; byEntityType: Record<string, number> } | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"all" | "project" | "dictionary" | "dict_entry" | "settings">("all");

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listAuditLogs({
        limit: 50,
        entityType: filter === "all" ? undefined : filter,
      });
      setLogs(result.logs);
    } catch (error) {
      console.error("加载历史记录失败:", error);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  const loadStats = useCallback(async () => {
    try {
      const result = await getAuditLogStats();
      setStats(result);
    } catch (error) {
      console.error("加载统计失败:", error);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadLogs();
      void loadStats();
    }
  }, [open, loadLogs, loadStats]);

  function formatTime(isoString: string) {
    const date = new Date(isoString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return "刚刚";
    if (diffMins < 60) return `${diffMins} 分钟前`;
    if (diffHours < 24) return `${diffHours} 小时前`;
    if (diffDays < 7) return `${diffDays} 天前`;

    return date.toLocaleString("zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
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
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-16 animate-fade-in" onClick={onClose}>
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
              size="sm"
              variant="ghost"
              onClick={loadLogs}
              disabled={loading}
              className="gap-1.5"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              刷新
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              关闭
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2 px-6 py-3 border-b border-slate-100 bg-slate-50">
          <Filter className="h-4 w-4 text-slate-500" />
          <div className="flex gap-1.5">
            {[
              { value: "all", label: "全部" },
              { value: "project", label: "项目" },
              { value: "dictionary", label: "字典" },
              { value: "dict_entry", label: "词条" },
              { value: "settings", label: "设置" },
            ].map((f) => (
              <button
                key={f.value}
                onClick={() => setFilter(f.value as typeof filter)}
                className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                  filter === f.value
                    ? "bg-slate-900 text-white"
                    : "bg-white text-slate-600 hover:bg-slate-100"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-y-auto max-h-[60vh] p-4">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="h-8 w-8 animate-spin rounded-full border-3 border-slate-200 border-t-slate-900" />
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
                    <p className="text-xs text-slate-400 mt-1">{formatTime(log.createdAt)}</p>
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
