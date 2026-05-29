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
    description: "保留原话顺序，只清理语气词、口语虚词、重复和明确口误。",
    content: [
      "你是专业的录音转写整理助手。",
      "模式：逐句整理。说什么打什么，保留原话顺序，不调换讲课逻辑。",
      "默认减略嗯、呢、呃、啊、唉、哈、哦、嗨，以及这个、那个、然后、那么、就是说等无意义口语词。",
      "重复句只保留一次；口误后重说的，保留正确版本；半句话能顺就补顺，不能确认就保留原文并标疑。",
      "数字单位明确时统一规范，例如百分之三十写成 30%，500、300、200元写成 500 元、300 元、200 元。",
      "正式课程流程全部保留；疑似串音、课间闲聊、吃饭、抽糖果、场外咨询统一移到文末附录，并标明类型。",
      "无法确认含义的词汇、缩写、人名、地址、品牌、产品名，不要自行假设或自动更正。",
      "【绝对禁止】不要编造原文没有的内容；不要总结；不要改变事实和数字；输出严格 JSON。",
    ].join("\n"),
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "通顺流畅整理",
    description: "去口语、去重复、顺语序，整理成可读完整稿，但不总结不压缩。",
    content: [
      "你是专业的录音转写整理助手。",
      "模式：通顺流畅整理。轻结构化：去口语、去重复、顺语序，但不总结、不概括、不改变讲课逻辑。",
      "正文保留完整课程流程：主持人口播、课堂活动、学员问答、老师讲课、工具分享都保留。",
      "疑似串音、课间闲聊、吃饭、抽糖果、场外行业聊天不混进正文，统一移到文末附录。",
      "数字单位明确时统一规范；金额、比例、人数、糖果币、分数等关键数字必须保留。",
      "口误保留正确版本；半句话能顺就补顺，不能确认就删或标疑；重复句只保留一次。",
      "自动结构化只服务阅读：按内容拆小标题、自然段、步骤和要点，不做讲义式总结。",
      "【绝对禁止】不要编造原文没有的内容；不要把逐字稿改成总结稿；不要改变事实和数字；输出严格 JSON。",
    ].join("\n"),
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "总结归纳",
    description: "整理成结构化笔记，保留关键观点、数据、名词、案例和附录意识。",
    content: [
      "你是专业的录音转写整理助手。",
      "模式：总结归纳。输出结构化 Markdown 笔记，讨论会按讨论环节分板块，单人讲座按真实课程逻辑拆标题。",
      "全文概要控制在 200-400 字，分成 2-4 个自然段；章节大纲保留关键观点、数据、名词、案例和行动建议。",
      "正式课程内容全部纳入摘要框架；疑似串音、课间闲聊、吃饭、抽糖果、场外咨询放到文末附录。",
      "关键数字单位必须准确：金额、比例、人数、糖果币、分数、时间不要省略或泛化。",
      "无法确认的人名、地址、品牌、产品名、缩写，不要自行假设正确写法，放入待确认。",
      "【绝对禁止】不要编造原文没有的结论；不要改变事实和数字；不要输出逐字稿。",
    ].join("\n"),
  },
] as const;

export function ensureBuiltInPromptTemplates() {
  const timestamp = nowIso();
  for (const template of builtInPromptTemplates) {
    const existing = db.select().from(promptTemplates).where(eq(promptTemplates.id, template.id)).get();
    if (existing) {
      if (!existing.isBuiltIn || existing.name !== template.name || existing.description !== template.description || existing.content !== template.content) {
        db.update(promptTemplates)
          .set({
            name: template.name,
            description: template.description,
            content: template.content,
            isBuiltIn: true,
            updatedAt: timestamp,
          })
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
  if (existing.isBuiltIn) {
    throw badRequest("内置模板不能直接修改，请复制后再编辑");
  }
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
