import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

// drizzle 的 like() 不带 ESCAPE 子句，SQLite 默认没有转义字符，
// 所以包含 % / _ 的关键词必须走这里才能按字面匹配
export function likeContains(column: SQLWrapper, keyword: string): SQL {
  return sql`${column} LIKE ${`%${escapeLikePattern(keyword)}%`} ESCAPE '\\'`;
}
