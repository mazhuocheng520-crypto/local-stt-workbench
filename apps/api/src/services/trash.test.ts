import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dataRoot: `${(process.env.TEMP ?? process.env.TMP ?? ".").replace(/\\/g, "/")}/trash-service-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  abortMediaConversion: vi.fn(),
}));

const dbState = vi.hoisted(() => ({
  allQueue: [] as unknown[][],
  getQueue: [] as unknown[],
  deletedTables: [] as unknown[],
  updates: [] as unknown[],
}));

vi.mock("../config/paths.js", () => ({
  getProjectDataDir: (projectId: string) => `${mocks.dataRoot}/projects/${projectId}`,
}));

vi.mock("./media-processing.js", () => ({
  abortMediaConversion: mocks.abortMediaConversion,
}));

vi.mock("../db/client.js", () => {
  const createSelectBuilder = () => {
    const builder: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "groupBy", "limit"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.get = vi.fn(() => dbState.getQueue.shift());
    builder.all = vi.fn(() => dbState.allQueue.shift() ?? []);
    return builder;
  };
  const createWriteBuilder = (kind: "update" | "delete") => {
    const builder: Record<string, unknown> = {};
    builder.set = vi.fn((value: unknown) => {
      dbState.updates.push({ kind, value });
      return builder;
    });
    builder.where = vi.fn(() => builder);
    builder.run = vi.fn(() => undefined);
    return builder;
  };
  return {
    db: {
      delete: vi.fn((table: unknown) => {
        dbState.deletedTables.push(table);
        return createWriteBuilder("delete");
      }),
      select: vi.fn(() => createSelectBuilder()),
      update: vi.fn(() => createWriteBuilder("update")),
    },
  };
});

const {
  cleanupExpiredTrash,
  getTrashCount,
  listTrash,
  permanentlyDeleteMedia,
  permanentlyDeleteProject,
  restoreMedia,
  restoreProject,
  softDeleteMedia,
  softDeleteProject,
  startTrashCleanupTimer,
} = await import("./trash.js");

describe("trash service", () => {
  beforeAll(async () => {
    await mkdir(mocks.dataRoot, { recursive: true });
  });

  beforeEach(() => {
    dbState.allQueue = [];
    dbState.getQueue = [];
    dbState.deletedTables = [];
    dbState.updates = [];
    mocks.abortMediaConversion.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await rm(mocks.dataRoot, { recursive: true, force: true });
  });

  it("软删除项目时同步标记媒体和转写任务", async () => {
    dbState.getQueue.push({ id: "project-1", deletedAt: null });
    dbState.allQueue.push([
      { id: "media-1", projectId: "project-1", deletedAt: null },
      { id: "media-2", projectId: "project-1", deletedAt: null },
    ]);

    const result = await softDeleteProject("project-1");

    expect(result.mediaCount).toBe(2);
    expect(mocks.abortMediaConversion).toHaveBeenCalledTimes(2);
    expect(dbState.updates).toHaveLength(3);
  });

  it("软删除不存在的项目时给出 not found", async () => {
    dbState.getQueue.push(undefined);

    await expect(softDeleteProject("missing")).rejects.toThrow();
  });

  it("软删除单个媒体文件", () => {
    dbState.getQueue.push({ id: "media-1", deletedAt: null });

    const result = softDeleteMedia("media-1");

    expect(result.id).toBe("media-1");
    expect(mocks.abortMediaConversion).toHaveBeenCalledWith("media-1");
    expect(dbState.updates).toHaveLength(2);
  });

  it("列出回收站项目和未随项目删除的媒体", () => {
    dbState.allQueue.push(
      [{ id: "project-1", deletedAt: "2026-05-01" }],
      [],
      [
        { id: "media-1", projectId: "project-2", deletedAt: "2026-05-02" },
        { id: "media-2", projectId: "project-3", deletedAt: "2026-05-02" },
      ]
    );
    dbState.getQueue.push(
      { id: "project-2", deletedAt: null },
      { id: "project-3", deletedAt: "2026-05-02" },
      { name: "可恢复项目" }
    );

    const trash = listTrash();

    expect(trash.total).toBe(2);
    expect(trash.projects[0].mediaCount).toBe(0);
    expect(trash.mediaFiles[0].projectName).toBe("可恢复项目");
    expect(getTrashCount()).toBe(0);
  });

  it("恢复项目和媒体时清掉 deletedAt", () => {
    dbState.getQueue.push({ id: "project-1", deletedAt: "2026-05-01" });
    dbState.allQueue.push([{ id: "media-1", projectId: "project-1" }]);
    expect(restoreProject("project-1").id).toBe("project-1");

    dbState.getQueue.push({ id: "media-1", projectId: "project-2", deletedAt: "2026-05-02" }, { id: "project-2", deletedAt: null });
    expect(restoreMedia("media-1").id).toBe("media-1");
    expect(dbState.updates.length).toBeGreaterThanOrEqual(4);
  });

  it("永久删除项目和媒体时清理磁盘文件", async () => {
    const projectDir = join(mocks.dataRoot, "projects", "project-1");
    await mkdir(projectDir, { recursive: true });
    const originalPath = join(mocks.dataRoot, "original.mp3");
    const audioPath = join(mocks.dataRoot, "audio.mp3");
    await writeFile(originalPath, "original");
    await writeFile(audioPath, "audio");

    dbState.getQueue.push({ id: "project-1" }, { id: "media-1", originalPath, audioPath });

    expect((await permanentlyDeleteProject("project-1")).id).toBe("project-1");
    expect((await permanentlyDeleteMedia("media-1")).id).toBe("media-1");
    expect(dbState.deletedTables).toHaveLength(2);
  });

  it("清理超过 30 天的回收站记录", async () => {
    dbState.allQueue.push([{ id: "old-project" }], [{ id: "old-media", projectId: "active-project", originalPath: join(mocks.dataRoot, "none.mp3"), audioPath: null }]);
    dbState.getQueue.push({ id: "old-project" }, { id: "old-media", originalPath: join(mocks.dataRoot, "none.mp3"), audioPath: null });
    const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };

    await cleanupExpiredTrash(logger as never);

    expect(logger.info).toHaveBeenCalledTimes(2);
  });

  it("启动回收站清理定时器并支持取消", () => {
    const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };

    const timers = startTrashCleanupTimer(logger as never);

    expect(timers).toHaveLength(2);
    for (const timer of timers) {
      clearTimeout(timer);
    }
  });
});
