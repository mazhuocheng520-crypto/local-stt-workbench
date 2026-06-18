import { describe, expect, it } from "vitest";
import { desktopApiBaseUrl, inferDefaultApiBaseUrl, isApiPath, isTauriLikeLocation, normalizeApiBaseUrl, resolveApiUrl } from "./api-url";

describe("api url resolution", () => {
  it("keeps relative API paths unchanged in normal browser origins", () => {
    expect(resolveApiUrl("/api/health", { baseUrl: "", location: { protocol: "http:", hostname: "127.0.0.1" } })).toBe("/api/health");
  });

  it("uses the configured API base URL when present", () => {
    expect(resolveApiUrl("/api/health", { baseUrl: " http://localhost:9000/ " })).toBe("http://localhost:9000/api/health");
  });

  it("routes Tauri production origins to the local API server", () => {
    expect(resolveApiUrl("/api/health", { baseUrl: "", location: { protocol: "https:", hostname: "tauri.localhost" } })).toBe(
      `${desktopApiBaseUrl}/api/health`
    );
    expect(resolveApiUrl("/api/revisions/1/events", { baseUrl: "", location: { protocol: "tauri:", hostname: "" } })).toBe(
      `${desktopApiBaseUrl}/api/revisions/1/events`
    );
  });

  it("does not rewrite non-API paths or absolute URLs", () => {
    expect(resolveApiUrl("/app/projects", { baseUrl: "http://localhost:9000" })).toBe("/app/projects");
    expect(resolveApiUrl("https://example.test/api/health", { baseUrl: "http://localhost:9000" })).toBe("https://example.test/api/health");
  });

  it("exposes small helpers used by distribution checks", () => {
    expect(normalizeApiBaseUrl("http://localhost:5174///")).toBe("http://localhost:5174");
    expect(isApiPath("/api?limit=1")).toBe(true);
    expect(isTauriLikeLocation({ protocol: "https:", hostname: "app.tauri.localhost" })).toBe(true);
    expect(inferDefaultApiBaseUrl({ protocol: "http:", hostname: "localhost" })).toBe("");
  });
});
