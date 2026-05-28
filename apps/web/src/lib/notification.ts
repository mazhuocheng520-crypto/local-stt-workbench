import { safeReadStorage, safeWriteStorage } from "./safe-storage";

export type RevisionNotificationStatus = "succeeded" | "partial_failure" | "failed";
export type RevisionNotificationPreference = "all" | "success" | "failed" | "none";
export type BrowserNotificationPermission = NotificationPermission | "unsupported";

const preferenceKey = "revision.notification.preference";

export function getNotificationPermissionState(): BrowserNotificationPermission {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return window.Notification.permission;
}

export function readRevisionNotificationPreference(): RevisionNotificationPreference {
  const value = safeReadStorage(preferenceKey);
  if (value === "all" || value === "success" || value === "failed" || value === "none") {
    return value;
  }
  return "all";
}

export function writeRevisionNotificationPreference(value: RevisionNotificationPreference) {
  safeWriteStorage(preferenceKey, value);
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return false;
  }
  if (window.Notification.permission === "granted") {
    return true;
  }
  if (window.Notification.permission === "denied") {
    return false;
  }
  const result = await window.Notification.requestPermission();
  return result === "granted";
}

export function canNotifyRevisionStatus(status: RevisionNotificationStatus, preference = readRevisionNotificationPreference()) {
  if (preference === "none") {
    return false;
  }
  if (preference === "success") {
    return status === "succeeded";
  }
  if (preference === "failed") {
    return status === "failed" || status === "partial_failure";
  }
  return true;
}

export function notifyRevisionDone(opts: {
  jobName: string;
  status: RevisionNotificationStatus;
  jobUrl: string;
}) {
  if (typeof window === "undefined" || !("Notification" in window) || window.Notification.permission !== "granted") {
    return;
  }
  if (!canNotifyRevisionStatus(opts.status)) {
    return;
  }
  const title =
    opts.status === "succeeded" ? "AI 整理完成" : opts.status === "partial_failure" ? "AI 整理部分完成" : "AI 整理失败";
  const notification = new window.Notification(title, {
    body: opts.jobName,
    icon: "/favicon.svg",
  });
  notification.onclick = () => {
    window.focus();
    window.location.href = opts.jobUrl;
  };
}
