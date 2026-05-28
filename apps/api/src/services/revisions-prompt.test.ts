import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let tempDataDir: string;
let revisionPromptTestUtils: (typeof import("./revisions.js"))["revisionPromptTestUtils"];
let closeDatabase: (typeof import("../db/client.js"))["closeDatabase"];

describe("revision prompt construction", () => {
  beforeAll(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "local-stt-revisions-prompt-"));
    process.env.DATA_DIR = tempDataDir;
    process.env.NODE_ENV = "test";

    ({ revisionPromptTestUtils } = await import("./revisions.js"));
    ({ closeDatabase } = await import("../db/client.js"));
  });

  afterAll(async () => {
    closeDatabase?.();
    delete process.env.DATA_DIR;
    await rm(tempDataDir, { recursive: true, force: true });
  });

  it("builds article prompts with provider hints and custom template content", () => {
    const prompt = revisionPromptTestUtils.buildSystemPrompt(
      "polished",
      "kimi",
      "自定义要求：保留讲者的农资业务口吻。",
      "article"
    );

    expect(prompt).toContain("【针对国产模型的额外提醒】");
    expect(prompt).toContain("【用户自定义整理模板】");
    expect(prompt).toContain("保留讲者的农资业务口吻");
    expect(prompt).toContain("输出整篇连贯文章");
    expect(prompt).toContain("\"article\"");
    expect(prompt).not.toContain("每段对应原文一段。");

    const schema = revisionPromptTestUtils.revisionJsonSchema("polished", "article");
    expect(schema).toMatchObject({
      name: "transcript_article",
      schema: {
        type: "object",
        required: ["article", "chapters"],
      },
    });
  });

  it("normalizes article revision responses and chapter anchors", () => {
    const firstSegmentId = randomUUID();
    const parsed = revisionPromptTestUtils.parseArticleRevisionResponse(
      JSON.stringify({
        article: "`## 第一章\n\n这是一段整理后的正文，使用中文标点，并且段落清楚。`",
        chapters: [{ title: "第一章", anchorSegmentId: randomUUID() }],
      }),
      [{ id: firstSegmentId, idx: 0, startMs: 0, endMs: 1000, text: "原文" }]
    );

    expect(parsed.article).toContain("整理后的正文");
    expect(parsed.article.startsWith("`")).toBe(false);
    expect(parsed.chapters).toEqual([{ title: "## 第一章", anchorSegmentId: firstSegmentId }]);
  });
});
