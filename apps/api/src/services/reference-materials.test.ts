import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  allQueue: [] as unknown[][],
  getQueue: [] as unknown[],
  inserts: [] as unknown[],
  updates: [] as unknown[],
  deletes: 0,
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
  const createWriteBuilder = () => {
    const builder: Record<string, unknown> = {};
    builder.values = vi.fn((value: unknown) => {
      dbState.inserts.push(value);
      return builder;
    });
    builder.set = vi.fn((value: unknown) => {
      dbState.updates.push(value);
      return builder;
    });
    builder.where = vi.fn(() => builder);
    builder.run = vi.fn(() => undefined);
    return builder;
  };
  const tx = {
    delete: vi.fn(() => {
      dbState.deletes += 1;
      return createWriteBuilder();
    }),
    insert: vi.fn(() => createWriteBuilder()),
    select: vi.fn(() => createSelectBuilder()),
    update: vi.fn(() => createWriteBuilder()),
  };
  return {
    db: {
      delete: vi.fn(() => createWriteBuilder()),
      insert: vi.fn(() => createWriteBuilder()),
      select: vi.fn(() => createSelectBuilder()),
      transaction: vi.fn((callback: (txArg: typeof tx) => unknown) => callback(tx)),
      update: vi.fn(() => createWriteBuilder()),
    },
  };
});

vi.mock("./project-assets.js", () => ({
  assertSupportedProjectAsset: vi.fn(),
  extractTextFromFile: vi.fn(() => Promise.resolve("火山引擎 火山引擎 语音识别 语音识别")),
  isValidProjectTerm: vi.fn((term: string) => term.length > 0 && term.length <= 10),
  normalizeExtractedText: vi.fn((value: string) => value.trim()),
  normalizeProjectTerm: vi.fn((value: string) => value.trim()),
  projectAssetMaxBytes: 50 * 1024 * 1024,
}));

vi.mock("./term-extraction.js", () => ({
  buildHotwordCandidates: vi.fn(({ ngramTerms }: { ngramTerms: Array<{ term: string; frequency?: number; count?: number }> }) =>
    ngramTerms.map((item) => ({
      term: item.term,
      frequency: item.frequency ?? item.count ?? 1,
      confidence: 0.55,
      reviewStatus: "suggested",
      evidence: { methods: ["ngram"], frequency: item.frequency ?? item.count ?? 1 },
    }))
  ),
  extractNgramTermStats: vi.fn(() => [
    { term: "火山引擎", count: 2 },
    { term: "语音识别", count: 2 },
  ]),
}));

const {
  addReferenceMaterialFile,
  collectProjectReferenceHotwords,
  createReferenceMaterial,
  getReferenceMaterial,
  listProjectReferenceAssociations,
  listReferenceMaterials,
  setProjectReferenceAssociations,
} = await import("./reference-materials.js");

