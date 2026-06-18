import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";
import { dataDir } from "../config/paths.js";

type BackupType = "manual" | "auto" | "legacy";

type BackupManifest = {
  version?: number;
  type?: BackupType;
  createdAt?: string;
  dataDir?: string;
  copied?: string[];
};

export type BackupRecord = {
  id: string;
  type: BackupType;
  name: string;
  path: string;
  createdAt: string | null;
  copied: string[];
  manifestOk: boolean;
  databaseIncluded: boolean;
};

export type BackupsResponse = {
  backupRoot: string;
  dataDir: string;
  backups: BackupRecord[];
};

export type CreateManualBackupOptions = {
  dataDirectory?: string;
  now?: Date;
};

const optionalBackupTargets = ["projects", "reference-materials", "credential-key.bin"] as const;

export async function listBackups(options: { dataDirectory?: string } = {}): Promise<BackupsResponse> {
  const root = options.dataDirectory ?? dataDir;
  const backupRoot = join(root, "backups");
  const backups = [
    ...(await scanTypedBackups(root, "manual")),
    ...(await scanTypedBackups(root, "auto")),
    ...(await scanLegacyBackups(root)),
  ].sort(compareBackupsDesc);

  return { backupRoot, dataDir: root, backups };
}

export async function createManualBackup(options: CreateManualBackupOptions = {}): Promise<BackupRecord> {
  const root = options.dataDirectory ?? dataDir;
  const now = options.now ?? new Date();
  const backupRoot = join(root, "backups", "manual");
  await mkdir(backupRoot, { recursive: true });
  const backupDir = await createUniqueBackupDir(backupRoot, formatBackupTimestamp(now));

  const copied: string[] = [];
  if (await backupSqliteDatabase(root, backupDir)) {
    copied.push("app.db");
  }
  for (const target of optionalBackupTargets) {
    if (await copyTargetIfExists(root, backupDir, target)) {
      copied.push(target);
    }
  }

  const manifest: BackupManifest = {
    version: 2,
    type: "manual",
    createdAt: now.toISOString(),
    dataDir: root,
    copied,
  };
  await writeFile(join(backupDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  return buildBackupRecord(backupDir, "manual", manifest, true);
}

async function backupSqliteDatabase(root: string, backupDir: string) {
  const source = join(root, "app.db");
  if (!(await existsFile(source))) {
    return false;
  }

  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(join(backupDir, "app.db"));
    return true;
  } finally {
    db.close();
  }
}

async function copyTargetIfExists(root: string, backupDir: string, target: string) {
  const source = join(root, target);
  if (!(await exists(source))) {
    return false;
  }
  await cp(source, join(backupDir, target), { recursive: true });
  return true;
}

async function createUniqueBackupDir(parent: string, baseName: string) {
  for (let index = 0; index < 100; index += 1) {
    const name = index === 0 ? baseName : `${baseName}-${index + 1}`;
    const dir = join(parent, name);
    try {
      await mkdir(dir, { recursive: false });
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
  }
  throw new Error("无法创建唯一备份目录，请稍后重试");
}

async function scanTypedBackups(root: string, type: Exclude<BackupType, "legacy">) {
  const parent = join(root, "backups", type);
  const entries = await readDirectories(parent);
  return Promise.all(entries.map((entry) => readBackupRecord(join(parent, entry.name), type)));
}

async function scanLegacyBackups(root: string) {
  const parent = join(root, "backups");
  const entries = (await readDirectories(parent)).filter((entry) => entry.name !== "manual" && entry.name !== "auto");
  return Promise.all(entries.map((entry) => readBackupRecord(join(parent, entry.name), "legacy")));
}

async function readBackupRecord(path: string, fallbackType: BackupType) {
  const { manifest, ok } = await readManifest(path);
  return buildBackupRecord(path, manifest?.type ?? fallbackType, manifest, ok);
}

function buildBackupRecord(path: string, type: BackupType, manifest: BackupManifest | null, manifestOk: boolean): BackupRecord {
  const name = path.split(/[\\/]/).pop() ?? path;
  const copied = Array.isArray(manifest?.copied) ? manifest.copied.filter((item): item is string => typeof item === "string") : [];
  return {
    id: `${type}:${name}`,
    type,
    name,
    path,
    createdAt: manifest?.createdAt ?? parseCreatedAtFromName(name),
    copied,
    manifestOk,
    databaseIncluded: copied.includes("app.db"),
  };
}

async function readManifest(path: string) {
  try {
    const raw = await readFile(join(path, "manifest.json"), "utf8");
    const parsed = JSON.parse(raw) as BackupManifest;
    return { manifest: parsed, ok: true };
  } catch {
    return { manifest: null, ok: false };
  }
}

async function readDirectories(path: string) {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  } catch {
    return [];
  }
}

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function existsFile(path: string) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function compareBackupsDesc(left: BackupRecord, right: BackupRecord) {
  return (right.createdAt ?? right.name).localeCompare(left.createdAt ?? left.name);
}

function parseCreatedAtFromName(name: string) {
  const legacyIso = name.match(/^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})/);
  if (legacyIso?.[1]) {
    return `${legacyIso[1].replace(/T(\d{2})-(\d{2})-(\d{2})/, "T$1:$2:$3")}.000Z`;
  }
  const compact = name.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}.000Z`;
  }
  return null;
}

function formatBackupTimestamp(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}
