import { spawn, execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

type CycleResult = {
  cycle: number;
  port: number;
  healthChecks: number;
  startupMs: number;
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const cycles = readNumberArg("--cycles", 3);
  const checks = readNumberArg("--checks", 100);
  const results: CycleResult[] = [];

  for (let cycle = 1; cycle <= cycles; cycle++) {
    const dataRoot = await mkdtemp(join(tmpdir(), `local-stt-stability-${cycle}-`));
    const port = 5300 + cycle;
    const startedAt = performance.now();
    const child = spawn("cmd.exe", ["/c", "pnpm", "--filter", "@local-stt/api", "dev"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATA_DIR: dataRoot,
        HOST_API: "127.0.0.1",
        PORT_API: String(port),
      },
      windowsHide: true,
      stdio: "ignore",
    });

    try {
      await waitForHealth(port);
      let ok = 0;
      for (let index = 0; index < checks; index++) {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (response.ok) {
          ok++;
        }
      }
      results.push({
        cycle,
        port,
        healthChecks: ok,
        startupMs: Number((performance.now() - startedAt).toFixed(2)),
      });
    } finally {
      await killProcessTree(child.pid);
      await removeWithRetry(dataRoot);
    }
  }

  console.log(JSON.stringify({ ok: true, cycles, checksPerCycle: checks, results }, null, 2));
}

async function removeWithRetry(path: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await rm(path, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 9) {
        throw error;
      }
      await delay(300);
    }
  }
}

async function waitForHealth(port: number) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // API is still starting.
    }
    await delay(500);
  }
  throw new Error(`API did not become ready on port ${port}`);
}

async function killProcessTree(pid: number | undefined) {
  if (!pid) {
    return;
  }
  await new Promise<void>((resolve) => {
    execFile("taskkill.exe", ["/PID", String(pid), "/T", "/F"], () => resolve());
  });
  await delay(500);
}

function readNumberArg(name: string, fallback: number) {
  const prefix = `${name}=`;
  const raw = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  if (!raw) {
    return fallback;
  }
  const value = Number(raw.slice(prefix.length));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
