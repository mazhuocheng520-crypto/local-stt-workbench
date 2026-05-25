import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  const packageJson = await readJson(join(rootDir, "package.json"));
  const version = typeof packageJson.version === "string" ? packageJson.version : "unknown";

  console.log(`当前版本：${version}`);
  console.log("发布前请确认：");
  console.log("1. pnpm verify 通过");
  console.log("2. pnpm check-integrity 通过");
  console.log("3. CHANGELOG.md 已更新");
  console.log("4. 本地手动验收通过后再由人工创建 tag / 打包 / 发布");
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (typeof parsed === "object" && parsed !== null) {
    return parsed as Record<string, unknown>;
  }
  return {};
}
