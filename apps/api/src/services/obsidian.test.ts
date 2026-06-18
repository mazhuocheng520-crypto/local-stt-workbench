import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  allQueue: [] as unknown[][],
  getQueue: [] as unknown[],
  inserts: [] as unknown[],
  updates: [] as unknown[],
}));

vi.mock("../db/client.js", () => {
  const createSelectBuilder = () => {
    const builder: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "innerJoin", "groupBy", "limit"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.get = vi.fn(() => dbState.getQueue.shift());
    builder.all = vi.fn(() => dbState.allQueue.shift() ?? []);
    return builder;
  };
  const createWriteBuilder = (kind: "insert" | "update") => {
    const builder: Record<string, unknown> = {};
    builder.values = vi.fn((value: unknown) => {
      dbState.inserts.push(value);
      return builder;
    });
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
      select: vi.fn(() => createSelectBuilder()),
      insert: vi.fn(() => createWriteBuilder("insert")),
      update: vi.fn(() => createWriteBuilder("update")),
    },
  };
});

vi.mock("./reference-materials.js", () => ({
  collectProjectReferenceHotwords: vi.fn(() => [{ word: "火山引擎", createdAt: "2026-05-27" }]),
}));

vi.mock("./transcription.js", () => ({
  exportTranscriptHighlights: vi.fn(() => ({ filename: "highlights.md", content: "## 重点\n火山引擎" })),
  exportTranscriptJob: vi.fn(() => ({ filename: "job.md", content: "# 原稿\n火山引擎 帮我转写" })),
  getJob: vi.fn(() => ({
    id: "job-1",
    mediaFileId: "media-1",
    projectName: "课堂/项目",
    mediaName: "第一节课.mp3",
    createdAt: "2026-05-27T00:00:00.000Z",
  })),
}));

const { getObsidianConfig, saveObsidianConfig, syncAllJobsToObsidian, syncJobToObsidian } = await import("./obsidian.js");

describe("obsidian service", () => {
  let vaultDir = "";

  beforeEach(async () => {
    dbState.allQueue = [];
    dbState.getQueue = [];
    dbState.inserts = [];
    dbState.updates = [];
    vaultDir = await mkdtemp(join(tmpdir(), "obsidian-vault-"));
  });

  afterEach(async () => {
    await rm(vaultDir, { recursive: true, force: true });
  });

  function configRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "singleton",
      vaultPath: vaultDir,
      subfolder: "听课记",
      autoSyncEnabled: false,
      syncOptionsJson: JSON.stringify({
        includeOriginal: true,
        includeAiDraft: true,
        includeSummary: true,
        includeHighlights: true,
        appendDailyNote: false,
      }),
      createdAt: "2026-05-27T00:00:00.000Z",
      updatedAt: "2026-05-27T00:00:00.000Z",
      ...overrides,
    };
  }

  it("首次读取配置时创建默认配置", () => {
    dbState.getQueue.push(undefined, configRow({ vaultPath: "", syncOptionsJson: "{bad json" }));

    const config = getObsidianConfig();

    expect(config.vaultPath).toBe("");
    expect(config.syncOptions.includeOriginal).toBe(true);
    expect(dbState.inserts).toHaveLength(1);
  });

  it("保存配置时合并同步选项", () => {
    dbState.getQueue.push(configRow({ vaultPath: "old" }), configRow({ vaultPath: "new" }));

    const config = saveObsidianConfig({
      vaultPath: "new",
      syncOptions: { appendDailyNote: true },
    });

    expect(config.vaultPath).toBe("new");
    expect(dbState.updates[0]).toMatchObject({
      kind: "update",
      value: expect.objectContaining({ vaultPath: "new" }),
    });
  });

  it("拒绝未配置本地笔记文件夹时同步", () => {
    dbState.getQueue.push(configRow({ vaultPath: "" }));

    expect(() => syncJobToObsidian("job-1")).toThrow("Obsidian");
  });

  it("同步单个转写任务到本地笔记文件夹", () => {
    dbState.getQueue.push(configRow(), { id: "media-1", projectId: "project-1", deletedAt: null });

    const result = syncJobToObsidian("job-1");

    expect(result.path).toContain("听课记");
    expect(existsSync(result.path)).toBe(true);
    const content = readFileSync(result.path, "utf8");
    expect(content).toContain("source: local-stt-workbench");
    expect(content).toContain("[[火山引擎]]");
    expect(content).toContain("## 重点");
  });

  it("重复同步同一任务时复用已有笔记并避免 Daily Note 重复追加", async () => {
    await mkdir(join(vaultDir, "Daily Notes"), { recursive: true });
    const dailyPath = join(vaultDir, "Daily Notes", `${new Date().toISOString().slice(0, 10)}.md`);
    await writeFile(dailyPath, "# today", "utf8");
    dbState.getQueue.push(
      configRow({ syncOptionsJson: JSON.stringify({ ...JSON.parse(configRow().syncOptionsJson), appendDailyNote: true }) }),
      { id: "media-1", projectId: "project-1", deletedAt: null },
      configRow({ syncOptionsJson: JSON.stringify({ ...JSON.parse(configRow().syncOptionsJson), appendDailyNote: true }) }),
      { id: "media-1", projectId: "project-1", deletedAt: null }
    );

    const first = syncJobToObsidian("job-1");
    const second = syncJobToObsidian("job-1");

    expect(second.path).toBe(first.path);
    const syncedFiles = readdirSync(join(vaultDir, "听课记")).filter((file) => file.endsWith(".md"));
    expect(syncedFiles).toHaveLength(1);
    const dailyContent = readFileSync(dailyPath, "utf8");
    expect(dailyContent.match(/\[\[课堂_项目-第一节课\.mp3\]\]/g)).toHaveLength(1);
  });

  it("同步时不会写出本地笔记文件夹外", () => {
    dbState.getQueue.push(configRow({ subfolder: "../escape" }), { id: "media-1", projectId: "project-1", deletedAt: null });

    expect(() => syncJobToObsidian("job-1")).toThrow("Vault");
  });

  it("批量同步记录成功和失败详情", async () => {
    await mkdir(join(vaultDir, "Daily Notes"), { recursive: true });
    await writeFile(join(vaultDir, "Daily Notes", `${new Date().toISOString().slice(0, 10)}.md`), "# today");
    dbState.allQueue.push([{ id: "job-1", status: "succeeded" }, { id: "job-2", status: "succeeded" }]);
    dbState.getQueue.push(
      configRow({ appendDailyNote: true }),
      { id: "media-1", projectId: "project-1", deletedAt: null },
      configRow({ vaultPath: "" })
    );

    const result = syncAllJobsToObsidian();

    expect(result.total).toBe(2);
    expect(result.results[0].path).toBeTruthy();
    expect(result.results[1].error).toContain("Obsidian");
  });
});
