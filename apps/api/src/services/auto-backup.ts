import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { dataDir } from "../config/paths.js";

const databaseBackupFiles = ["app.db", "app.db-wal", "app.db-shm"] as const;
const maxAutoBackups = 14;

type LoggerLike = {
  info?: (obj: unknown, message?: string) => void;
  warn?: (obj: unknown, message?: string) => void;
};

export type AutoBackupManifest = {
  createdAt: string;
  dataDir: string;
  copied: string[];
};

export type AutoBackupResult = {
  created: boolean;
  backupDir: string | null;
  copied: string[];
};

export type AutoBackupOptions = {
  dataDirectory?: string;
  now?: Date;
  skipIfTodayExists?: boolean;
  logger?: LoggerLike;
};

export function shouldRunAutoBackupHooks() {
  return process.env.NODE_ENV !== "test" && process.env.VITEST !== "true";
}

export function scheduleStartupAutoBackup(logger?: LoggerLike) {
  if (!shouldRunAutoBackupHooks()) {
    return null;
  }

  const timer = setTimeout(() => {
    void ensureDailyAutoBackup({ logger }).catch((error: unknown) => {
      logger?.warn?.({ error }, "自动数据库备份失败");
    });
  }, 0);
  timer.unref();
  return timer;
}

export async function ensureDailyAutoBackup(options: AutoBackupOptions = {}) {
  return createAutoBackupSync({ ...options, skipIfTodayExists: true });
}

export function createAutoBackupSync(options: AutoBackupOptions = {}): AutoBackupResult {
  const root = options.dataDirectory ?? dataDir;
  const now = options.now ?? new Date();
  const autoDir = join(root, "backups", "auto");
  mkdirSync(autoDir, { recursive: true });

  if (options.skipIfTodayExists && hasBackupForDate(autoDir, formatDatePrefix(now))) {
    rotateAutoBackups(autoDir);
    return { created: false, backupDir: null, copied: [] };
  }

  const backupDir = join(autoDir, formatBackupTimestamp(now));
  mkdirSync(backupDir, { recursive: false });

  const copied: string[] = [];
  for (const fileName of databaseBackupFiles) {
    const source = join(root, fileName);
    if (!existsSync(source) || !statSync(source).isFile()) {
      continue;
    }
    copyFileSync(source, join(backupDir, fileName));
    copied.push(fileName);
  }

  const manifest: AutoBackupManifest = {
    createdAt: now.toISOString(),
    dataDir: root,
    copied,
  };
  writeFileSync(join(backupDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  rotateAutoBackups(autoDir);
  options.logger?.info?.({ backupDir, copied: copied.length }, "已创建自动数据库备份");
  return { created: true, backupDir, copied };
}

function hasBackupForDate(autoDir: string, datePrefix: string) {
  return readdirSync(autoDir, { withFileTypes: true }).some(
    (entry) => entry.isDirectory() && entry.name.startsWith(`${datePrefix}-`)
  );
}

function rotateAutoBackups(autoDir: string) {
  const backupDirs = readdirSync(autoDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}-\d{6}$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const expired = backupDirs.slice(0, Math.max(0, backupDirs.length - maxAutoBackups));
  for (const dirName of expired) {
    rmSync(join(autoDir, dirName), { recursive: true, force: true });
  }
}

function formatDatePrefix(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatBackupTimestamp(date: Date) {
  return `${formatDatePrefix(date)}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}
