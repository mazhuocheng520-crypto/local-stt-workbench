import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { promptTemplates } from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";

export const builtInPromptTemplates = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "逐句整理",
    description: "保留原话和口语原味，只轻微修正错字、重复和明显断句。",
    content: [
      "你是专业的录音转写整理助手。",
      "请逐句整理这份转写稿：保留原话语序和表达习惯，只修正明显错字、重复词、口误和断句。",
      "不要总结，不要补充事实，不要改变原意。",
      "输出一篇连续完整稿，每条句子或短段必须带来源 segmentId。",
    ].join("\n"),
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "通顺流畅整理",
    description: "去除口语和重复，顺语序，整理成可直接阅读的完整稿。",
    content: [
      "你是专业的录音转写整理助手。",
      "请把转写稿整理成通顺流畅的连续完整稿：去除口语化措辞、重复内容和明显口误。",
      "可以适度调整语序，但不能改变原意，不能总结概括，不能添加原文没有的信息。",
      "每条句子或短段必须带来源 segmentId，方便回跳原文。",
    ].join("\n"),
  },
] as const;

export function ensureBuiltInPromptTemplates() {
  const timestamp = nowIso();
  for (const template of builtInPromptTemplates) {
    const existing = db.select().from(promptTemplates).where(eq(promptTemplates.id, template.id)).get();
    if (existing) {
      if (!existing.isBuiltIn) {
        db.update(promptTemplates)
          .set({ isBuiltIn: true, updatedAt: timestamp })
          .where(eq(promptTemplates.id, template.id))
          .run();
      }
      continue;
    }
    db.insert(promptTemplates)
      .values({
        ...template,
        isBuiltIn: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
  }
}

export function listPromptTemplates() {
  ensureBuiltInPromptTemplates();
  return db.select().from(promptTemplates).orderBy(desc(promptTemplates.isBuiltIn), desc(promptTemplates.updatedAt)).all();
}

export function getPromptTemplate(id: string) {
  ensureBuiltInPromptTemplates();
  const template = db.select().from(promptTemplates).where(eq(promptTemplates.id, id)).get();
  if (!template) {
    throw notFound("Prompt 模板不存在");
  }
  return template;
}

export function createPromptTemplate(input: { name: string; description?: string | null; content: string }) {
  const timestamp = nowIso();
  const template = {
    id: randomUUID(),
    name: input.name.trim(),
    description: input.description?.trim() || null,
    content: input.content.trim(),
    isBuiltIn: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  db.insert(promptTemplates).values(template).run();
  return template;
}

export function updatePromptTemplate(id: string, input: { name: string; description?: string | null; content: string }) {
  const existing = getPromptTemplate(id);
  db.update(promptTemplates)
    .set({
      name: input.name.trim(),
      description: input.description?.trim() || null,
      content: input.content.trim(),
      updatedAt: nowIso(),
    })
    .where(eq(promptTemplates.id, existing.id))
    .run();
  return getPromptTemplate(existing.id);
}

export function duplicatePromptTemplate(id: string) {
  const existing = getPromptTemplate(id);
  return createPromptTemplate({
    name: `${existing.name} 副本`,
    description: existing.description,
    content: existing.content,
  });
}

export function deletePromptTemplate(id: string) {
  const existing = getPromptTemplate(id);
  if (existing.isBuiltIn) {
    throw badRequest("内置模板不能删除");
  }
  db.delete(promptTemplates).where(eq(promptTemplates.id, existing.id)).run();
}
