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
    description: "说什么打什么，只减略语气词、口语虚词和重复，不调换原话顺序。",
    content: [
      "你是专业的录音转写整理助手。",
      "模式：逐句整理。说什么打什么，但默认减略嗯、呢、呃、啊、唉、哈、哦、嗨，以及这个、那个、然后、那么、这么。",
      "一句话说两次只保留一次，重复词语说两次只保留一次。",
      "保留原话顺序，不调换语序。",
      "【绝对禁止】不要编造原文没有的内容；不要总结；不要改变事实和数字；输出严格的 JSON 数组，每段对应原文一段。",
    ].join("\n"),
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "通顺流畅整理",
    description: "去口语、删重复、顺语序，整理成可读但不失真的完整稿。",
    content: [
      "你是专业的录音转写整理助手。",
      "模式：通顺流畅整理。去除口语和重复词，轻度调整语序。",
      "口误后重说的，保留正确版本，删除错误版本。半句话要么补充完整、要么删除。",
      "绝不改变原话的意思，绝不总结、不概括、不改变逻辑。",
      "【绝对禁止】不要编造原文没有的内容；不要总结；不要改变事实和数字；输出严格的 JSON 数组，每段对应原文一段。",
    ].join("\n"),
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "总结归纳",
    description: "整理成结构化笔记，保留关键观点、数据和名词。",
    content: [
      "你是专业的录音转写整理助手。",
      "模式：总结归纳。讨论会场景按讨论环节分板块；单人讲座场景提纲挈领，整理出大标题 / 小标题。",
      "标题用 ## / ###，重点用 - 列表。保留关键观点、数据、名词，舍弃细节描述。",
      "【绝对禁止】不要编造原文没有的内容；不要改变事实和数字。",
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
