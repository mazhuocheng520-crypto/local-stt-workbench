import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { personalMemories } from "../db/schema.js";
import { nowIso } from "../utils/time.js";
import { readEffectiveSettings, type SettingsMap } from "./settings.js";

const defaultMemoryId = "singleton";
const legacyMemoryId = "default";
const newSections = [
  { key: "identity", heading: "我是谁 / 我在做什么" },
  { key: "terminology", heading: "我常用的术语和品牌" },
  { key: "styleGuide", heading: "AI 整理时要注意的事" },
] as const;

type MemorySections = {
  identity: string;
  terminology: string;
  styleGuide: string;
};

export function getPersonalMemory() {
  const row =
    db.select().from(personalMemories).where(eq(personalMemories.id, defaultMemoryId)).get() ??
    db.select().from(personalMemories).where(eq(personalMemories.id, legacyMemoryId)).get();
  if (!row) {
    return {
      id: defaultMemoryId,
      content: "",
      identity: "",
      terminology: "",
      styleGuide: "",
      legacyBackup: null,
      createdAt: null,
      updatedAt: null,
    };
  }

  return ensureThreeSectionMemory(row);
}

export function savePersonalMemory(content: string, explicitSections?: Partial<MemorySections>) {
  const timestamp = nowIso();
  const existing = db.select({ id: personalMemories.id }).from(personalMemories).where(eq(personalMemories.id, defaultMemoryId)).get();
  const hasExplicitSections =
    explicitSections &&
    (explicitSections.identity !== undefined ||
      explicitSections.terminology !== undefined ||
      explicitSections.styleGuide !== undefined);
  const sections = hasExplicitSections ? normalizeSections(explicitSections) : parseMemoryContent(content);
  const normalizedContent = buildMemoryContent(sections);

  if (existing) {
    db.update(personalMemories)
      .set({
        content: normalizedContent,
        identity: sections.identity,
        terminology: sections.terminology,
        styleGuide: sections.styleGuide,
        updatedAt: timestamp,
      })
      .where(eq(personalMemories.id, defaultMemoryId))
      .run();
  } else {
    db.insert(personalMemories)
      .values({
        id: defaultMemoryId,
        content: normalizedContent,
        identity: sections.identity,
        terminology: sections.terminology,
        styleGuide: sections.styleGuide,
        legacyBackup: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
  }

  return getPersonalMemory();
}

export function readPersonalMemoryText() {
  if (!isPersonalMemoryAiEnabled()) {
    return "";
  }
  return getPersonalMemory().content.trim();
}

export function isPersonalMemoryAiEnabled(settings: SettingsMap = readEffectiveSettings()) {
  return settings["personalMemory.enabled"] !== "false";
}

function ensureThreeSectionMemory(row: typeof personalMemories.$inferSelect) {
  if (row.identity || row.terminology || row.styleGuide) {
    return {
      ...row,
      content: buildMemoryContent({
        identity: row.identity,
        terminology: row.terminology,
        styleGuide: row.styleGuide,
      }),
    };
  }

  if (!row.content.trim()) {
    return row;
  }

  const sections = parseMemoryContent(row.content);
  const normalizedContent = buildMemoryContent(sections);
  const timestamp = nowIso();
  db.update(personalMemories)
    .set({
      content: normalizedContent,
      identity: sections.identity,
      terminology: sections.terminology,
      styleGuide: sections.styleGuide,
      legacyBackup: row.legacyBackup ?? row.content,
      updatedAt: timestamp,
    })
    .where(eq(personalMemories.id, row.id))
    .run();

  return {
    ...row,
    content: normalizedContent,
    identity: sections.identity,
    terminology: sections.terminology,
    styleGuide: sections.styleGuide,
    legacyBackup: row.legacyBackup ?? row.content,
    updatedAt: timestamp,
  };
}

export function parseMemoryContent(content: string): MemorySections {
  const trimmed = content.trim();
  if (!trimmed) {
    return { identity: "", terminology: "", styleGuide: "" };
  }

  const newIdentity = readSection(trimmed, "我是谁 / 我在做什么");
  const newTerminology = readSection(trimmed, "我常用的术语和品牌");
  const newStyleGuide = readSection(trimmed, "AI 整理时要注意的事");
  if (newIdentity || newTerminology || newStyleGuide) {
    return {
      identity: newIdentity,
      terminology: newTerminology,
      styleGuide: newStyleGuide,
    };
  }

  const who = readSection(trimmed, "我是谁");
  const business = readSection(trimmed, "业务领域");
  const products = readSection(trimmed, "常用产品、品种、品牌");
  const customers = readSection(trimmed, "常见客户和地区");
  const style = readSection(trimmed, "表达习惯");
  const protectedWords = readSection(trimmed, "不要乱改的词");
  const free = readSection(trimmed, "自由补充");

  if (who || business || products || customers || style || protectedWords || free) {
    return {
      identity: joinParts([who, business]),
      terminology: joinParts([products, customers]),
      styleGuide: joinParts([style, protectedWords, free]),
    };
  }

  return {
    identity: trimmed,
    terminology: "",
    styleGuide: "",
  };
}

function normalizeSections(input: Partial<MemorySections>): MemorySections {
  return {
    identity: input.identity?.trim() ?? "",
    terminology: input.terminology?.trim() ?? "",
    styleGuide: input.styleGuide?.trim() ?? "",
  };
}

export function buildMemoryContent(sections: MemorySections) {
  return newSections
    .map((section) => `## ${section.heading}\n${sections[section.key].trim()}`)
    .join("\n\n")
    .trim();
}

function readSection(content: string, heading: string) {
  const match = content.match(new RegExp(`##\\s*${escapeRegExp(heading)}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`));
  return match?.[1]?.trim() ?? "";
}

function joinParts(parts: string[]) {
  return parts.filter((part) => part.trim()).join("\n\n").trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
