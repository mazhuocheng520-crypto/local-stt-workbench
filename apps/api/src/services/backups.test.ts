import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createManualBackup, listBackups } from "./backups.js";

const dataRoot = `${(process.env.TEMP ?? process.env.TMP ?? ".").replace(/\\/g, "/")}/backup-service-${Date.now()}-${Math.random().toString(16).slice(2)}`;

describe("backup service", () => {
  beforeAll(async () => {
    await mkdir(dataRoot, { recursive: true });
    const db = new Database(join(dataRoot, "app.db"));
    db.exec("create table sample (id text primary key, value text not null); insert into sample values ('one', '重要数据');");
    db.close();
    await mkdir(join(dataRoot, "projects", "project-1"), { recursive: true });
    await writeFile(join(dataRoot, "projects", "project-1", "audio.mp3"), "audio", "utf8");
    await mkdir(join(dataRoot, "reference-materials", "ref-1"), { recursive: true });
    await writeFile(join(dataRoot, "reference-materials", "ref-1", "notes.txt"), "reference", "utf8");
    await writeFile(join(dataRoot, "credential-key.bin"), "local-key", "utf8");
  });

  afterAll(async () => {
    await rm(dataRoot, { recursive: true, force: true });
  });

  it("creates a manual backup with database, project files, references and credential key", async () => {
    const backup = await createManualBackup({
      dataDirectory: dataRoot,
      now: new Date("2026-06-16T08:09:10.000Z"),
    });

    expect(backup.type).toBe("manual");
    expect(backup.databaseIncluded).toBe(true);
    expect(backup.copied).toEqual(["app.db", "projects", "reference-materials", "credential-key.bin"]);
    await expect(readFile(join(backup.path, "projects", "project-1", "audio.mp3"), "utf8")).resolves.toBe("audio");
    await expect(readFile(join(backup.path, "reference-materials", "ref-1", "notes.txt"), "utf8")).resolves.toBe("reference");
    await expect(readFile(join(backup.path, "credential-key.bin"), "utf8")).resolves.toBe("local-key");

    const backupDb = new Database(join(backup.path, "app.db"), { readonly: true, fileMustExist: true });
    try {
      expect(backupDb.prepare("select value from sample where id = ?").pluck().get("one")).toBe("重要数据");
    } finally {
      backupDb.close();
    }

    const listed = await listBackups({ dataDirectory: dataRoot });
    expect(listed.backups[0]).toMatchObject({
      id: backup.id,
      type: "manual",
      manifestOk: true,
      databaseIncluded: true,
    });
  });
});
