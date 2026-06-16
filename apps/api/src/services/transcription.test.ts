import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("./error-reports.js", () => ({ createErrorReport: vi.fn() }));

const { createErrorReport } = await import("./error-reports.js");
const { __transcriptionTestInternals } = await import("./transcription.js");

describe("transcription frequent term substring filtering", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("only enables automatic summary after an explicit opt-in", () => {
    expect(__transcriptionTestInternals.isAutoSummaryEnabled({})).toBe(false);
    expect(__transcriptionTestInternals.isAutoSummaryEnabled({ "workflow.autoSummaryEnabled": "false" })).toBe(false);
    expect(__transcriptionTestInternals.isAutoSummaryEnabled({ "workflow.autoSummaryEnabled": "true" })).toBe(true);
  });

  it("only uses AI frequent-term filtering after an explicit opt-in", () => {
    expect(__transcriptionTestInternals.shouldUseFrequentTermsAiFilter()).toBe(false);
    expect(__transcriptionTestInternals.shouldUseFrequentTermsAiFilter({ aiFilter: false })).toBe(false);
    expect(__transcriptionTestInternals.shouldUseFrequentTermsAiFilter({ aiFilter: true })).toBe(true);
  });

  it("records automatic Obsidian sync failures for the UI", () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    __transcriptionTestInternals.reportAutoObsidianSyncFailure("job-1", new Error("Vault denied"), logger);

    expect(createErrorReport).toHaveBeenCalledWith({
      source: "api",
      message: "自动同步到本地笔记失败：Vault denied",
      context: { jobId: "job-1" },
      userAction: "auto_obsidian_sync",
    });
    expect(logger.warn).toHaveBeenCalledWith({ jobId: "job-1", message: "Vault denied" }, "自动同步到本地笔记失败");
  });

  it("removes short terms when every occurrence is covered by a longer term", () => {
    const candidates = candidatesFromText("日不落歌曲 日不落巡演 日不落", ["日不", "不落", "日不落"]);

    const result = __transcriptionTestInternals.filterContainedFrequentTermSubstrings(candidates);

    expect(result.map((item) => item.term)).toEqual(["日不落"]);
    expect(result[0]?.occurrences).toHaveLength(3);
  });

  it("keeps short terms when some occurrences are independent", () => {
    const candidates = candidatesFromText("日不落 今日不要", ["日不", "不落", "日不落"]);

    const result = __transcriptionTestInternals.filterContainedFrequentTermSubstrings(candidates);

    expect(result.map((item) => item.term)).toEqual(["日不", "日不落"]);
    expect(result.find((item) => item.term === "日不")?.occurrences).toHaveLength(2);
  });
});

function candidatesFromText(text: string, terms: string[]) {
  const targets = new Set(terms);
  const byTerm = new Map<
    string,
    {
      term: string;
      count: number;
      firstSegmentId: string;
      firstSegmentIdx: number;
      occurrences: Array<{
        segmentId: string;
        segmentIdx: number;
        startMs: number;
        termStart: number;
        termEnd: number;
        context: string;
      }>;
    }
  >();

  for (const token of __transcriptionTestInternals.extractNgramsWithPositions(text)) {
    if (!targets.has(token.term)) {
      continue;
    }
    const existing =
      byTerm.get(token.term) ??
      {
        term: token.term,
        count: 0,
        firstSegmentId: "segment-1",
        firstSegmentIdx: 0,
        occurrences: [],
      };
    existing.count += 1;
    existing.occurrences.push({
      segmentId: "segment-1",
      segmentIdx: 0,
      startMs: 0,
      termStart: token.start,
      termEnd: token.end,
      context: text,
    });
    byTerm.set(token.term, existing);
  }

  return terms.map((term) => byTerm.get(term)).filter((item): item is NonNullable<typeof item> => Boolean(item));
}
