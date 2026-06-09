import type { FastifyInstance } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const dataRoot = await mkdtemp(join(tmpdir(), "local-stt-health-"));
  process.env.DATA_DIR = dataRoot;
  let app: FastifyInstance | null = null;

  try {
    const { createApp } = await import("../apps/api/src/app.js");
    app = await createApp({ cleanLogs: false, logger: false, startPoller: false });
    await app.listen({ port: 0, host: "127.0.0.1" });

    const address = app.server.address();
    if (!address || typeof address === "string") {
      throw new Error("API did not expose a TCP address");
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    const body = (await response.json()) as { ok?: boolean; db?: string; version?: string };
    const ok = response.status === 200 && body.ok === true && body.db === "ok";

    console.log(JSON.stringify({ ok, status: response.status, version: body.version, db: body.db }, null, 2));

    if (!ok) {
      process.exit(1);
    }
  } finally {
    if (app) {
      await app.close();
    }
    delete process.env.DATA_DIR;
    await rm(dataRoot, { recursive: true, force: true });
  }
}
