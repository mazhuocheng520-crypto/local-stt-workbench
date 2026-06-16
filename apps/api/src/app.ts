import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { healthResponseSchema } from "@local-stt/shared";
import { config } from "dotenv";
import Fastify, { type FastifyInstance } from "fastify";
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { ZodError } from "zod";
import { logsDir, workspaceRoot } from "./config/paths.js";
import { applyMigrations, closeDatabase } from "./db/client.js";
import { HttpError } from "./http/errors.js";
import { registerAuditRoutes } from "./routes/audit.js";
import { registerBackupRoutes } from "./routes/backups.js";
import { registerBatchJobRoutes } from "./routes/batch-jobs.js";
import { registerCodexOAuthRoutes } from "./routes/codex-oauth.js";
import { registerDictionaryRoutes } from "./routes/dictionaries.js";
import { registerErrorCorrectionRoutes } from "./routes/error-corrections.js";
import { registerErrorReportRoutes } from "./routes/error-reports.js";
import { registerMetricsRoutes } from "./routes/metrics.js";
import { registerMediaImportRoutes } from "./routes/media-import.js";
import { registerLlmProfileRoutes } from "./routes/llm-profiles.js";
import { registerObsidianRoutes } from "./routes/obsidian.js";
import { registerPersonalMemoryRoutes } from "./routes/personal-memory.js";
import { registerPromptTemplateRoutes } from "./routes/prompt-templates.js";
import { registerProjectAssetRoutes } from "./routes/project-assets.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerReferenceMaterialRoutes } from "./routes/reference-materials.js";
import { registerRevisionRoutes } from "./routes/revisions.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerTranscriptionRoutes } from "./routes/transcription.js";
import { registerTrashRoutes } from "./routes/trash.js";
import { scheduleStartupAutoBackup } from "./services/auto-backup.js";
import { ensureDefaultGlobalDictionary } from "./services/dictionaries.js";
import { createErrorReport } from "./services/error-reports.js";
import { buildHealthResponse } from "./services/health.js";
import { ensureMigratedDefaultLlmProfile } from "./services/llm-profiles.js";
import { ensureBuiltInPromptTemplates } from "./services/prompt-templates.js";
import { reconcileInterruptedRevisions } from "./services/revisions.js";
import { startTranscriptJobPoller } from "./services/transcription.js";
import { startTrashCleanupTimer } from "./services/trash.js";

config({ path: join(workspaceRoot, ".env") });

const maxJsonBodyBytes = readPositiveIntegerEnv("API_JSON_BODY_LIMIT_BYTES", 5 * 1024 * 1024);
const maxFileBytes = readPositiveIntegerEnv("API_UPLOAD_FILE_LIMIT_BYTES", 2 * 1024 * 1024 * 1024);
const localClientHeaderName = "x-local-stt-client";
const localClientHeaderValue = "web";
const safeHttpMethods = new Set(["GET", "HEAD", "OPTIONS"]);
export const allowedCorsOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
] as const;

type Timer = ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>;

export type CreateAppOptions = {
  cleanLogs?: boolean;
  logger?: boolean;
  requireLocalClientHeader?: boolean;
  runMigrations?: boolean;
  startPoller?: boolean;
};

