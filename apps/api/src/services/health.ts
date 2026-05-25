import { spawn } from "node:child_process";
import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { buildTranscriptCredentials, readEffectiveSettings } from "./settings.js";

export async function buildHealthResponse() {
  const dbStatus = checkDatabase();
  const ffmpegAvailable = await checkCommandAvailable("ffmpeg", ["-version"]);
  const settings = readEffectiveSettings();
  const creds = buildTranscriptCredentials(settings);
  const asrConfigured = Boolean(creds.flashApiKey || (creds.appKey && creds.accessKey && creds.resourceId));
  const tosConfigured = Boolean(creds.tosAccessKey && creds.tosSecretKey && creds.tosRegion && creds.tosBucket);

  return {
    ok: dbStatus === "ok",
    service: "api" as const,
    message: dbStatus === "ok" ? "后端服务运行正常" : "数据库连接异常",
    timestamp: new Date().toISOString(),
    db: dbStatus,
    ffmpegAvailable,
    asrConfigured,
    tosConfigured,
  };
}

function checkDatabase(): "ok" | "error" {
  try {
    db.select().from(appSettings).limit(1).all();
    return "ok";
  } catch {
    return "error";
  }
}

function checkCommandAvailable(command: string, args: string[]) {
  return new Promise<boolean>((resolve) => {
    const child = spawn(command, args, { windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 1500);

    child.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });

    child.once("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}
