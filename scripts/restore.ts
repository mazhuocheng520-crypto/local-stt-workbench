import { cp, mkdir, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR?.trim() ? resolve(process.env.DATA_DIR) : join(rootDir, "data");
const sourceArg = process.argv[2];
const targets = ["app.db", "app.db-wal", "app.db-shm", "projects"] as const;

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (!sourceArg) {
    console.error("用法：pnpm restore <备份目录>");
    process.exit(1);
  }

  const sourceDir = resolve(sourceArg);
  if (!(await exists(sourceDir))) {
    console.error(`备份目录不存在：${sourceDir}`);
    process.exit(1);
  }

  await mkdir(dataDir, { recursive: true });
  const safetyBackupDir = join(dataDir, `pre-restore-${timestamp()}`);
  await mkdir(safetyBackupDir, { recursive: true });

  const restored: string[] = [];
  for (const target of targets) {
    const currentPath = join(dataDir, target);
    const backupPath = join(sourceDir, target);

    if (await exists(currentPath)) {
      await cp(currentPath, join(safetyBackupDir, target), { recursive: true });
    }

    if (!(await exists(backupPath))) {
      continue;
    }

    await rm(currentPath, { recursive: true, force: true });
    await cp(backupPath, currentPath, { recursive: true });
    restored.push(target);
  }

  console.log(`恢复完成：${sourceDir}`);
  console.log(`恢复前备份：${safetyBackupDir}`);
  console.log(`已恢复：${restored.length > 0 ? restored.join(", ") : "无可恢复数据"}`);
}

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}
