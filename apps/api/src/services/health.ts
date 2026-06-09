import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { packageRoot, workspaceRoot } from "../config/paths.js";
import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { resolveRuntimeToolBinary, type RuntimeToolName } from "./runtime-tools.js";
import { buildTranscriptCredentials, readEffectiveSettings } from "./settings.js";
import { resolveYtDlpBinary } from "./url-import.js";

const appVersion = readAppVersionFromRoots([packageRoot, workspaceRoot]);

export async function buildHealthResponse() {
  const dbStatus = checkDatabase();
  const ffmpeg = await readRuntimeToolStatus("ffmpeg", ["-version"]);
  const ytDlp = await readYtDlpStatus();
  const settings = readEffectiveSettings();
  const creds = buildTranscriptCredentials(settings);
  const asrConfigured = Boolean(creds.flashApiKey || (creds.appKey && creds.accessKey && creds.resourceId));
  const tosConfigured = Boolean(creds.tosAccessKey && creds.tosSecretKey && creds.tosRegion && creds.tosBucket);

  return {
    ok: dbStatus === "ok",
    service: "api" as const,
    message: dbStatus === "ok" ? "后端服务运行正常" : "数据库连接异常",
    timestamp: new Date().toISOString(),
    version: appVersion,
    db: dbStatus,
    ffmpegAvailable: ffmpeg.available,
    ytDlpAvailable: ytDlp.available,
    ytDlpVersion: ytDlp.version,
    asrConfigured,
    tosConfigured,
  };
}

export function readAppVersionFromRoots(roots: string[]) {
  const seen = new Set<string>();
  for (const root of roots) {
    if (seen.has(root)) {
      continue;
    }
    seen.add(root);

    try {
      const raw = readFileSync(join(root, "package.json"), "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && "version" in parsed && typeof parsed.version === "string") {
        return parsed.version;
      }
    } catch {
      // Health checks must keep working even when version metadata is absent.
    }
  }
  return "unknown";
}

function checkDatabase(): "ok" | "error" {
  try {
    db.select().from(appSettings).limit(1).all();
    return "ok";
  } catch {
    return "error";
  }
}

async function readRuntimeToolStatus(tool: RuntimeToolName, args: string[]) {
  const command = await resolveRuntimeToolBinary(tool);
  if (!command) {
    return { available: false, version: null as string | null };
  }
  const version = await readCommandOutput(command, args);
  return { available: Boolean(version), version };
}

async function readYtDlpStatus() {
  const binary = await resolveYtDlpBinary();
  if (!binary) {
    return { available: false, version: null as string | null };
  }

  const version = await readCommandOutput(binary, ["--version"], 10000);
  return { available: Boolean(version), version };
}

function readCommandOutput(command: string, args: string[], timeoutMs = 1500) {
  return new Promise<string | null>((resolveOutput) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = "";
    const timer = setTimeout(() => {
      child.kill();
      resolveOutput(null);
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolveOutput(null);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolveOutput(code === 0 ? stdout.trim() || null : null);
    });
  });
}