describe("reference materials service", () => {
  beforeEach(() => {
    dbState.allQueue = [];
    dbState.getQueue = [];
    dbState.inserts = [];
    dbState.updates = [];
    dbState.deletes = 0;
  });

  function referenceRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "ref-1",
      name: "课程参考资料",
      description: null,
      createdAt: "2026-05-27T00:00:00.000Z",
      updatedAt: "2026-05-27T00:00:00.000Z",
      ...overrides,
    };
  }

  function queueReferenceDetails() {
    dbState.getQueue.push({ total: 1 }, { total: 2 }, { total: 1 });
    dbState.allQueue.push(
      [{ id: "project-1", name: "课堂项目" }],
      [{ id: "file-1", referenceId: "ref-1", type: "text", originalName: "notes.md" }],
      [{ id: "term-1", referenceId: "ref-1", term: "火山引擎", enabled: true }]
    );
  }

  it("列出参考资料时带上文件、提词和关联项目计数", () => {
    dbState.allQueue.push(
      [referenceRow()],
      [{ referenceId: "ref-1", total: 1 }],
      [{ referenceId: "ref-1", total: 2 }],
      [{ referenceId: "ref-1", total: 1 }],
      [{ id: "project-1", name: "课堂项目" }],
      [{ id: "file-1", referenceId: "ref-1", type: "text" }],
      [{ id: "term-1", referenceId: "ref-1", term: "火山引擎" }]
    );

    const rows = listReferenceMaterials({ q: "课程" });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ fileCount: 1, termCount: 2, associatedProjectCount: 1 });
    expect(rows[0].files).toHaveLength(1);
    expect(rows[0].terms).toHaveLength(1);
  });

  it("读取不存在的参考资料时给出 not found", () => {
    dbState.getQueue.push(undefined);

    expect(() => getReferenceMaterial("missing")).toThrow();
  });

  it("创建参考资料后返回完整详情", () => {
    dbState.getQueue.push(referenceRow());
    queueReferenceDetails();

    const row = createReferenceMaterial({ name: "课程参考资料", description: "课堂术语" });

    expect(row.name).toBe("课程参考资料");
    expect(dbState.inserts[0]).toMatchObject({ name: "课程参考资料" });
  });

  it("添加文本文件时抽取提词并更新参考资料", async () => {
    dbState.getQueue.push({ id: "ref-1" }, undefined, undefined, referenceRow());
    queueReferenceDetails();

    const row = await addReferenceMaterialFile({
      referenceId: "ref-1",
      originalName: "notes.md",
      originalPath: "notes.md",
      mimeType: "text/markdown",
      sizeBytes: 1024,
    });

    expect(row.id).toBe("ref-1");
    expect(dbState.inserts.length).toBeGreaterThanOrEqual(3);
    expect(dbState.updates.length).toBeGreaterThanOrEqual(1);
  });

  it("添加图片文件时只存档不提词", async () => {
    dbState.getQueue.push({ id: "ref-1" }, referenceRow());
    queueReferenceDetails();

    const row = await addReferenceMaterialFile({
      referenceId: "ref-1",
      originalName: "scan.png",
      originalPath: "scan.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    });

    expect(row.id).toBe("ref-1");
    expect(dbState.inserts[0]).toMatchObject(expect.objectContaining({ type: "image" }));
  });

  it("拒绝过大的参考资料文件", async () => {
    dbState.getQueue.push({ id: "ref-1" });

    await expect(
      addReferenceMaterialFile({
        referenceId: "ref-1",
        originalName: "large.pdf",
        originalPath: "large.pdf",
        mimeType: "application/pdf",
        sizeBytes: 51 * 1024 * 1024,
      })
    ).rejects.toThrow("50MB");
  });

  it("读取和设置项目关联参考资料", () => {
    dbState.getQueue.push({ id: "project-1" }, { total: 1 }, { total: 2 }, { total: 1 });
    dbState.allQueue.push(
      [
        {
          id: "ref-1",
          name: "课程参考资料",
          description: null,
          createdAt: "2026-05-27",
          updatedAt: "2026-05-27",
          associatedAt: "2026-05-27",
        },
      ],
      [{ id: "project-1", name: "课堂项目" }],
      [{ id: "file-1", referenceId: "ref-1", type: "text" }],
      [{ id: "term-1", referenceId: "ref-1", term: "火山引擎" }]
    );

    const associations = listProjectReferenceAssociations("project-1");

    expect(associations[0]).toMatchObject({ name: "课程参考资料", fileCount: 1 });

    dbState.getQueue.push({ id: "project-1" }, { total: 1 }, { total: 2 }, { total: 1 });
    dbState.allQueue.push(
      [{ id: "ref-1" }],
      [
        {
          id: "ref-1",
          name: "课程参考资料",
          description: null,
          createdAt: "2026-05-27",
          updatedAt: "2026-05-27",
          associatedAt: "2026-05-27",
        },
      ],
      [{ id: "project-1", name: "课堂项目" }],
      [{ id: "file-1", referenceId: "ref-1", type: "text" }],
      [{ id: "term-1", referenceId: "ref-1", term: "火山引擎" }]
    );
    setProjectReferenceAssociations("project-1", ["ref-1", "ref-1"]);
    expect(dbState.deletes).toBe(1);
  });

  it("拒绝关联不存在的参考资料", () => {
    dbState.getQueue.push({ id: "project-1" });
    dbState.allQueue.push([]);

    expect(() => setProjectReferenceAssociations("project-1", ["missing"])).toThrow();
  });

  it("收集项目关联参考资料的启用提词", () => {
    dbState.allQueue.push([{ word: "火山引擎", createdAt: "2026-05-27" }]);

    expect(collectProjectReferenceHotwords("project-1")).toEqual([{ word: "火山引擎", createdAt: "2026-05-27" }]);
  });
});
