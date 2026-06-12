import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { escapeLikePattern } from "./sql.js";

describe("escapeLikePattern", () => {
  it("转义 % _ 和反斜杠", () => {
    expect(escapeLikePattern("100%")).toBe("100\\%");
    expect(escapeLikePattern("a_b")).toBe("a\\_b");
    expect(escapeLikePattern("c:\\dir")).toBe("c:\\\\dir");
  });

  it("普通关键词原样返回", () => {
    expect(escapeLikePattern("豆包 转写")).toBe("豆包 转写");
  });
});

describe("LIKE + ESCAPE 在 SQLite 里的真实语义", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE samples (value TEXT)");
  const insert = db.prepare("INSERT INTO samples (value) VALUES (?)");
  for (const value of ["增长 100%", "增长 100x", "a_b", "axb", "纯文本"]) {
    insert.run(value);
  }
  const query = db.prepare("SELECT value FROM samples WHERE value LIKE ? ESCAPE '\\'");

  afterAll(() => {
    db.close();
  });

  it("搜 % 只命中字面百分号", () => {
    const rows = query.all(`%${escapeLikePattern("100%")}%`) as Array<{ value: string }>;
    expect(rows.map((row) => row.value)).toEqual(["增长 100%"]);
  });

  it("搜 _ 只命中字面下划线", () => {
    const rows = query.all(`%${escapeLikePattern("a_b")}%`) as Array<{ value: string }>;
    expect(rows.map((row) => row.value)).toEqual(["a_b"]);
  });

  it("普通关键词包含匹配不受影响", () => {
    const rows = query.all(`%${escapeLikePattern("文本")}%`) as Array<{ value: string }>;
    expect(rows.map((row) => row.value)).toEqual(["纯文本"]);
  });
});
