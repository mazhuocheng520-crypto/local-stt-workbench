import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let tempDataDir: string;
let db: (typeof import("../db/client.js"))["db"];
let closeDatabase: (typeof import("../db/client.js"))["closeDatabase"];
let applyMigrations: (typeof import("../db/client.js"))["applyMigrations"];
let promptTemplates: typeof import("../db/schema.js").promptTemplates;
let ensureBuiltInPromptTemplates: typeof import("./prompt-templates.js").ensureBuiltInPromptTemplates;
let getPromptTemplate: typeof import("./prompt-templates.js").getPromptTemplate;

describe("prompt templates", () => {
  beforeAll(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "local-stt-prompt-templates-"));
    process.env.DATA_DIR = tempDataDir;
    process.env.NODE_ENV = "test";

    ({ db, closeDatabase, applyMigrations } = await import("../db/client.js"));
    ({ promptTemplates } = await import("../db/schema.js"));
    ({ ensureBuiltInPromptTemplates, getPromptTemplate } = await import("./prompt-templates.js"));
    applyMigrations();
  });

  afterAll(async () => {
    closeDatabase?.();
    delete process.env.DATA_DIR;
    await rm(tempDataDir, { recursive: true, force: true });
  });

  it("updates stale built-in template content", () => {
    db.insert(promptTemplates)
      .values({
        id: "22222222-2222-4222-8222-222222222222",
        name: "旧模板",
        description: "旧描述",
        content: "旧内容",
        isBuiltIn: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      })
      .run();

    ensureBuiltInPromptTemplates();
    const template = getPromptTemplate("22222222-2222-4222-8222-222222222222");

    expect(template.name).toBe("通顺流畅整理");
    expect(template.isBuiltIn).toBe(true);
    expect(template.content).toContain("轻结构化");
    expect(template.content).toContain("附录");
  });
});
