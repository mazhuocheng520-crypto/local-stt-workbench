import { createManualBackup } from "../apps/api/src/services/backups.js";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  const backup = await createManualBackup();
  console.log(`备份完成：${backup.path}`);
  console.log(`已复制：${backup.copied.length > 0 ? backup.copied.join(", ") : "无可复制数据"}`);
}
