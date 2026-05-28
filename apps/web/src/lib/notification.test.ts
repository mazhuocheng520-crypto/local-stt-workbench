import { afterEach, describe, expect, it, vi } from "vitest";
import { canNotifyRevisionStatus, ensureNotificationPermission, getNotificationPermissionState, notifyRevisionDone } from "./notification";

describe("revision notification helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("filters statuses by user preference", () => {
    expect(canNotifyRevisionStatus("succeeded", "all")).toBe(true);
    expect(canNotifyRevisionStatus("partial_failure", "all")).toBe(true);
    expect(canNotifyRevisionStatus("failed", "all")).toBe(true);

    expect(canNotifyRevisionStatus("succeeded", "success")).toBe(true);
    expect(canNotifyRevisionStatus("failed", "success")).toBe(false);

    expect(canNotifyRevisionStatus("succeeded", "failed")).toBe(false);
    expect(canNotifyRevisionStatus("partial_failure", "failed")).toBe(true);
    expect(canNotifyRevisionStatus("failed", "failed")).toBe(true);

    expect(canNotifyRevisionStatus("succeeded", "none")).toBe(false);
  });

  it("silently degrades when browser notifications are unavailable", async () => {
    vi.stubGlobal("window", {});

    expect(getNotificationPermissionState()).toBe("unsupported");
    await expect(ensureNotificationPermission()).resolves.toBe(false);

    expect(() =>
      notifyRevisionDone({
        jobName: "数学课长稿",
        status: "succeeded",
        jobUrl: "http://localhost:5173/jobs/1",
      })
    ).not.toThrow();
  });

  it("creates a notification and returns to the job when clicked", () => {
    const focus = vi.fn();
    const location = { href: "http://localhost:5173/jobs/1" };
    const created: Array<{ onclick: Notification["onclick"] }> = [];
    const NotificationMock = vi.fn(function (this: { onclick: Notification["onclick"] }) {
      this.onclick = null;
      created.push(this);
    });
    Object.assign(NotificationMock, {
      permission: "granted",
      requestPermission: vi.fn(),
    });
    vi.stubGlobal("window", {
      Notification: NotificationMock,
      focus,
      location,
    });

    notifyRevisionDone({
      jobName: "数学课长稿",
      status: "succeeded",
      jobUrl: "http://localhost:5173/jobs/1?revision=done",
    });

    expect(NotificationMock).toHaveBeenCalledWith("AI 整理完成", {
      body: "数学课长稿",
      icon: "/favicon.svg",
    });

    created[0]?.onclick?.call({} as Notification, new Event("click"));

    expect(focus).toHaveBeenCalled();
    expect(location.href).toBe("http://localhost:5173/jobs/1?revision=done");
  });
});
