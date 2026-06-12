import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAutoBackupSync } from "./auto-backup.js";

const dataRoot = `${(process.env.TEMP ?? process.env.TMP ?? ".").replace(/\\/g, "/")}/auto-backup-service-${Date.now()}-${Math.random().toString(16).slice(2)}`;

describe("auto backup service", () => {
  beforeAll(async () => {
    await mkdir(dataRoot, { recursive: true });
  });

  beforeEach(async () => {
    await rm(dataRoot, { recursive: true, force: true });
    await mkdir(dataRoot, { recursive: true });
  });

  afterAll(async () => {
    await rm(dataRoot, { recursive: true, force: true });
  });

  it("creates a database-only snapshot with a backup manifest", async () => {
    await writeFile(join(dataRoot, "app.db"), "db");
    await writeFile(join(dataRoot, "app.db-wal"), "wal");
    await writeFile(join(dataRoot, "app.db-shm"), "shm");
    await mkdir(join(dataRoot, "projects"), { recursive: true });
    await writeFile(join(dataRoot, "projects", "media.bin"), "media");

    const result = createAutoBackupSync({
      dataDirectory: dataRoot,
      now: new Date(2026, 5, 12, 3, 4, 5),
    });

    expect(result.created).toBe(true);
    expect(result.copied).toEqual(["app.db", "app.db-wal", "app.db-shm"]);
    const files = await readdir(join(dataRoot, "backups", "auto", "2026-06-12-030405"));
    expect(files.sort()).toEqual(["app.db", "app.db-shm", "app.db-wal", "manifest.json"]);
    const manifest = JSON.parse(await readFile(join(dataRoot, "backups", "auto", "2026-06-12-030405", "manifest.json"), "utf8")) as {
      copied: string[];
      dataDir: string;
    };
    expect(manifest.dataDir).toBe(dataRoot);
    expect(manifest.copied).toEqual(["app.db", "app.db-wal", "app.db-shm"]);
  });

  it("skips a second snapshot on the same day", async () => {
    await writeFile(join(dataRoot, "app.db"), "db");

    createAutoBackupSync({
      dataDirectory: dataRoot,
      now: new Date(2026, 5, 12, 8, 0, 0),
      skipIfTodayExists: true,
    });
    const second = createAutoBackupSync({
      dataDirectory: dataRoot,
      now: new Date(2026, 5, 12, 20, 0, 0),
      skipIfTodayExists: true,
    });

    expect(second.created).toBe(false);
    expect(await readdir(join(dataRoot, "backups", "auto"))).toEqual(["2026-06-12-080000"]);
  });

  it("keeps only the latest 14 auto snapshots and leaves manual backups alone", async () => {
    await writeFile(join(dataRoot, "app.db"), "db");
    const autoDir = join(dataRoot, "backups", "auto");
    await mkdir(autoDir, { recursive: true });
    await mkdir(join(dataRoot, "backups", "manual-backup"), { recursive: true });
    for (let day = 1; day <= 15; day += 1) {
      await mkdir(join(autoDir, `2026-05-${String(day).padStart(2, "0")}-000000`));
    }

    createAutoBackupSync({
      dataDirectory: dataRoot,
      now: new Date(2026, 5, 12, 9, 30, 0),
    });

    const autoBackups = (await readdir(autoDir)).sort();
    expect(autoBackups).toHaveLength(14);
    expect(autoBackups).not.toContain("2026-05-01-000000");
    expect(autoBackups).not.toContain("2026-05-02-000000");
    expect(autoBackups).toContain("2026-06-12-093000");
    expect(await readdir(join(dataRoot, "backups"))).toContain("manual-backup");
  });
});
