import { useEffect } from "react";
import { toUserErrorMessage } from "@/lib/error-messages";

export const appTitle = "录音转写工作台";
export const appVersion = "1.0.2";

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export function toFirstUserErrorMessage(errors: unknown[], fallback = "") {
  const first = errors.find(Boolean);
  return first ? toUserErrorMessage(first, fallback || "操作失败，请稍后重试") : fallback;
}

export function formatTransportName(transport: string) {
  if (transport === "flash") {
    return "极速转写";
  }
  if (transport === "standard") {
    return "标准转写";
  }
  return transport;
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function formatRelativeTime(value: string) {
  const diffMs = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diffMs)) {
    return formatDate(value);
  }
  const minutes = Math.max(0, Math.floor(diffMs / 60000));
  if (minutes < 1) {
    return "刚刚";
  }
  if (minutes < 60) {
    return `${minutes} 分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days} 天前`;
  }
  return formatDate(value);
}

export function formatDuration(value: number) {
  const totalSeconds = Math.max(0, Math.round(value));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function formatBytes(value: number) {
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatJobStatusName(status: string) {
  if (status === "succeeded") {
    return "已完成";
  }
  if (status === "failed") {
    return "失败";
  }
  if (status === "partial_failure") {
    return "部分完成";
  }
  if (status === "running") {
    return "转写中";
  }
  if (status === "cancelled") {
    return "已取消";
  }
  if (status === "pending") {
    return "等待中";
  }
  return status;
}
