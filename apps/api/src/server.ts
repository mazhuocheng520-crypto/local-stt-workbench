const major = Number.parseInt(process.versions.node.split(".")[0] ?? "", 10);
if (major !== 20) {
  console.error(`\n❌ 需要 Node 20.x，当前 ${process.versions.node}\n用 nvm use 20.18.1 切换后重试\n`);
  process.exit(1);
}

import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { healthResponseSchema } from "@local-stt/shared";
import { config } from "dotenv";
import Fastify from "fastify";
import { ZodError } from "zod";
import { applyMigrations, closeDatabaseTimers } from "./db/client.js";
import { HttpError } from "./http/errors.js";
import { registerAuditRoutes } from "./routes/audit.js";
import { registerDictionaryRoutes } from "./routes/dictionaries.js";
import { registerErrorCorrectionRoutes } from "./routes/error-corrections.js";
import { registerPersonalMemoryRoutes } from "./routes/personal-memory.js";
import { registerProjectAssetRoutes } from "./routes/project-assets.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerRevisionRoutes } from "./routes/revisions.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerTranscriptionRoutes } from "./routes/transcription.js";
import { buildHealthResponse } from "./services/health.js";
import { ensureDefaultGlobalDictionary } from "./services/dictionaries.js";
import { startTranscriptJobPoller } from "./services/transcription.js";
import { dataDir } from "./config/paths.js";

config({ path: "../../.env" });

const port = Number(process.env.PORT_API ?? 5174);
const host = "127.0.0.1";
const maxFileBytes = 2 * 1024 * 1024 * 1024;

const app = Fastify({
  logger: true,
  bodyLimit: maxFileBytes,
});

applyMigrations();
ensureDefaultGlobalDictionary();

await app.register(cors, {
  origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
});

await app.register(multipart, {
  limits: {
    fileSize: maxFileBytes,
    files: 1,
  },
});

app.get("/api/health", async () => {
  return healthResponseSchema.parse(await buildHealthResponse());
});

await registerProjectRoutes(app);
await registerSettingsRoutes(app);
await registerSearchRoutes(app);
await registerAuditRoutes(app);
await registerTranscriptionRoutes(app);
await registerDictionaryRoutes(app);
await registerErrorCorrectionRoutes(app);
await registerProjectAssetRoutes(app);
await registerPersonalMemoryRoutes(app);
await registerRevisionRoutes(app);

const transcriptPollerTimer = startTranscriptJobPoller(app.log);

app.setErrorHandler((error, _request, reply) => {
  app.log.error(error);

  if (error instanceof HttpError) {
    return reply.status(error.statusCode).send({
      error: {
        code: error.code,
        message: error.message,
      },
    });
  }

  if (error instanceof ZodError) {
    return reply.status(400).send({
      error: {
        code: "VALIDATION_ERROR",
        message: error.issues[0]?.message ?? "请求参数错误",
      },
    });
  }

  const message = error instanceof Error && error.message ? `服务端处理失败：${error.message}` : "服务端处理失败";
  return reply.status(500).send({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message,
    },
  });
});

// 日志清理：定期删除超过 7 天的旧日志文件
async function cleanOldLogs() {
  const { readdir, stat, unlink } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const logDir = join(dataDir, "../data");

  try {
    const files = await readdir(logDir);
    const now = Date.now();
    const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 天

    for (const file of files) {
      if (!file.endsWith(".log")) continue;

      const filePath = join(logDir, file);
      const stats = await stat(filePath);
      const age = now - stats.mtimeMs;

      if (age > maxAge) {
        await unlink(filePath);
        app.log.info({ file }, "已删除旧日志");
      }
    }
  } catch (error) {
    app.log.error(error, "日志清理失败");
  }
}

// 启动后清理一次，然后每天清理一次
const logCleanupInitialTimer = setTimeout(() => cleanOldLogs(), 10 * 1000);
const logCleanupIntervalTimer = setInterval(() => cleanOldLogs(), 24 * 60 * 60 * 1000);
logCleanupInitialTimer.unref();
logCleanupIntervalTimer.unref();

app.addHook("onClose", async () => {
  clearInterval(transcriptPollerTimer);
  clearTimeout(logCleanupInitialTimer);
  clearInterval(logCleanupIntervalTimer);
  closeDatabaseTimers();
});

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
