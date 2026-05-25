import { cp, mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR?.trim() ? resolve(process.env.DATA_DIR) : join(rootDir, "data");
const targets = ["app.db", "app.db-wal", "app.db-shm", "projects"] as const;

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  const backupDir = join(dataDir, "backups", timestamp());
  await mkdir(backupDir, { recursive: true });

  const copied: string[] = [];
  for (const target of targets) {
    const source = join(dataDir, target);
    if (!(await exists(source))) {
      continue;
    }
    await cp(source, join(backupDir, target), { recursive: true });
    copied.push(target);
  }

  await writeFile(
    join(backupDir, "manifest.json"),
    JSON.stringify({ createdAt: new Date().toISOString(), dataDir, copied }, null, 2),
    "utf8"
  );

  console.log(`备份完成：${backupDir}`);
  console.log(`已复制：${copied.length > 0 ? copied.join(", ") : "无可复制数据"}`);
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
