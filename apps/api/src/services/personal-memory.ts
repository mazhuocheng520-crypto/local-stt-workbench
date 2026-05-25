import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { personalMemories } from "../db/schema.js";
import { nowIso } from "../utils/time.js";

const defaultMemoryId = "singleton";
const legacyMemoryId = "default";

export function getPersonalMemory() {
  const row =
    db.select().from(personalMemories).where(eq(personalMemories.id, defaultMemoryId)).get() ??
    db.select().from(personalMemories).where(eq(personalMemories.id, legacyMemoryId)).get();
  if (!row) {
    return {
      id: defaultMemoryId,
      content: "",
      createdAt: null,
      updatedAt: null,
    };
  }

  return row;
}

export function savePersonalMemory(content: string) {
  const timestamp = nowIso();
  const existing = db.select({ id: personalMemories.id }).from(personalMemories).where(eq(personalMemories.id, defaultMemoryId)).get();

  if (existing) {
    db.update(personalMemories)
      .set({
        content,
        updatedAt: timestamp,
      })
      .where(eq(personalMemories.id, defaultMemoryId))
      .run();
  } else {
    db.insert(personalMemories)
      .values({
        id: defaultMemoryId,
        content,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
  }

  return getPersonalMemory();
}

export function readPersonalMemoryText() {
  return getPersonalMemory().content.trim();
}
