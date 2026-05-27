import { mkdtemp, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

type BenchmarkResult = {
  name: string;
  durationMs: number;
  detail: string;
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const results: BenchmarkResult[] = [];
  const tempDir = await mkdtemp(join(tmpdir(), "local-stt-benchmark-"));

  try {
    results.push(await measure("准备 100MB 上传文件", async () => {
      const target = join(tempDir, "upload-100mb.bin");
      await writeFile(target, Buffer.from("local-stt-workbench benchmark"));
      await truncate(target, 100 * 1024 * 1024);
      const fileStat = await stat(target);
      return `${formatBytes(fileStat.size)} sparse file`;
    }));

    const segments1000 = Array.from({ length: 1000 }, (_, index) => ({
      idx: index,
      startMs: index * 3200,
      endMs: index * 3200 + 3000,
      text: `第 ${index + 1} 段：这是一段用于渲染基准的转写文本，包含火山引擎、Obsidian 和本地笔记关键词。`,
    }));

    results.push(await measure("1000 段渲染字符串", async () => {
      const html = segments1000
        .map((segment) => `<article data-idx="${segment.idx}"><time>${segment.startMs}</time><p>${escapeHtml(segment.text)}</p></article>`)
        .join("");
      return `${formatBytes(Buffer.byteLength(html, "utf8"))} HTML`;
    }));

    const segments10000 = Array.from({ length: 10000 }, (_, index) => `segment-${index} 火山引擎 本地转写 Obsidian ${index % 17 === 0 ? "目标词" : ""}`);
    results.push(await measure("10000 段文字搜索", async () => {
      const matches = segments10000.filter((text) => text.includes("目标词"));
      return `${matches.length} matches`;
    }));

    results.push(await measure("导出 1000 段 Markdown", async () => {
      const markdown = [
        "# 基准导出",
        "",
        ...segments1000.flatMap((segment) => [`## ${formatTime(segment.startMs)} - ${formatTime(segment.endMs)}`, "", segment.text, ""]),
      ].join("\n");
      return `${formatBytes(Buffer.byteLength(markdown, "utf8"))} markdown`;
    }));

    console.log(JSON.stringify({ ok: true, machine: `${process.platform}/${process.arch}`, node: process.version, results }, null, 2));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function measure(name: string, action: () => Promise<string>) {
  const start = performance.now();
  const detail = await action();
  return { name, durationMs: Number((performance.now() - start).toFixed(2)), detail };
}

function formatBytes(value: number) {
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
