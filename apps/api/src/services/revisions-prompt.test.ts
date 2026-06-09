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

  it("includes course cleanup and precheck rules in built prompts", () => {
    const polished = revisionPromptTestUtils.buildSystemPrompt("polished", "openai", null, "article");
    expect(polished).toContain("课程轻结构化规则");
    expect(polished).toContain("附录A｜疑似串音");
    expect(polished).toContain("百分之三十");
    expect(polished).toContain("不能改成讲义式总结");

    const doubts = revisionPromptTestUtils.buildSystemPrompt("doubts", "openai", null, "segments");
    expect(doubts).toContain("在处理改写或总结之前");
    expect(doubts).toContain("地址：街道、城市、邮编");
    expect(doubts).toContain("产品名称 / 品牌名称");
    expect(doubts).toContain("term 只能放 2-10 个字的原词/词组");
    expect(doubts).toContain("suggestedTerm 只能放建议改成的词组");
    expect(doubts).toContain("系统自动入库");
    expect(doubts).toContain("metadata.completeCheck");

    const summary = revisionPromptTestUtils.buildSystemPrompt("summary", "openai", null, "segments");
    expect(summary).toContain("80字以内");
    expect(summary).toContain("不允许用“本段主要”");
  });

  it("passes selected hotwords into user messages", () => {
    const message = revisionPromptTestUtils.buildUserMessage(
      ["蔡老师", "太子老师", "状元 398"],
      [{ id: randomUUID(), idx: 0, startMs: 0, endMs: 1000, text: "原文" }],
      1,
      1
    );

    expect(message).toContain("专业词列表");
    expect(message).toContain("只返回 JSON");
    expect(message).toContain("蔡老师、太子老师、状元 398");
  });

  it("builds doubts schema with backend-only metadata", () => {
    const schema = revisionPromptTestUtils.revisionJsonSchema("doubts", "segments");
    expect(schema).toMatchObject({
      name: "transcript_doubts",
      schema: {
        type: "object",
        required: ["items", "metadata"],
        properties: {
          items: {
            items: {
              required: ["segmentId", "term", "suggestedTerm", "revisedText", "note"],
            },
          },
        },
      },
    });
  });

  it("keeps doubts as term-first items instead of sentence-only suggestions", () => {
    const segmentId = randomUUID();
    const items = revisionPromptTestUtils.parseRevisionResponse(
      JSON.stringify({
        items: [
          {
            segmentId,
            term: "状元398",
            suggestedTerm: "状元 398",
            revisedText: "今天讲状元398的种植表现。",
            note: "疑似作物品种，需要确认。",
          },
        ],
        metadata: { completeCheck: true, uncoveredReason: null },
      }),
      "doubts"
    );

    expect(items).toEqual([
      {
        segmentId,
        term: "状元398",
        suggestedTerm: "状元 398",
        revisedText: "今天讲状元398的种植表现。",
        kind: "question",
        note: "疑似作物品种，需要确认。",
      },
    ]);
  });

  it("merges summaries without corrupted prefix text", () => {
    const merged = revisionPromptTestUtils.mergeSummaries([
      { overview: "第一段概要。", chapters: [], keyPoints: ["A"], actionItems: [], terms: [] },
      { overview: "第二段概要。", chapters: [], keyPoints: ["B"], actionItems: [], terms: [] },
    ]);

    expect(merged.overview).toBe("第一段概要。\n\n第二段概要。");
    expect(merged.overview).not.toContain("???");
    expect(merged.keyPoints).toEqual(["A", "B"]);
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
