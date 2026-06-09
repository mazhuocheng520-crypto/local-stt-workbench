import { describe, expect, it } from "vitest";
import { formatAuditHistoryError, formatAuditRelativeTime } from "./audit-history-helpers";

describe("AuditHistory helpers", () => {
  it("把网络异常转换为用户能看懂的操作历史错误", () => {
    expect(formatAuditHistoryError(new Error("Failed to fetch"), "操作历史加载失败，请稍后重试")).toBe(
      "网络异常，请检查连接后重试"
    );
  });

  it("隐藏技术性异常细节并使用操作历史兜底文案", () => {
    expect(formatAuditHistoryError(new Error("ZodError: expected string received number"), "操作历史加载失败，请稍后重试")).toBe(
      "操作历史加载失败，请稍后重试"
    );
  });

  it("稳定格式化最近操作时间", () => {
    const now = new Date("2026-06-04T12:00:00.000Z");

    expect(formatAuditRelativeTime("2026-06-04T11:59:30.000Z", now)).toBe("刚刚");
    expect(formatAuditRelativeTime("2026-06-04T11:45:00.000Z", now)).toBe("15 分钟前");
    expect(formatAuditRelativeTime("2026-06-04T09:00:00.000Z", now)).toBe("3 小时前");
    expect(formatAuditRelativeTime("2026-06-02T12:00:00.000Z", now)).toBe("2 天前");
  });
});
