import type { TranscriptSegment } from "@local-stt/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPrecheckGuidance,
  buildWorkbenchPrecheckQueue,
  chunkPendingTermInputs,
  cleanChapterTitle,
  correctionPairKey,
  correctionStatsStorageKey,
  deriveWorkbenchProgress,
  deriveWorkbenchStageProgress,
  findArticleChapterForSummaryChapter,
  formatOverviewParagraphs,
  getRemainingCorrectionOccurrences,
  getWorkbenchExportAvailability,
  getOverviewVisibleSlice,
  getWorkbenchSummarySections,
  inferManualCorrectionPair,
  isLearnableCorrectionTerm,
  mergePendingTermConfirmResults,
  normalizeEditableText,
  readCorrectionStats,
  sanitizeFilename,
  shouldScrollToRevisionResult,
  writeCorrectionStats,
} from "./job-helpers";
import type { PendingTermInput } from "./job/shared";

function makeFrequentTerm(term: string, firstSegmentId: string, category: "proper_noun" | "domain_term") {
  return {
    term,
    count: 1,
    firstSegmentId,
    firstSegmentIdx: 0,
    category,
    occurrences: [],
  };
}

function makeDoubtItem(segmentId: string, term: string) {
  return {
    kind: "question",
    segmentId,
    originalText: term,
    revisedText: term,
    accepted: null,
  } as const;
}

