import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAppVersionFromRoots } from "./health.js";

const tempDirs: string[] = [];

describe("health version metadata", () => {
  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("prefers the deployed API package version before falling back to the workspace root", async () => {
    const packageRoot = await tempDir("health-package-root-");
    const workspaceRoot = await tempDir("health-workspace-root-");
    await writeFile(join(packageRoot, "package.json"), JSON.stringify({ name: "@local-stt/api", version: "1.0.1" }), "utf8");

    expect(readAppVersionFromRoots([packageRoot, workspaceRoot])).toBe("1.0.1");
  });

  it("falls back to the workspace root version when the API package metadata is missing", async () => {
    const packageRoot = await tempDir("health-package-root-");
    const workspaceRoot = await tempDir("health-workspace-root-");
    await writeFile(join(workspaceRoot, "package.json"), JSON.stringify({ name: "local-stt-workbench", version: "1.0.2" }), "utf8");

    expect(readAppVersionFromRoots([packageRoot, workspaceRoot])).toBe("1.0.2");
  });

  it("returns unknown when no version metadata is available", async () => {
    const packageRoot = await tempDir("health-package-root-");
    const workspaceRoot = await tempDir("health-workspace-root-");

    expect(readAppVersionFromRoots([packageRoot, workspaceRoot])).toBe("unknown");
  });
});

async function tempDir(prefix: string) {
  const path = join(tmpdir(), `${prefix}${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(path, { recursive: true });
  tempDirs.push(path);
  return path;
}
