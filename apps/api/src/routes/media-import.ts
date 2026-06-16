import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { dataDir } from "../config/paths.js";
import { badRequest } from "../http/errors.js";
import { createAuditLog } from "../services/audit.js";
import { saveSettings } from "../services/settings.js";
import { createMediaFromUrlImport, detectImportUrlPlatform, readUrlImportInfo } from "../services/url-import.js";

const importUrlBodySchema = z.object({
  projectId: z.string().uuid(),
  url: z.string().trim().min(1),
  overwrite: z.boolean().optional(),
  autoTranscribe: z.boolean().optional(),
  transport: z.enum(["standard", "flash"]).optional(),
  dictionaryIds: z.array(z.string().uuid()).optional(),
  includeProjectTerms: z.boolean().optional(),
  cookiesSource: z.enum(["browser:firefox", "browser:chrome", "browser:edge", "file", "none"]).optional(),
});

const projectImportUrlBodySchema = importUrlBodySchema.omit({ projectId: true });

const projectParamsSchema = z.object({
  projectId: z.string().uuid(),
});

const detectUrlQuerySchema = z.object({
  url: z.string().trim().min(1),
});

const testCookiesBodySchema = z.object({
  url: z.string().trim().min(1),
  cookiesSource: z.enum(["browser:firefox", "browser:chrome", "browser:edge", "file", "none"]).optional(),
});

export async function registerMediaImportRoutes(app: FastifyInstance) {
  app.get("/api/media/import-url/detect", async (request) => {
    const query = detectUrlQuerySchema.parse(request.query);
    const platform = detectImportUrlPlatform(query.url);
    return { platform, needsLogin: platform === "bilibili" || platform === "douyin" || platform === "youtube" };
  });

  app.post("/api/media/import-url", async (request, reply) => {
    const body = importUrlBodySchema.parse(request.body);
    const media = await createMediaFromUrlImport(body, request.log);
    createAuditLog({
      action: "import",
      entityType: "media",
      entityId: media.id,
      entityName: media.originalName,
      changes: {
        projectId: media.projectId,
        sourceUrl: media.sourceUrl,
        platform: media.importPlatform,
        overwrite: Boolean(body.overwrite),
        autoTranscribe: body.autoTranscribe ?? false,
      },
    });
    return reply.code(201).send(media);
  });

  app.post("/api/projects/:projectId/media/import-url", async (request, reply) => {
    const params = projectParamsSchema.parse(request.params);
    const body = projectImportUrlBodySchema.parse(request.body);
    const media = await createMediaFromUrlImport({ ...body, projectId: params.projectId }, request.log);
    createAuditLog({
      action: "import",
      entityType: "media",
      entityId: media.id,
      entityName: media.originalName,
      changes: {
        projectId: media.projectId,
        sourceUrl: media.sourceUrl,
        platform: media.importPlatform,
        overwrite: Boolean(body.overwrite),
        autoTranscribe: body.autoTranscribe ?? false,
      },
    });
    return reply.code(201).send(media);
  });

  app.post("/api/url-import/cookies", async (request) => {
    const file = await request.file();
    if (!file) {
      throw badRequest("请上传 cookies.txt 文件");
    }
    const cookiesPath = await saveCookiesFile(file.file);
    saveSettings({
      "urlImport.cookiesSource": "file",
      "urlImport.cookiesFile": cookiesPath,
    });
    createAuditLog({
      action: "settings_update",
      entityType: "settings",
      entityId: "urlImport.cookiesFile",
      entityName: "URL 导入 cookies",
      changes: { cookiesSource: "file" },
    });
    return { ok: true, cookiesSource: "file", configured: true };
  });

  app.post("/api/url-import/test-cookies", async (request) => {
    const body = testCookiesBodySchema.parse(request.body);
    const info = await readUrlImportInfo(body.url, body.cookiesSource);
    return {
      ok: true,
      title: info.title ?? info.fulltitle ?? "",
      durationSec: info.duration ?? null,
      uploader: info.uploader ?? null,
    };
  });
}

async function saveCookiesFile(stream: NodeJS.ReadableStream) {
  const chunks: Buffer[] = [];
  let total = 0;
  const maxBytes = 2 * 1024 * 1024;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) {
      throw badRequest("cookies.txt 不能超过 2MB");
    }
    chunks.push(buffer);
  }

  const content = Buffer.concat(chunks);
  const firstLine = content.toString("utf8", 0, Math.min(content.length, 200)).split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine.includes("Netscape HTTP Cookie File")) {
    throw badRequest("cookies.txt 格式不正确，请导出 Netscape 格式 cookies 文件");
  }

  const secretsDir = join(dataDir, "secrets");
  await mkdir(secretsDir, { recursive: true });
  const targetPath = join(secretsDir, "cookies.txt");
  await writeFile(targetPath, content, { mode: 0o600 });
  await chmod(targetPath, 0o600).catch(() => undefined);
  return targetPath;
}
