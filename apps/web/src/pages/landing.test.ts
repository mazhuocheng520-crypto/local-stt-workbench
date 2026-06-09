import { describe, expect, it } from "vitest";
import { buildLandingBackendStatus } from "./landing-backend-status";

describe("landing backend status", () => {
  it("returns null when backend health is not in error state", () => {
    expect(buildLandingBackendStatus({ isError: false, isFetching: false })).toBeNull();
  });

  it("explains backend outages on the first screen", () => {
    const status = buildLandingBackendStatus({
      isError: true,
      isFetching: false,
      error: new Error("Failed to fetch"),
    });

    expect(status?.title).toBe("后端服务不可用");
    expect(status?.description).toContain("本地 API 后端");
    expect(status?.retryLabel).toBe("重新检查");
    expect(status?.settingsLabel).toBe("打开设置");
  });

  it("uses a checking label while retrying", () => {
    expect(buildLandingBackendStatus({ isError: true, isFetching: true })?.retryLabel).toBe("检查中");
  });
});
