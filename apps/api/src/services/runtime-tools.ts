import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { packageRoot, workspaceRoot } from "../config/paths.js";

export type RuntimeToolName = "ffmpeg" | "ffprobe" | "yt-dlp";

const envByTool: Record<RuntimeToolName, string> = {
  ffmpeg: "FFMPEG_PATH",
  ffprobe: "FFPROBE_PATH",
  "yt-dlp": "YT_DLP_PATH",
};

export function runtimeToolBinaryNames(tool: RuntimeToolName, platform = process.platform) {
  if (platform === "win32") {
    return [`${tool}.exe`, tool];
  }
  return [tool];
}

export function getBundledRuntimeToolCandidates(
  tool: RuntimeToolName,
  options: {
    env?: Partial<NodeJS.ProcessEnv>;
    roots?: string[];
    cwd?: string;
    platform?: NodeJS.Platform;
  } = {}
) {
  const env = options.env ?? process.env;
  const roots = options.roots ?? [packageRoot, workspaceRoot];
  const cwd = options.cwd ?? process.cwd();
  const names = runtimeToolBinaryNames(tool, options.platform);
  const candidates: string[] = [];
  const configured = env[envByTool[tool]]?.trim();
  if (configured) {
    candidates.push(resolve(configured));
  }

  for (const root of roots) {
    for (const name of names) {
      candidates.push(join(root, "bin", name));
    }
  }

  for (const name of names) {
    candidates.push(join(cwd, "bin", name));
  }

  return [...new Set(candidates)];
}

export async function resolveRuntimeToolBinary(tool: RuntimeToolName) {
  for (const candidate of getBundledRuntimeToolCandidates(tool)) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  for (const candidate of runtimeToolBinaryNames(tool)) {
    const found = await findExecutableOnPath(candidate);
    if (found) {
      return found;
    }
  }

  return null;
}

export function prependRuntimeToolsToPath(pathValue: string | undefined, binDir = join(packageRoot, "bin")) {
  if (!existsSync(binDir)) {
    return pathValue;
  }
  return [binDir, pathValue ?? ""].filter(Boolean).join(delimiter);
}

function findExecutableOnPath(command: string) {
  const locator = process.platform === "win32" ? "where.exe" : "which";
  return new Promise<string | null>((resolveFound) => {
    const child = spawn(locator, [command], { windowsHide: true });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.once("error", () => resolveFound(null));
    child.once("close", (code) => {
      if (code !== 0) {
        resolveFound(null);
        return;
      }
      resolveFound(stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null);
    });
  });
}
