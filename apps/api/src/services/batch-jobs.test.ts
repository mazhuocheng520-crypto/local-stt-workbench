import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dataRoot: `${(process.env.TEMP ?? process.env.TMP ?? ".").replace(/\\/g, "/")}/batch-jobs-${Date.now()}-${Math.random().toString(16).slice(2)}`,
}));

vi.mock("../config/paths.js", () => ({ dataDir: mocks.dataRoot }));
vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("./transcription.js", () => ({
  createTranscriptJob: vi.fn(),
  exportTranscriptJob: vi.fn(),
}));
vi.mock("./trash.js", () => ({ softDeleteMedia: vi.fn() }));

const { __batchJobTestInternals } = await import("./batch-jobs.js");

describe("batch job helpers", () => {
  beforeAll(async () => {
    await mkdir(mocks.dataRoot, { recursive: true });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await rm(join(mocks.dataRoot, "batch-exports"), { recursive: true, force: true });
  });

  afterAll(async () => {
    await rm(mocks.dataRoot, { recursive: true, force: true });
  });

  it("解析 payload 并按任务类型取条目", () => {
    const payload = __batchJobTestInternals.parsePayload(
      '{"mediaIds":["m1"],"jobIds":["j1","j2"],"format":"txt","transport":"standard","dictionaryIds":["d1"],"includeProjectTerms":true}'
    );

    expect(payload.format).toBe("txt");
    expect(payload.transport).toBe("standard");
    expect(payload.dictionaryIds).toEqual(["d1"]);
    expect(payload.includeProjectTerms).toBe(true);
    expect(__batchJobTestInternals.listPayloadItems("export", payload)).toEqual(["j1", "j2"]);
    expect(__batchJobTestInternals.listPayloadItems("delete", payload)).toEqual(["m1"]);
    expect(__batchJobTestInternals.parsePayload("{bad json")).toEqual({});
  });

  it("拒绝创建空批处理任务", () => {
    expect(() => __batchJobTestInternals.requirePayloadItems("export", { jobIds: [] })).toThrow("批量导出至少需要一个已完成的转写任务");
    expect(() => __batchJobTestInternals.requirePayloadItems("transcribe", { mediaIds: [] })).toThrow("批量转写至少需要一个媒体文件");
    expect(__batchJobTestInternals.requirePayloadItems("delete", { mediaIds: ["m1"] })).toEqual(["m1"]);
  });

  it("重试失败批次时只保留失败项", () => {
    expect(
      __batchJobTestInternals.buildRetryPayload("transcribe", {
        mediaIds: ["m1", "m2", "m3"],
        transport: "standard",
        dictionaryIds: ["d1"],
        includeProjectTerms: true,
        failures: [{ itemId: "m2", message: "provider timeout" }],
      })
    ).toEqual({
      mediaIds: ["m2"],
      transport: "standard",
      dictionaryIds: ["d1"],
      includeProjectTerms: true,
    });

    expect(
      __batchJobTestInternals.buildRetryPayload("export", {
        jobIds: ["j1", "j2", "j3"],
        format: "md",
        failures: [
          { itemId: "j1", message: "missing segment" },
          { itemId: "j3", message: "missing segment" },
        ],
      })
    ).toEqual({
      jobIds: ["j1", "j3"],
      format: "md",
    });
  });

  it("重试旧批次缺少失败详情时保留原始条目", () => {
    expect(
      __batchJobTestInternals.buildRetryPayload("transcribe", {
        mediaIds: ["m1", "m2"],
        transport: "flash",
      })
    ).toEqual({
      mediaIds: ["m1", "m2"],
      transport: "flash",
    });
  });

  it("生成安全且不重复的 zip 文件名", () => {
    const usedNames = new Set<string>();

    expect(__batchJobTestInternals.uniqueZipName(usedNames, "../bad:name?.md")).toBe("bad_name_.md");
    expect(__batchJobTestInternals.uniqueZipName(usedNames, "../bad:name?.md")).toBe("bad_name_-2.md");
    expect(__batchJobTestInternals.uniqueZipName(usedNames, "")).toBe("export.md");
  });

  it("限制并发运行 worker", async () => {
    let running = 0;
    let maxRunning = 0;
    const visited: number[] = [];

    await __batchJobTestInternals.runWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      visited.push(item);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
    });

    expect(visited.sort()).toEqual([1, 2, 3, 4, 5]);
    expect(maxRunning).toBeLessThanOrEqual(2);
  });

  it("批量导出生成 zip 产物", async () => {
    const result = await __batchJobTestInternals.writeBatchExportZip("batch-1", "md", [
      { jobId: "j1", filename: "课堂.md", content: "# 课堂" },
      { jobId: "j2", filename: "课堂.md", content: "# 课堂 2" },
    ]);

    expect(result.filename).toMatch(/^batch-export-md-\d{8}-\d{4}\.zip$/);
    expect(result.contentType).toBe("application/zip");
    expect(result.exportedFiles).toBe(2);
    expect(result.sizeBytes).toBeGreaterThan(0);
    await expect(readFile(result.filePath)).resolves.toBeInstanceOf(Buffer);
  });

  it("格式化导出文件名时间", () => {
    expect(__batchJobTestInternals.formatDateForFilename(new Date("2026-05-27T09:08:00Z"))).toMatch(/20260527-\d{4}/);
  });
});
