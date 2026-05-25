import type { CreateDictEntryRequest, ErrorCorrection } from "@local-stt/shared";

export const personalMemorySections = [
  { key: "who", title: "我是谁 / 公司是谁", heading: "我是谁" },
  { key: "business", title: "我的业务领域", heading: "业务领域" },
  { key: "products", title: "常用产品 / 品种 / 品牌", heading: "常用产品、品种、品牌" },
  { key: "customers", title: "常见客户 / 地区", heading: "常见客户和地区" },
  { key: "style", title: "AI 整理时要注意的表达习惯", heading: "表达习惯" },
  { key: "protected", title: "不要乱改的词", heading: "不要乱改的词" },
  { key: "free", title: "自由补充", heading: "自由补充" },
] as const;

export type PersonalMemorySectionKey = (typeof personalMemorySections)[number]["key"];
export type PersonalMemoryForm = Record<PersonalMemorySectionKey, string>;

export const professionalWordLimit = 5000;
export const professionalWordMaxLength = 10;

const professionalWordPunctuationPattern = /[\p{P}\p{S}]/u;

export function buildErrorCorrectionWord(correction: ErrorCorrection) {
  const preferred = sanitizeProfessionalWord(correction.editedText);
  if (preferred) {
    return preferred;
  }
  return sanitizeProfessionalWord(correction.originalText);
}

export function sanitizeDownloadName(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "项目词典";
}

export function escapeCsvCell(value: string) {
  if (!/[",\r\n]/.test(value)) {
    return value;
  }
  return `"${value.replace(/"/g, '""')}"`;
}

export function buildProfessionalWordEntriesFromText(text: string): CreateDictEntryRequest[] {
  const words = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (words.length === 0) {
    throw new Error("请先输入专业词，每行一个。");
  }
  if (words.length > professionalWordLimit) {
    throw new Error(`一次最多保存 ${professionalWordLimit} 个专业词。`);
  }

  return words.map((word) => {
    validateProfessionalWordForUi(word);
    return toProfessionalWordEntry(word);
  });
}

export function emptyPersonalMemoryForm(): PersonalMemoryForm {
  return Object.fromEntries(personalMemorySections.map((section) => [section.key, ""])) as PersonalMemoryForm;
}

export function buildPersonalMemoryMarkdown(form: PersonalMemoryForm) {
  return personalMemorySections
    .map((section) => `## ${section.heading}\n${form[section.key].trim()}`)
    .join("\n\n")
    .trim();
}

export function parsePersonalMemoryMarkdown(content: string): PersonalMemoryForm {
  const form = emptyPersonalMemoryForm();
  const trimmed = content.trim();
  if (!trimmed) {
    return form;
  }

  let matched = false;
  for (const section of personalMemorySections) {
    const match = trimmed.match(new RegExp(`##\\s*${escapeRegExp(section.heading)}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`));
    if (match) {
      form[section.key] = match[1]?.trim() ?? "";
      matched = true;
    }
  }

  if (!matched) {
    form.free = trimmed;
  }
  return form;
}

export function getPersonalMemoryPlaceholder(key: PersonalMemorySectionKey) {
  switch (key) {
    case "who":
      return "例如：我叫马卓成，公司叫久龙农资，主要做农资生意。";
    case "business":
      return "例如：玉米品种、农药、肥料、种植户服务、直播讲课。";
    case "products":
      return "例如：状元398、京科271、2甲4氯、BB肥。";
    case "customers":
      return "例如：黑龙江巴彦县周边种植大户、农资零售店、合作社。";
    case "style":
      return "例如：整理时保留农民能听懂的话，不要写得太官方。";
    case "protected":
      return "例如：久龙农资、状元398、京科271这些词不要乱改。";
    case "free":
      return "其他你希望 AI 长期记住的背景。";
  }
}

export function validateProfessionalWordForUi(word: string) {
  const length = Array.from(word).length;
  if (length < 1 || length > professionalWordMaxLength) {
    throw new Error(`专业词“${word}”长度必须是 1-10 个字。`);
  }
  if (professionalWordPunctuationPattern.test(word)) {
    throw new Error(`专业词“${word}”不能包含标点或符号，只允许文字、数字、英文字母和空格。`);
  }
}

function sanitizeProfessionalWord(value: string) {
  return Array.from(value.replace(/\s+/g, " ").trim())
    .filter((char) => !professionalWordPunctuationPattern.test(char))
    .join("")
    .slice(0, professionalWordMaxLength);
}

function toProfessionalWordEntry(word: string, enabled = true): CreateDictEntryRequest {
  return {
    pattern: word,
    replacement: word,
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled,
    note: null,
  };
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
