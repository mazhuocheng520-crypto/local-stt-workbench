import { describe, expect, it, vi } from "vitest";
import {
  filterFrequentTermsWithAi,
  type FrequentTermCandidate,
  type FrequentTermClassificationCache,
} from "./frequent-terms-classify.js";

const activeLlm = {
  kind: "custom",
  creds: { apiKey: "test", endpoint: "http://127.0.0.1", model: "test-model" },
  profileId: null,
  profileLabel: "test",
} as const;

describe("frequent-terms-classify", () => {
  it("keeps proper nouns and uncertain terms while filtering common and domain words", async () => {
    const generate = vi.fn(async () => ({
      content: JSON.stringify({
        items: [
          { term: "其实", category: "common_word", reason: "副词" },
          { term: "运营", category: "domain_term", reason: "常见业务通用词" },
          { term: "杨彦涛", category: "proper_noun", reason: "人名" },
          { term: "状元398", category: "uncertain", reason: "可能是品种或型号" },
        ],
      }),
    }));

    const result = await filterFrequentTermsWithAi(
      {
        jobId: "job-1",
        candidates: [
          candidate("其实"),
          candidate("运营"),
          candidate("杨彦涛"),
          candidate("状元398"),
        ],
        sourceText: "其实 运营 杨彦涛 状元398",
      },
      { activeLlm, generate, cache: createMemoryCache() }
    );

    expect(result.classifiedBy).toBe("ai");
    expect(result.filteredCount).toBe(2);
    expect(result.items.map((item) => item.term)).toEqual(["杨彦涛", "状元398"]);
    expect(result.items.map((item) => item.category)).toEqual(["proper_noun", "uncertain"]);
  });

  it("falls back to local candidates when LLM JSON is invalid", async () => {
    const generate = vi.fn(async () => ({ content: "not-json" }));

    const result = await filterFrequentTermsWithAi(
      {
        jobId: "job-1",
        candidates: [candidate("其实"), candidate("BB肥")],
        sourceText: "其实 BB肥",
      },
      { activeLlm, generate, cache: createMemoryCache() }
    );

    expect(result.classifiedBy).toBe("fallback");
    expect(result.items.map((item) => item.term)).toEqual(["其实", "BB肥"]);
  });

  it("uses cached classifications without calling the LLM again", async () => {
    const cache = createMemoryCache();
    const generate = vi.fn(async () => ({
      content: JSON.stringify({
        items: [
          { term: "运营", category: "domain_term", reason: "常见业务通用词" },
          { term: "京科271", category: "proper_noun", reason: "作物品种" },
        ],
      }),
    }));
    const input = {
      jobId: "job-1",
      candidates: [candidate("运营"), candidate("京科271")],
      sourceText: "运营 京科271",
    };

    await filterFrequentTermsWithAi(input, { activeLlm, generate, cache });
    const second = await filterFrequentTermsWithAi(input, { activeLlm, generate, cache });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(second.classifiedBy).toBe("ai");
    expect(second.items.map((item) => item.term)).toEqual(["京科271"]);
  });
});

function candidate(term: string): FrequentTermCandidate {
  return {
    term,
    count: 9,
    firstSegmentId: "segment-1",
    firstSegmentIdx: 0,
    occurrences: [
      {
        segmentId: "segment-1",
        segmentIdx: 0,
        startMs: 0,
        termStart: 0,
        termEnd: term.length,
        context: `...${term}...`,
      },
    ],
  };
}

function createMemoryCache(): FrequentTermClassificationCache {
  const store = new Map<string, Map<string, { term: string; category: "proper_noun" | "domain_term" | "common_word" | "uncertain"; reason?: string }>>();
  return {
    read(jobId, sourceHash, model) {
      return Array.from(store.get(`${jobId}:${sourceHash}:${model}`)?.values() ?? []);
    },
    write(input) {
      const key = `${input.jobId}:${input.sourceHash}:${input.model}`;
      const rows = store.get(key) ?? new Map();
      for (const item of input.items) {
        rows.set(item.term, item);
      }
      store.set(key, rows);
    },
  };
}
