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

function isMostlyNonChinese(term: string) {
  const chars = Array.from(term.replace(/\s+/g, ""));
  if (chars.length === 0) {
    return true;
  }
  const nonChinese = chars.filter((char) => !/\p{Script=Han}/u.test(char)).length;
  return nonChinese / chars.length >= 0.5;
}
