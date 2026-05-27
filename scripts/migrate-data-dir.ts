import { cp, mkdir, readdir, stat } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultSourceDir = join(rootDir, "data");
const defaultTargetDir = join(homedir(), "Documents", "听课记");

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  const args = new Set(process.argv.slice(2));
  const sourceDir = resolve(readArgValue("--from") ?? defaultSourceDir);
  const targetDir = resolve(readArgValue("--to") ?? defaultTargetDir);
  const yes = args.has("--yes");
  const force = args.has("--force");

  if (!(await exists(sourceDir))) {
    console.log(`未发现旧数据目录：${sourceDir}`);
    return;
  }

  const sourceEntries = await readdir(sourceDir);
  if (sourceEntries.length === 0) {
    console.log(`旧数据目录为空：${sourceDir}`);
    return;
  }

  if ((await exists(targetDir)) && !force) {
    throw new Error(`目标目录已存在：${targetDir}\n如确认要合并复制，请加 --force。`);
  }

  console.log("检测到可迁移的数据目录：");
  console.log(`旧位置：${sourceDir}`);
  console.log(`新位置：${targetDir}`);
  console.log("脚本只复制数据，不会删除旧目录。复制后请用 DATA_DIR 指向新目录验证。");

  if (!yes && !(await confirmMigration())) {
    console.log("已取消迁移。");
    return;
  }

  await mkdir(targetDir, { recursive: true });
  await cp(sourceDir, targetDir, {
    recursive: true,
    force,
    errorOnExist: !force,
  });

  console.log("数据复制完成。");
  console.log(`下一次启动可使用：DATA_DIR=\"${targetDir}\" pnpm dev`);
}

async function confirmMigration() {
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question("确认复制到新目录吗？请输入 yes：");
    return answer.trim().toLowerCase() === "yes";
  } finally {
    rl.close();
  }
}

function readArgValue(name: string) {
  const prefix = `${name}=`;
  const match = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
