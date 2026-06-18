import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getBundledRuntimeToolCandidates, prependRuntimeToolsToPath, resolveRuntimeToolBinary, runtimeToolBinaryNames } from "./runtime-tools.js";

const tempDirs: string[] = [];

describe("runtime tool resolution", () => {
  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
    delete process.env.YT_DLP_PATH;
  });

  it("uses Windows executable names before extensionless names", () => {
    expect(runtimeToolBinaryNames("yt-dlp", "win32")).toEqual(["yt-dlp.exe", "yt-dlp"]);
    expect(runtimeToolBinaryNames("ffmpeg", "linux")).toEqual(["ffmpeg"]);
  });

  it("includes env override and bundled bin candidates before cwd bin", async () => {
    const root = await makeTempDir();
    const cwd = await makeTempDir();
    const configured = join(root, "custom-yt-dlp.exe");

    expect(
      getBundledRuntimeToolCandidates("yt-dlp", {
        env: { YT_DLP_PATH: configured },
        roots: [root],
        cwd,
        platform: "win32",
      })
    ).toEqual([configured, join(root, "bin", "yt-dlp.exe"), join(root, "bin", "yt-dlp"), join(cwd, "bin", "yt-dlp.exe"), join(cwd, "bin", "yt-dlp")]);
  });

  it("resolves an explicit existing YT_DLP_PATH before PATH lookup", async () => {
    const root = await makeTempDir();
    const binary = join(root, "yt-dlp.exe");
    await writeFile(binary, "", "utf8");
    process.env.YT_DLP_PATH = binary;

    await expect(resolveRuntimeToolBinary("yt-dlp")).resolves.toBe(binary);
  });

  it("prepends bundled bin to PATH only when the bin directory exists", async () => {
    const root = await makeTempDir();
    const binDir = join(root, "bin");

    expect(prependRuntimeToolsToPath("A;B", binDir)).toBe("A;B");

    await mkdir(binDir);
    expect(prependRuntimeToolsToPath("A;B", binDir)).toBe(`${binDir}${process.platform === "win32" ? ";" : ":"}A;B`);
  });
});

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "local-stt-runtime-tools-"));
  tempDirs.push(dir);
  return dir;
}
