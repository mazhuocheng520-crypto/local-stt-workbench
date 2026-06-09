import { spawnSync } from "node:child_process";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const result = spawnSync(pnpm, ["exec", "tsx", "scripts/quality-gate.ts", "--release", ...process.argv.slice(2)], {
    stdio: "inherit",
    shell: false,
  });
  process.exit(result.status ?? 1);
}
