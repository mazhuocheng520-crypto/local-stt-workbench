export const frequentTermStopwords = new Set([
  "我们",
  "你们",
  "他们",
  "这个",
  "那个",
  "然后",
  "就是",
  "如果",
  "因为",
  "所以",
  "可以",
  "一个",
  "一样",
  "这样",
  "这种",
  "没有",
  "不是",
  "还有",
  "进行",
  "时候",
  "大家",
  "今天",
]);

export function shouldKeepFrequentTerm(term: string, options: { filterMostlyNonChinese?: boolean } = {}) {
  if (frequentTermStopwords.has(term)) {
    return false;
  }
  if (/^\d+$/.test(term)) {
    return false;
  }
  if (/^[A-Za-z]+$/.test(term) && term.length < 3) {
    return false;
  }
  if (options.filterMostlyNonChinese && isMostlyNonChinese(term)) {
    return false;
  }
  return true;
}

export function extractNgramTermStats(
  text: string,
  options: {
    sizes?: number[];
    minCount?: number;
    maxItems?: number;
    filterMostlyNonChinese?: boolean;
  } = {}
) {
  const sizes = options.sizes ?? [2, 3, 4];
  const minCount = options.minCount ?? 8;
  const maxItems = options.maxItems ?? 200;
  const counts = new Map<string, number>();
  const chunks = text.match(/[\p{Script=Han}A-Za-z0-9]+/gu) ?? [];

  for (const chunk of chunks) {
    const chars = Array.from(chunk);
    for (const size of sizes) {
      if (chars.length < size) {
        continue;
      }
      for (let index = 0; index <= chars.length - size; index += 1) {
        const term = chars.slice(index, index + size).join("");
        if (!shouldKeepFrequentTerm(term, { filterMostlyNonChinese: options.filterMostlyNonChinese })) {
          continue;
        }
        counts.set(term, (counts.get(term) ?? 0) + 1);
      }
    }
  }

  return Array.from(counts.entries())
    .filter(([, count]) => count >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
    .slice(0, maxItems)
    .map(([term, frequency]) => ({ term, frequency }));
}

export type HotwordReviewStatus = "confirmed" | "suggested" | "rejected";
export type HotwordCandidateMethod = "llm" | "ngram" | "manual" | "dictionary";

export type HotwordCandidate = {
  term: string;
  frequency: number;
  confidence: number;
  reviewStatus: HotwordReviewStatus;
  evidence: {
    methods: HotwordCandidateMethod[];
    frequency?: number;
  };
};

export function buildHotwordCandidates(input: {
  llmKeywords?: string[];
  ngramTerms?: Array<{ term: string; frequency?: number; count?: number }>;
  confirmedTerms?: string[];
  maxItems?: number;
}) {
  const maxItems = input.maxItems ?? 200;
  const byTerm = new Map<
    string,
    {
      term: string;
      frequency: number;
      methods: Set<HotwordCandidateMethod>;
    }
  >();

  for (const term of input.llmKeywords ?? []) {
    addCandidateSeed(byTerm, term, "llm", 1);
  }
  for (const item of input.ngramTerms ?? []) {
    addCandidateSeed(byTerm, item.term, "ngram", item.frequency ?? item.count ?? 1);
  }
  for (const term of input.confirmedTerms ?? []) {
    addCandidateSeed(byTerm, term, "manual", 1);
  }

  return Array.from(byTerm.values())
    .map((item): HotwordCandidate => {
      const methods = Array.from(item.methods);
      const hasConfirmedSource = methods.includes("manual") || methods.includes("dictionary");
      const hasCrossEvidence = methods.includes("llm") && methods.includes("ngram");
      const reviewStatus: HotwordReviewStatus = hasConfirmedSource || hasCrossEvidence ? "confirmed" : "suggested";
      const confidence = scoreHotwordCandidate(methods, item.frequency);
      return {
        term: item.term,
        frequency: item.frequency,
        confidence,
        reviewStatus,
        evidence: {
          methods,
          frequency: item.frequency,
        },
      };
    })
    .sort(
      (left, right) =>
        reviewStatusRank(right.reviewStatus) - reviewStatusRank(left.reviewStatus) ||
        right.confidence - left.confidence ||
        right.frequency - left.frequency ||
        left.term.localeCompare(right.term, "zh-CN")
    )
    .slice(0, maxItems);
}

function addCandidateSeed(
  byTerm: Map<string, { term: string; frequency: number; methods: Set<HotwordCandidateMethod> }>,
  rawTerm: string,
  method: HotwordCandidateMethod,
  frequency: number
) {
  const term = rawTerm.replace(/\s+/g, " ").trim();
  if (!term) {
    return;
  }
  const existing = byTerm.get(term);
  if (existing) {
    existing.frequency += Math.max(1, frequency);
    existing.methods.add(method);
    return;
  }
  byTerm.set(term, {
    term,
    frequency: Math.max(1, frequency),
    methods: new Set([method]),
  });
}

export function scoreHotwordCandidate(methods: HotwordCandidateMethod[], frequency: number) {
  if (methods.includes("manual") || methods.includes("dictionary")) {
    return 1;
  }
  if (methods.includes("llm") && methods.includes("ngram")) {
    return 0.9;
  }
  if (methods.includes("llm")) {
    return 0.72;
  }
  const frequencyBonus = Math.min(0.2, Math.max(0, frequency - 2) * 0.02);
  return Number((0.55 + frequencyBonus).toFixed(2));
}

function reviewStatusRank(status: HotwordReviewStatus) {
  if (status === "confirmed") {
    return 2;
  }
  if (status === "suggested") {
    return 1;
  }
  return 0;
}

function isMostlyNonChinese(term: string) {
  const chars = Array.from(term.replace(/\s+/g, ""));
  if (chars.length === 0) {
    return true;
  }
  const nonChinese = chars.filter((char) => !/\p{Script=Han}/u.test(char)).length;
  return nonChinese / chars.length >= 0.5;
}
