import type { CreateDictEntryRequest, ErrorCorrection } from "@local-stt/shared";

export const personalMemorySections = [
  { key: "identity", title: "我是谁 / 我在做什么", heading: "我是谁 / 我在做什么" },
  { key: "terminology", title: "我常用的术语和品牌", heading: "我常用的术语和品牌" },
  { key: "styleGuide", title: "AI 整理时要注意的事", heading: "AI 整理时要注意的事" },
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
    form.identity = trimmed;
  }
  return form;
}

export function getPersonalMemoryPlaceholder(key: PersonalMemorySectionKey) {
  switch (key) {
    case "identity":
      return "例如：我是一家 80 人 SaaS 公司的 CEO，主要做企业级 CRM 产品，客户是 50-500 人的中小企业。";
    case "terminology":
      return "例如：常提：飞书、企业微信、Notion、HubSpot。常用术语：MRR、LTV、客单价、转化漏斗、北极星指标、OKR。";
    case "styleGuide":
      return '例如：保留决策语气和强调点，关键数字和结论用粗体。专业术语保持英文，不要翻译。不要把"我觉得"替换成"建议"。';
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