export async function createApp(options: CreateAppOptions = {}) {
  const logStream = options.logger === false ? null : createDailyLogStream();
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: process.env.LOG_LEVEL ?? "info",
            stream: logStream ?? undefined,
          },
    childLoggerFactory(logger, bindings, opts) {
      return logger.child({ ...bindings, requestId: bindings.reqId }, opts);
    },
    bodyLimit: maxJsonBodyBytes,
  });
  const requireLocalClientHeader = options.requireLocalClientHeader ?? true;

  if (options.runMigrations ?? true) {
    applyMigrations();
    ensureMigratedDefaultLlmProfile();
    ensureDefaultGlobalDictionary();
    ensureBuiltInPromptTemplates();
  }

  await app.register(cors, {
    origin: [...allowedCorsOrigins],
  });

  app.addHook("onRequest", async (request, reply) => {
    if (safeHttpMethods.has(request.method)) {
      return;
    }

    const origin = request.headers.origin;
    const clientHeader = request.headers[localClientHeaderName];
    const clientHeaderValue = Array.isArray(clientHeader) ? clientHeader[0] : clientHeader;
    const isAllowedOrigin = !origin || allowedCorsOrigins.includes(origin as (typeof allowedCorsOrigins)[number]);
    const shouldRequireClientHeader = Boolean(origin) || requireLocalClientHeader;

    if (!isAllowedOrigin || (shouldRequireClientHeader && clientHeaderValue !== localClientHeaderValue)) {
      return reply.status(403).send({
        error: {
          code: "FORBIDDEN_ORIGIN",
          message: "请求来源未通过本地客户端校验",
        },
      });
    }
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
  await registerTrashRoutes(app);
  await registerBatchJobRoutes(app);
  await registerObsidianRoutes(app);
  await registerSettingsRoutes(app);
  await registerCodexOAuthRoutes(app);
  await registerLlmProfileRoutes(app);
  await registerSearchRoutes(app);
  await registerAuditRoutes(app);
  await registerBackupRoutes(app);
  await registerTranscriptionRoutes(app);
  await registerDictionaryRoutes(app);
  await registerErrorCorrectionRoutes(app);
  await registerErrorReportRoutes(app);
  await registerMetricsRoutes(app);
  await registerMediaImportRoutes(app);
  await registerProjectAssetRoutes(app);
  await registerReferenceMaterialRoutes(app);
  await registerPersonalMemoryRoutes(app);
  await registerPromptTemplateRoutes(app);
  await registerRevisionRoutes(app);

  if (options.startPoller ?? true) {
    reconcileInterruptedRevisions(app.log);
  }
  const transcriptPollerTimer = (options.startPoller ?? true) ? startTranscriptJobPoller(app.log) : null;
  const trashCleanupTimers = (options.startPoller ?? true) ? startTrashCleanupTimer(app.log) : [];
  const logCleanupTimers = (options.cleanLogs ?? true) ? startLogCleanup(app) : [];
  const autoBackupTimer = (options.runMigrations ?? true) ? scheduleStartupAutoBackup(app.log) : null;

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

    const internalMessage = error instanceof Error && error.message ? `服务端处理失败：${error.message}` : "服务端处理失败";
    const report = createErrorReport({
      source: "api",
      message: internalMessage,
      stack: error instanceof Error ? error.stack : undefined,
      context: {
        method: _request.method,
        url: _request.url,
        requestId: _request.id,
      },
    });
    return reply.status(500).send({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "服务端处理失败，请稍后重试；如需排查，请在设置页查看错误报告。",
        reportId: report.id,
      },
    });
  });

  app.addHook("onClose", async () => {
    if (transcriptPollerTimer) {
      clearInterval(transcriptPollerTimer);
    }
    for (const timer of trashCleanupTimers) {
      clearInterval(timer);
    }
    for (const timer of logCleanupTimers) {
      clearTimeout(timer);
    }
    if (autoBackupTimer) {
      clearTimeout(autoBackupTimer);
    }
    closeDatabase();
    logStream?.close();
  });

  return app;
}

function readPositiveIntegerEnv(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createDailyLogStream() {
  mkdirSync(logsDir, { recursive: true });
  let currentDate = "";
  let currentStream: WriteStream | null = null;

  const openStreamForToday = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today === currentDate && currentStream) {
      return currentStream;
    }
    currentStream?.end();
    currentDate = today;
    currentStream = createWriteStream(join(logsDir, `api-${today}.log`), { flags: "a" });
    return currentStream;
  };

  return {
    write(message: string) {
      process.stdout.write(message);
      openStreamForToday().write(message);
    },
    close() {
      currentStream?.end();
      currentStream = null;
    },
  };
}

function startLogCleanup(app: FastifyInstance) {
  const cleanOldLogs = async () => {
    const { readdir, stat, unlink } = await import("node:fs/promises");

    try {
      const files = await readdir(logsDir);
      const now = Date.now();
      const maxAge = 7 * 24 * 60 * 60 * 1000;
      for (const file of files) {
        if (!/^api-\d{4}-\d{2}-\d{2}\.log$/.test(file)) continue;

        const filePath = join(logsDir, file);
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
  };

  const initialTimer = setTimeout(() => cleanOldLogs(), 10 * 1000);
  const intervalTimer = setInterval(() => cleanOldLogs(), 24 * 60 * 60 * 1000);
  initialTimer.unref();
  intervalTimer.unref();

  return [initialTimer, intervalTimer] satisfies Timer[];
}
