import { describe, expect, it } from "vitest";
import { resolveApiPaths } from "./paths.js";

describe("api path resolution", () => {
  it("uses the package root for migrations in source and dist layouts", () => {
    const source = resolveApiPaths("C:/repo/apps/api/src/config", {});
    expect(source.packageRoot.replace(/\\/g, "/")).toBe("C:/repo/apps/api");
    expect(source.workspaceRoot.replace(/\\/g, "/")).toBe("C:/repo");
    expect(source.migrationsDir.replace(/\\/g, "/")).toBe("C:/repo/apps/api/drizzle");

    const dist = resolveApiPaths("C:/repo/apps/api/dist/config", {});
    expect(dist.packageRoot.replace(/\\/g, "/")).toBe("C:/repo/apps/api");
    expect(dist.migrationsDir.replace(/\\/g, "/")).toBe("C:/repo/apps/api/drizzle");
  });

  it("supports desktop sidecar overrides", () => {
    const paths = resolveApiPaths("C:/Program Files/TingKe/resources/desktop-api/dist/config", {
      API_ROOT_DIR: "C:/Program Files/TingKe/resources/desktop-api",
      DATA_DIR: "C:/Users/A/AppData/Roaming/com.mazhuocheng.local-stt-workbench",
      MIGRATIONS_DIR: "C:/Program Files/TingKe/resources/desktop-api/drizzle",
      WORKSPACE_ROOT: "",
    });

    expect(paths.packageRoot.replace(/\\/g, "/")).toBe("C:/Program Files/TingKe/resources/desktop-api");
    expect(paths.dataDir.replace(/\\/g, "/")).toBe("C:/Users/A/AppData/Roaming/com.mazhuocheng.local-stt-workbench");
    expect(paths.migrationsDir.replace(/\\/g, "/")).toBe("C:/Program Files/TingKe/resources/desktop-api/drizzle");
  });
});