function makeSegment(id: string, originalText: string, editedText: string | null = null): TranscriptSegment {
  return {
    id,
    transcriptJobId: "99999999-9999-4999-8999-999999999999",
    idx: 0,
    startMs: 0,
    endMs: 1000,
    originalText,
    editedText,
    edited: editedText !== null,
    isMarked: false,
    reviewerNote: null,
    speakerId: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function installStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal("window", {
    localStorage: {
      getItem: vi.fn((key: string) => store.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        store.set(key, value);
      }),
    },
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("job page helpers", () => {
  it("removes markdown heading markers from chapter titles", () => {
    expect(cleanChapterTitle("## 课程开场")).toBe("课程开场");
    expect(cleanChapterTitle("### 1. 工具分享")).toBe("1. 工具分享");
    expect(cleanChapterTitle("")).toBe("未命名章节");
  });

  it("keeps overview paragraphs readable", () => {
    expect(formatOverviewParagraphs("第一段。\n\n第二段。")).toEqual(["第一段。", "第二段。"]);
    expect(formatOverviewParagraphs("第一段。\n第二段。")).toEqual(["第一段。", "第二段。"]);
    expect(formatOverviewParagraphs("? 1 ???第一段。\n\n? 2 ???第二段。")).toEqual(["第一段。", "第二段。"]);
  });

  it("slices long overview paragraphs until expanded", () => {
    const short = Array.from({ length: 4 }, (_, index) => `第 ${index + 1} 段`);
    expect(getOverviewVisibleSlice(short, false)).toEqual({ items: short, hasMore: false, total: 4 });

    const long = Array.from({ length: 5 }, (_, index) => `第 ${index + 1} 段`);
    expect(getOverviewVisibleSlice(long, false)).toEqual({
      items: long.slice(0, 2),
      hasMore: true,
      total: 5,
    });
    expect(getOverviewVisibleSlice(long, true)).toEqual({ items: long, hasMore: false, total: 5 });
  });

  it("derives summary section visibility and default folded state", () => {
    const sections = getWorkbenchSummarySections({
      overview: "第一段。\n\n第二段。",
      chapters: [{ title: "开场", startMs: 0, endMs: 1000, points: ["要点"] }],
      keyPoints: ["关键要点"],
      actionItems: ["行动建议"],
      terms: [{ term: "挽单奖", explanation: "挽回订单的奖励" }],
    });

    expect(sections.map((section) => [section.id, section.count, section.defaultOpen, section.visible])).toEqual([
      ["overview", 2, true, true],
      ["chapters", 1, true, true],
      ["terms", 1, false, true],
      ["actionItems", 1, false, true],
      ["keyPoints", 1, false, true],
    ]);

    const emptyOptionalSections = getWorkbenchSummarySections({
      overview: "只有概要。",
      chapters: [],
      keyPoints: [],
      actionItems: [],
      terms: [],
    });
    expect(emptyOptionalSections.filter((section) => section.visible).map((section) => section.id)).toEqual(["overview"]);

    const boundaryChapterSections = getWorkbenchSummarySections({
      overview: "summary",
      chapters: Array.from({ length: 20 }, (_, index) => ({ title: `chapter ${index + 1}`, startMs: index, endMs: index + 1, points: [] })),
      keyPoints: [],
      actionItems: [],
      terms: [],
    });
    expect(boundaryChapterSections.find((section) => section.id === "chapters")?.defaultOpen).toBe(true);

    const longChapterSections = getWorkbenchSummarySections({
      overview: "summary",
      chapters: Array.from({ length: 21 }, (_, index) => ({ title: `chapter ${index + 1}`, startMs: index, endMs: index + 1, points: [] })),
      keyPoints: [],
      actionItems: [],
      terms: [],
    });
    expect(longChapterSections.find((section) => section.id === "chapters")?.defaultOpen).toBe(false);
  });

  it("derives the workbench progress current step", () => {
    expect(
      deriveWorkbenchProgress({
        jobStatus: "running",
        precheckStatus: null,
        precheckBusy: false,
        pendingDoubtCount: 0,
        pendingFrequentCount: 0,
        hasSucceededRevision: false,
      }).visible
    ).toBe(false);

    const needsPrecheck = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: null,
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: false,
    });
    expect(needsPrecheck.steps.map((step) => step.status)).toEqual(["done", "current", "pending", "pending"]);
    expect(needsPrecheck.steps[1]?.action).toBe("run_precheck");

    const needsPending = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: "succeeded",
      precheckBusy: false,
      pendingDoubtCount: 2,
      pendingFrequentCount: 3,
      hasSucceededRevision: false,
    });
    expect(needsPending.pendingPrecheckCount).toBe(5);
    expect(needsPending.steps[1]?.action).toBe("open_pending");

    const readyToRevise = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: "succeeded",
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: false,
    });
    expect(readyToRevise.steps.map((step) => step.status)).toEqual(["done", "done", "current", "pending"]);
    expect(readyToRevise.steps[2]?.action).toBe("start_revision");

    const readyToExport = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: "succeeded",
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: true,
    });
    expect(readyToExport.steps.map((step) => step.status)).toEqual(["done", "done", "done", "current"]);
    expect(readyToExport.steps[3]?.action).toBe("export");

    const exportAvailableBeforePrecheckDone = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: null,
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: true,
    });
    expect(exportAvailableBeforePrecheckDone.steps.map((step) => step.status)).toEqual(["done", "current", "done", "pending"]);
    expect(exportAvailableBeforePrecheckDone.steps[3]?.action).toBe("export");
  });

  it("treats partial failure with no pending items as completed precheck", () => {
    const progress = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: "partial_failure",
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: false,
    });

    expect(progress.steps.map((step) => step.status)).toEqual(["done", "done", "current", "pending"]);
    expect(progress.steps[1]?.action).toBe("none");
    expect(progress.steps[2]?.action).toBe("start_revision");
  });

  it("keeps partial failure current when visible precheck items remain", () => {
    const progress = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: "partial_failure",
      precheckBusy: false,
      pendingDoubtCount: 1,
      pendingFrequentCount: 2,
      hasSucceededRevision: false,
    });

    expect(progress.pendingPrecheckCount).toBe(3);
    expect(progress.steps.map((step) => step.status)).toEqual(["done", "current", "pending", "pending"]);
    expect(progress.steps[1]?.action).toBe("open_pending");
  });

  it("keeps succeeded precheck with no pending items completed", () => {
    const progress = deriveWorkbenchProgress({
      jobStatus: "succeeded",
      precheckStatus: "succeeded",
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: false,
    });

    expect(progress.steps.map((step) => step.status)).toEqual(["done", "done", "current", "pending"]);
    expect(progress.steps[1]?.action).toBe("none");
  });

  it("builds the shared precheck queue from frequent terms, doubts, and processed keys", () => {
    const queue = buildWorkbenchPrecheckQueue({
      frequentTerms: [
        makeFrequentTerm("产品名", "11111111-1111-4111-8111-111111111111", "proper_noun"),
        makeFrequentTerm("待核对词", "22222222-2222-4222-8222-222222222222", "domain_term"),
        makeFrequentTerm("已处理词", "33333333-3333-4333-8333-333333333333", "domain_term"),
      ],
      doubtItems: [
        makeDoubtItem("44444444-4444-4444-8444-444444444444", "疑点词"),
        makeDoubtItem("55555555-5555-4555-8555-555555555555", "已忽略疑点"),
      ],
      persistedPendingKeys: ["frequent_term:已处理词:33333333-3333-4333-8333-333333333333"],
      ignoredPendingKeys: ["doubt:已忽略疑点:55555555-5555-4555-8555-555555555555"],
    });

    expect(queue.visiblePrecheckTerms.map((term) => term.term)).toEqual(["待核对词"]);
    expect(queue.autoConfirmableFrequentTerms.map((term) => term.term)).toEqual(["产品名"]);
    expect(queue.visiblePrecheckDoubts.map((item) => item.revisedText)).toEqual(["疑点词"]);
    expect(queue.pendingPrecheckCount).toBe(2);
  });

  it("infers and filters learnable manual correction pairs", () => {
    expect(inferManualCorrectionPair("alpha bad omega", "alpha fine omega")).toEqual({ from: "bad", to: "fine" });
    expect(inferManualCorrectionPair("alpha bad omega", "alpha bad omega")).toBeNull();
    expect(inferManualCorrectionPair("alpha bad omega", "alpha  good omega")).toBeNull();

    expect(isLearnableCorrectionTerm("bad")).toBe(true);
    expect(isLearnableCorrectionTerm("abcdefghijk")).toBe(false);
    expect(isLearnableCorrectionTerm("bad\nterm")).toBe(false);
    expect(isLearnableCorrectionTerm("!!!")).toBe(false);
  });

  it("stores correction learning stats under the shared workbench key", () => {
    const store = installStorage();
    const key = correctionPairKey({ from: "bad", to: "good" });

    writeCorrectionStats("job-1", new Map([[key, { count: 2, prompted: true }]]));

    expect(store.get(correctionStatsStorageKey("job-1"))).toBe(JSON.stringify({ [key]: { count: 2, prompted: true } }));
    expect(readCorrectionStats("job-1").get(key)).toEqual({ count: 2, prompted: true });
  });

  it("ignores malformed correction learning stats", () => {
    const validKey = correctionPairKey({ from: "old", to: "new" });
    installStorage({
      [correctionStatsStorageKey("job-1")]: JSON.stringify({
        [validKey]: { count: 2.8, prompted: false },
        negative: { count: -1, prompted: true },
        invalid: { count: "x", prompted: true },
      }),
      [correctionStatsStorageKey("job-2")]: "{",
    });

    expect(readCorrectionStats("job-1")).toEqual(new Map([[validKey, { count: 2, prompted: false }]]));
    expect(readCorrectionStats("job-2").size).toBe(0);
  });

  it("counts remaining correction occurrences outside the edited segment", () => {
    expect(
      getRemainingCorrectionOccurrences(
        [
          makeSegment("s1", "bad bad"),
          makeSegment("s2", "clean original", "bad clean"),
          makeSegment("s3", "bad"),
        ],
        "bad",
        "s1"
      )
    ).toEqual({ remainingCount: 2, sampleSegmentId: "s2" });
  });

  it("sanitizes individual revision export filenames", () => {
    expect(sanitizeFilename('bad/name?.md')).toBe("bad_name_.md");
    expect(sanitizeFilename("")).toBe("AI整理稿");
    expect(sanitizeFilename("a".repeat(90))).toHaveLength(80);
  });

  it("derives staged workbench progress without making summary a required step", () => {
    const progress = deriveWorkbenchStageProgress({
      jobStatus: "succeeded",
      precheckStatus: "succeeded",
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: true,
      hasSummary: false,
      segmentCount: 12,
      revisionCount: 2,
      markedCount: 3,
      exportAvailable: true,
    });

    expect(progress.primaryAction).toBe("export");
    expect(progress.stages.map((stage) => [stage.id, stage.status, stage.count, stage.action])).toEqual([
      ["proofread", "done", 12, "none"],
      ["precheck", "done", 0, "none"],
      ["revision", "done", 2, "none"],
      ["summary", "current", 0, "none"],
      ["export", "current", 3, "export"],
    ]);
  });

  it("prioritizes staged workbench actions in the core flow", () => {
    const base = {
      jobStatus: "succeeded" as const,
      precheckBusy: false,
      pendingDoubtCount: 0,
      pendingFrequentCount: 0,
      hasSucceededRevision: false,
      hasSummary: false,
      segmentCount: 4,
      revisionCount: 0,
      markedCount: 0,
      exportAvailable: false,
    };

    expect(deriveWorkbenchStageProgress({ ...base, precheckStatus: null }).primaryAction).toBe("run_precheck");
    expect(
      deriveWorkbenchStageProgress({
        ...base,
        precheckStatus: "succeeded",
        pendingDoubtCount: 1,
        pendingFrequentCount: 2,
      }).primaryAction
    ).toBe("open_pending");
    expect(deriveWorkbenchStageProgress({ ...base, precheckStatus: "succeeded" }).primaryAction).toBe("start_revision");
  });

  it("blocks empty workbench exports before calling the API", () => {
    const base = {
      formatCount: 1,
      segmentCount: 3,
      markedCount: 0,
      hasSummary: false,
      hasAiDraft: false,
      includeSummary: false,
      includeAiDraft: false,
      includeOriginalSegments: true,
      includeHighlights: false,
      highlightsOnly: false,
    };

    expect(getWorkbenchExportAvailability(base).canExport).toBe(true);
    expect(getWorkbenchExportAvailability({ ...base, formatCount: 0 })).toMatchObject({ canExport: false });
    expect(getWorkbenchExportAvailability({ ...base, segmentCount: 0 })).toMatchObject({ canExport: false });
    expect(getWorkbenchExportAvailability({ ...base, includeOriginalSegments: false })).toMatchObject({ canExport: false });
    expect(getWorkbenchExportAvailability({ ...base, highlightsOnly: true })).toMatchObject({ canExport: false });
    expect(getWorkbenchExportAvailability({ ...base, highlightsOnly: true, markedCount: 2 })).toMatchObject({ canExport: true });
    expect(getWorkbenchExportAvailability({ ...base, includeOriginalSegments: false, includeSummary: true, hasSummary: true })).toMatchObject({
      canExport: true,
    });
  });

  it("builds guidance for missing precheck", () => {
    expect(buildPrecheckGuidance(false, 0)).toEqual({
      title: "词组核对还没完成",
      description: "为保证整理质量，建议先让 AI 核对一遍人名、品牌、产品名、固定术语等。预计 30-60 秒。",
      primaryLabel: "先核对词组",
      primaryAction: "start_precheck",
    });
  });

  it("builds guidance for pending precheck items", () => {
    expect(buildPrecheckGuidance(true, 3)).toEqual({
      title: "词组核对还没完成",
      description: "还有 3 个待确认项没处理，建议先「确认入库」「替换」或「忽略」，再开始整理。",
      primaryLabel: "去处理疑点",
      primaryAction: "open_pending",
    });
  });

  it("builds guidance for completed precheck", () => {
    expect(buildPrecheckGuidance(true, 0)).toEqual({
      title: "词组核对已完成",
      description: "当前没有待确认项，可以开始整理。",
      primaryLabel: "查看待确认",
      primaryAction: "open_pending",
    });
  });

  it("detects a completed non-summary revision that should scroll to the result", () => {
    expect(
      shouldScrollToRevisionResult(
        [{ id: "revision-1", mode: "polished", status: "running" }],
        [{ id: "revision-1", mode: "polished", status: "succeeded" }],
        "polished"
      )
    ).toBe(true);
  });

  it("does not scroll again when the same revision is already succeeded", () => {
    expect(
      shouldScrollToRevisionResult(
        [{ id: "revision-1", mode: "polished", status: "succeeded" }],
        [{ id: "revision-1", mode: "polished", status: "succeeded" }],
        "polished"
      )
    ).toBe(false);
  });

  it("does not scroll summary completion to the AI revision result", () => {
    expect(
      shouldScrollToRevisionResult(
        [{ id: "revision-2", mode: "summary", status: "running" }],
        [{ id: "revision-2", mode: "summary", status: "succeeded" }],
        "summary"
      )
    ).toBe(false);
  });

  it("finds the article chapter with the largest time overlap", () => {
    const articleChapters = [
      { title: "开场", anchorSegmentId: "s1" },
      { title: "方案", anchorSegmentId: "s2" },
      { title: "收尾", anchorSegmentId: "s4" },
    ];
    const segments = [
      { id: "s1", startMs: 0, endMs: 900 },
      { id: "s2", startMs: 1200, endMs: 1800 },
      { id: "s3", startMs: 2000, endMs: 2400 },
      { id: "s4", startMs: 2600, endMs: 3100 },
    ];

    expect(
      findArticleChapterForSummaryChapter(articleChapters, { startMs: 1000, endMs: 2000 }, segments)
    ).toEqual(articleChapters[1]);
  });

  it("returns null when a summary chapter does not overlap any article chapter", () => {
    const articleChapters = [
      { title: "开场", anchorSegmentId: "s1" },
      { title: "方案", anchorSegmentId: "s2" },
    ];
    const segments = [
      { id: "s1", startMs: 0, endMs: 900 },
      { id: "s2", startMs: 1200, endMs: 1800 },
    ];

    expect(
      findArticleChapterForSummaryChapter(articleChapters, { startMs: 3000, endMs: 3500 }, segments)
    ).toBeNull();
  });

  it("normalizes contentEditable text before saving or inserting pasted text", () => {
    expect(normalizeEditableText("第一行\r\n第二行\r第三行")).toBe("第一行\n第二行\n第三行");
    expect(normalizeEditableText("A\u200BB\u200CC\uFEFFD")).toBe("ABCD");
  });

  it("chunks pending term confirmations at the API limit", () => {
    const items = makePendingTermInputs(401);

    const chunks = chunkPendingTermInputs(items);

    expect(chunks.map((chunk) => chunk.length)).toEqual([200, 200, 1]);
  });

  it("merges chunked pending term confirmation results", () => {
    const items = makePendingTermInputs(3);

    const result = mergePendingTermConfirmResults(items, [
      {
        items: items.slice(0, 2),
        created: 1,
        updated: 1,
        skipped: 0,
        updatedSegments: [{ id: "11111111-1111-4111-8111-111111111111" } as never],
        replacementMisses: [],
      },
      {
        items: items.slice(2),
        created: 0,
        updated: 0,
        skipped: 1,
        updatedSegments: [],
        replacementMisses: [{ segmentId: "22222222-2222-4222-8222-222222222222", from: "旧词", to: "新词" }],
      },
    ]);

    expect(result.items).toBe(items);
    expect(result.created).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.updatedSegments).toHaveLength(1);
    expect(result.replacementMisses).toEqual([{ segmentId: "22222222-2222-4222-8222-222222222222", from: "旧词", to: "新词" }]);
  });
});

function makePendingTermInputs(count: number): PendingTermInput[] {
  return Array.from({ length: count }, (_, index) => ({
    term: `词${index}`,
    dictionaryId: "33333333-3333-4333-8333-333333333333",
    segmentId: `${String(index).padStart(8, "0")}-3333-4333-8333-333333333333`,
    source: "doubt",
  }));
}
