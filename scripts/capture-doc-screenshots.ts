import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer } from "node:net";
import { chromium, type Page, type Route } from "@playwright/test";

let baseUrl = "http://127.0.0.1:5173";
const outputDir = join(process.cwd(), "docs", "screenshots");
const now = "2026-06-04T08:00:00.000Z";

const projectId = "11111111-1111-4111-8111-111111111111";
const mediaId = "22222222-2222-4222-8222-222222222222";
const jobId = "33333333-3333-4333-8333-333333333333";
const dictionaryId = "44444444-4444-4444-8444-444444444444";
const commonDictionaryId = "45454545-4545-4545-8545-454545454545";
const referenceId = "55555555-5555-4555-8555-555555555555";
const assetId = "66666666-6666-4666-8666-666666666666";
const llmProfileId = "77777777-7777-4777-8777-777777777777";
const summaryRevisionId = "88888888-8888-4888-8888-888888888888";
const polishedRevisionId = "99999999-9999-4999-8999-999999999999";
const doubtRevisionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const segmentIds = [
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5",
];

const hotwordSnapshot = {
  version: 1,
  generatedAt: now,
  includedCount: 4,
  filteredCount: 1,
  clippedCount: 0,
  items: [
    { word: "Transformer", source: "project_term", sourceLabel: "项目术语", reviewStatus: "confirmed", confidence: 0.98, createdAt: now },
    { word: "注意力机制", source: "selected_dictionary", sourceLabel: "机器学习词库", reviewStatus: "confirmed", confidence: 0.96, createdAt: now },
    { word: "梯度下降", source: "reference_material", sourceLabel: "课程讲义", reviewStatus: "suggested", confidence: 0.89, createdAt: now },
    { word: "过拟合", source: "common_dictionary", sourceLabel: "通用错词库", reviewStatus: "confirmed", confidence: 0.91, createdAt: now },
  ],
};

const job = {
  id: jobId,
  mediaFileId: mediaId,
  projectId,
  projectName: "机器学习导论",
  mediaName: "第 03 讲 注意力机制.mp3",
  provider: "volcengine",
  providerTaskId: "demo-task-003",
  transport: "standard",
  status: "succeeded",
  errorMessage: null,
  progressPercent: 100,
  progressMessage: "转写完成",
  startedAt: "2026-06-04T07:35:00.000Z",
  finishedAt: "2026-06-04T07:47:00.000Z",
  rawResultJson: null,
  createdAt: "2026-06-04T07:30:00.000Z",
  updatedAt: now,
  durationSec: 1845,
  audioSizeBytes: 18_400_000,
  hotwordCount: hotwordSnapshot.includedCount,
  hotwordSnapshot,
  chapters: [
    { title: "课程回顾", startMs: 0, endMs: 240_000, points: ["监督学习和损失函数"] },
    { title: "注意力机制", startMs: 240_000, endMs: 930_000, points: ["Query、Key、Value", "上下文聚合"] },
    { title: "实践建议", startMs: 930_000, endMs: 1_845_000, points: ["小样本场景", "过拟合处理"] },
  ],
};

const media = {
  id: mediaId,
  projectId,
  originalName: "第 03 讲 注意力机制.mp3",
  originalPath: "data/projects/demo/lecture-03.mp3",
  sourceUrl: null,
  audioPath: "data/projects/demo/lecture-03.converted.mp3",
  audioSizeBytes: 18_400_000,
  mimeType: "audio/mpeg",
  sizeBytes: 18_400_000,
  durationSec: 1845,
  summaryJson: JSON.stringify({ overview: "讲解注意力机制的核心概念和课堂案例。" }),
  status: "converted",
  errorMessage: null,
  createdAt: "2026-06-04T07:28:00.000Z",
  updatedAt: now,
  latestJob: job,
};

const project = {
  id: projectId,
  name: "机器学习导论",
  description: "本地整理课程录音、术语和复习笔记的演示项目。",
  projectType: "课程",
  speaker: "李老师",
  createdAt: "2026-06-03T10:00:00.000Z",
  updatedAt: now,
};

const settings = {
  "llm.active": "volcengine",
  "volcengine.llm.apiKey": "********",
  "volcengine.llm.model": "doubao-seed-1-6-251015",
  "volcengine.llm.endpoint": "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
  "volcengine.asr.appKey": "********",
  "volcengine.asr.accessKey": "********",
  "volcengine.asr.resourceId": "volc.bigasr.demo",
  "volcengine.asr.engineType": "bigmodel",
  "volcengine.tos.accessKey": "********",
  "volcengine.tos.secretKey": "********",
  "volcengine.tos.bucket": "local-stt-demo",
  "volcengine.tos.region": "cn-beijing",
  "urlImport.cookiesSource": "none",
  "personalMemory.enabled": "true",
};

const dictionaries = [
  {
    id: dictionaryId,
    name: "机器学习专业词库",
    scope: "global",
    kind: "professional",
    projectId: null,
    description: "课堂术语和英文缩写",
    enabled: true,
    priority: 10,
    entryCount: 128,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: commonDictionaryId,
    name: "通用错词修正",
    scope: "global",
    kind: "common",
    projectId: null,
    description: "常见识别错误",
    enabled: true,
    priority: 5,
    entryCount: 42,
    createdAt: now,
    updatedAt: now,
  },
];

const projectTerms = [
  {
    id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
    projectId,
    assetId,
    assetName: "第 03 讲课件.md",
    term: "注意力机制",
    frequency: 9,
    source: "extracted",
    enabled: true,
    confidence: 0.97,
    reviewStatus: "confirmed",
    evidence: { source: "demo" },
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
    projectId,
    assetId,
    assetName: "第 03 讲课件.md",
    term: "梯度下降",
    frequency: 5,
    source: "extracted",
    enabled: true,
    confidence: 0.88,
    reviewStatus: "suggested",
    evidence: { source: "demo" },
    createdAt: now,
    updatedAt: now,
  },
];

const referenceMaterial = {
  id: referenceId,
  name: "课程讲义",
  description: "第 03 讲术语和例题",
  createdAt: now,
  updatedAt: now,
  fileCount: 1,
  termCount: 12,
  associatedProjectCount: 1,
  associatedProjects: [{ id: projectId, name: project.name }],
};

const projectAsset = {
  id: assetId,
  projectId,
  originalName: "第 03 讲课件.md",
  originalPath: "data/projects/demo/assets/lecture-03.md",
  mimeType: "text/markdown",
  sizeBytes: 18_240,
  extractedTextPreview: "注意力机制、Transformer、Query / Key / Value 的课堂讲义。",
  aiSummary: "本讲重点解释注意力机制如何在序列中选择相关上下文。",
  recommendedKeywords: ["Transformer", "注意力机制", "梯度下降"],
  status: "parsed",
  errorMessage: null,
  termCount: 12,
  createdAt: now,
  updatedAt: now,
};

const segments = [
  "上节课我们把监督学习的基本流程讲完了，今天开始看注意力机制。",
  "注意力机制的核心，是让模型在处理当前位置时，能够回头看和它最相关的上下文。",
  "在 Transformer 里，我们通常把这个过程拆成 Query、Key 和 Value 三组向量。",
  "如果训练样本比较少，就要特别关注过拟合，优先用验证集观察模型是否真的泛化。",
  "课后大家可以把这段录音导出成 Markdown，再同步到 Obsidian 复习。",
].map((text, index) => ({
  id: segmentIds[index],
  transcriptJobId: jobId,
  idx: index,
  startMs: index * 42_000,
  endMs: index * 42_000 + 38_000,
  originalText: text,
  editedText: index === 2 ? "在 Transformer 里，我们通常把注意力过程拆成 Query、Key 和 Value 三组向量。" : null,
  edited: index === 2,
  isMarked: index === 1,
  reviewerNote: index === 1 ? "可作为复习重点" : null,
  speakerId: "S1",
  updatedAt: now,
}));

const summaryResult = {
  overview: "本讲从监督学习回顾切入，解释注意力机制如何在序列中选择相关上下文，并结合 Transformer 的 Query、Key、Value 结构说明实现方式。后半段提醒小样本训练时要关注过拟合，并建议把整理稿同步到 Obsidian 复习。",
  chapters: job.chapters,
  keyPoints: ["注意力机制用于动态选择上下文", "Query、Key、Value 是 Transformer 注意力计算的核心结构", "小样本训练要用验证集检查泛化"],
  actionItems: ["补充课程术语到项目词库", "导出 Markdown 作为复习笔记"],
  terms: [
    { term: "注意力机制", explanation: "让模型根据当前位置动态选择相关上下文的信息聚合方式。" },
    { term: "Transformer", explanation: "以自注意力为核心的神经网络结构。" },
  ],
};

const revisions = [
  {
    id: summaryRevisionId,
    jobId,
    scope: "full",
    mode: "summary",
    targetSegmentId: null,
    status: "succeeded",
    provider: "volcengine",
    model: "doubao-seed-1-6-251015",
    llmProfileId,
    llmProfileLabel: "默认豆包",
    diff: [],
    contentJson: summaryResult,
    resultJson: summaryResult,
    hallucinationSegments: [],
    progressPercent: 100,
    progressStep: "done",
    tokensUsed: 2400,
    estimatedCost: 0.03,
    finalCost: 0.03,
    errorMessage: null,
    createdAt: "2026-06-04T07:50:00.000Z",
    finishedAt: "2026-06-04T07:51:00.000Z",
  },
  {
    id: polishedRevisionId,
    jobId,
    scope: "full",
    mode: "polished",
    targetSegmentId: null,
    status: "succeeded",
    provider: "volcengine",
    model: "doubao-seed-1-6-251015",
    llmProfileId,
    llmProfileLabel: "默认豆包",
    diff: [
      {
        segmentId: segmentIds[0],
        originalText: segments[0].originalText,
        revisedText: "上节课我们讲完了监督学习的基本流程，今天开始学习注意力机制。",
        accepted: null,
        kind: "revision",
        note: null,
      },
    ],
    contentJson: null,
    resultJson: null,
    hallucinationSegments: [],
    progressPercent: 100,
    progressStep: "done",
    tokensUsed: 1800,
    estimatedCost: 0.02,
    finalCost: 0.02,
    errorMessage: null,
    createdAt: "2026-06-04T07:49:00.000Z",
    finishedAt: "2026-06-04T07:50:00.000Z",
  },
  {
    id: doubtRevisionId,
    jobId,
    scope: "full",
    mode: "doubts",
    targetSegmentId: null,
    status: "succeeded",
    provider: "volcengine",
    model: "doubao-seed-1-6-251015",
    llmProfileId,
    llmProfileLabel: "默认豆包",
    diff: [
      {
        segmentId: segmentIds[2],
        originalText: segments[2].originalText,
        revisedText: "Query、Key、Value",
        accepted: null,
        kind: "question",
        note: "英文缩写建议加入专业词库。",
      },
    ],
    contentJson: null,
    resultJson: null,
    hallucinationSegments: [],
    progressPercent: 100,
    progressStep: "done",
    tokensUsed: 900,
    estimatedCost: 0.01,
    finalCost: 0.01,
    errorMessage: null,
    createdAt: "2026-06-04T07:48:00.000Z",
    finishedAt: "2026-06-04T07:49:00.000Z",
  },
];

async function main() {
  await mkdir(outputDir, { recursive: true });
  const server = await ensureWebServer();
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    page.on("console", (message) => {
      if (message.type() === "error") {
        console.warn(`[browser] ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => console.warn(`[pageerror] ${error.message}`));

    await page.addInitScript(() => {
      window.localStorage.setItem("language", "zh-CN");
      window.localStorage.setItem("displayMode", "standard");
      window.localStorage.setItem("workbench.reviewQueueOpen", "true");
      window.localStorage.setItem("workbench.playerDetailsOpen", "true");
    });
    await mockApi(page);

    await capture(page, "/app/settings#asr-basic", "settings.png", "豆包语音识别 · 必填", async () => {
      await page.locator("#asr-basic").scrollIntoViewIfNeeded();
    });
    await capture(page, `/app/projects/${projectId}`, "project-detail.png", "媒体文件");
    await capture(page, `/app/jobs/${jobId}`, "workbench.png", "全文总结");
  } finally {
    await browser.close();
    if (server) {
      stopServer(server);
    }
  }
}

async function ensureWebServer() {
  if (await isExpectedServerReady(baseUrl)) {
    console.log(`Using existing web server at ${baseUrl}`);
    return null;
  }

  const port = await findOpenPort(58173);
  baseUrl = `http://127.0.0.1:${port}`;
  const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const child = spawn(command, ["--filter", "@local-stt/web", "exec", "vite", "--host", "127.0.0.1", "--port", String(port)], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "pipe",
    shell: process.platform === "win32",
  });
  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));

  await waitForServer(child);
  return child;
}

async function isExpectedServerReady(url: string) {
  try {
    const response = await fetch(url);
    const html = await response.text();
    return response.ok && html.includes("<title>录音转写工作台</title>");
  } catch {
    return false;
  }
}

async function waitForServer(child: ChildProcessWithoutNullStreams) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 60_000) {
    if (child.exitCode !== null) {
      throw new Error(`Web server exited early with code ${child.exitCode}`);
    }
    if (await isExpectedServerReady(baseUrl)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${baseUrl}`);
}

async function findOpenPort(startPort: number) {
  for (let port = startPort; port < startPort + 100; port += 1) {
    if (await canListen(port)) {
      return port;
    }
  }
  throw new Error(`No open port found from ${startPort} to ${startPort + 99}`);
}

function canListen(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

function stopServer(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode !== null) {
    return;
  }
  if (process.platform === "win32" && child.pid) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  child.kill();
}

async function capture(page: Page, path: string, filename: string, readyText: string, beforeShot?: () => Promise<void>) {
  await page.goto(`${baseUrl}${path}`, { waitUntil: "networkidle" });
  await page.addStyleTag({
    content: "*, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }",
  });
  await page.getByText(readyText).first().waitFor({ state: "visible", timeout: 10_000 });
  if (beforeShot) {
    await beforeShot();
  }
  await page.waitForTimeout(500);
  const outputPath = join(outputDir, filename);
  await page.screenshot({ path: outputPath });
  console.log(`Captured ${outputPath}`);
}

async function mockApi(page: Page) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path === `/api/media/${mediaId}/file`) {
      await route.fulfill({ status: 200, contentType: "audio/wav", body: createSilentWav() });
      return;
    }

    const json = responseFor(path, request.method(), url);
    if (json !== undefined) {
      await route.fulfill({ json });
      return;
    }

    await route.fulfill({ status: 404, json: { error: `未 mock 的接口：${path}` } });
  });
}

function responseFor(path: string, method: string, url: URL) {
  if (path === "/api/health") {
    return {
      ok: true,
      service: "api",
      message: "ready",
      timestamp: now,
      version: "1.0.0",
      db: "ok",
      ffmpegAvailable: true,
      ytDlpAvailable: true,
      ytDlpVersion: "2026.05.30",
      asrConfigured: true,
      tosConfigured: true,
    };
  }

  if (path === "/api/settings" && method === "GET") {
    return { settings };
  }
  if (path.startsWith("/api/settings/test-")) {
    return { ok: true, message: "测试成功：演示后端已响应" };
  }
  if (path === "/api/settings/openai-oauth/status") {
    return { success: true, data: { connected: false, account_id: null } };
  }
  if (path === "/api/metrics") {
    return {
      database: { projects: 1, mediaFiles: 1, transcriptJobs: 1, segments: 5 },
      disk: { totalBytes: 48_200_000, byDirectory: { projects: 48_200_000 } },
      jobs: { total: 1, pending: 0, running: 0, succeeded: 1, failed: 0 },
      recent7Days: [{ date: "2026-06-04", transcriptionCount: 1, totalDurationSec: 1845, totalSegments: 5 }],
      system: {
        nodeVersion: "v20.18.1",
        platform: "win32",
        arch: "x64",
        uptimeSec: 3600,
        memory: { rss: 120_000_000, heapUsed: 64_000_000, heapTotal: 90_000_000 },
        dataDir: "data",
      },
    };
  }
  if (path === "/api/error-reports") {
    return { items: [] };
  }

  if (path === "/api/projects") {
    return [
      {
        ...project,
        mediaCount: 1,
        latestMediaId: mediaId,
        latestMediaName: media.originalName,
        latestMediaStatus: "converted",
        latestDurationSec: media.durationSec,
        latestJobId: jobId,
        latestJobStatus: "succeeded",
        latestJobUpdatedAt: now,
        latestSummaryOverview: summaryResult.overview,
        segmentCount: segments.length,
        editedSegmentCount: 1,
        transcriptJobCount: 1,
        revisionCount: revisions.length,
      },
    ];
  }
  if (path === "/api/projects/recent-jobs") {
    return [
      {
        id: jobId,
        projectId,
        projectName: project.name,
        mediaFileId: mediaId,
        mediaName: media.originalName,
        status: "succeeded",
        transport: "standard",
        provider: "volcengine",
        durationSec: media.durationSec,
        updatedAt: now,
        createdAt: job.createdAt,
      },
    ];
  }
  if (path === `/api/projects/${projectId}`) {
    return { ...project, mediaFiles: [media] };
  }
  if (path === `/api/media/${mediaId}`) {
    return media;
  }

  if (path === "/api/dictionaries") {
    const kind = url.searchParams.get("kind");
    return kind ? dictionaries.filter((dictionary) => dictionary.kind === kind) : dictionaries;
  }
  if (path === `/api/projects/${projectId}/dictionaries`) {
    return dictionaries;
  }
  if (path === `/api/projects/${projectId}/terms`) {
    return { items: projectTerms, total: projectTerms.length, page: 1, size: Number(url.searchParams.get("size") ?? 100) };
  }
  if (path === `/api/projects/${projectId}/hotwords/preview`) {
    return {
      projectId,
      generatedAt: now,
      snapshot: hotwordSnapshot,
      groups: [
        { source: "project_term", label: "项目术语", includedCount: 1, suggestedCount: 1, rejectedCount: 0, disabledCount: 0, filteredCount: 0, totalCount: 2 },
        { source: "selected_dictionary", label: "参考词库", includedCount: 1, suggestedCount: 0, rejectedCount: 0, disabledCount: 0, filteredCount: 0, totalCount: 1 },
        { source: "reference_material", label: "参考资料", includedCount: 1, suggestedCount: 1, rejectedCount: 0, disabledCount: 0, filteredCount: 0, totalCount: 2 },
        { source: "common_dictionary", label: "通用词库", includedCount: 1, suggestedCount: 0, rejectedCount: 0, disabledCount: 0, filteredCount: 1, totalCount: 2 },
      ],
    };
  }
  if (path === "/api/reference-materials" || path === `/api/projects/${projectId}/references`) {
    return [referenceMaterial];
  }
  if (path === `/api/projects/${projectId}/assets`) {
    return [projectAsset];
  }

  if (path === `/api/jobs/${jobId}`) {
    return job;
  }
  if (path === `/api/jobs/${jobId}/segments`) {
    return segments;
  }
  if (path === `/api/jobs/${jobId}/revisions`) {
    return revisions;
  }
  if (path === `/api/jobs/${jobId}/frequent-terms`) {
    return {
      items: [
        {
          term: "注意力机制",
          count: 3,
          firstSegmentId: segmentIds[1],
          firstSegmentIdx: 1,
          category: "domain_term",
          reason: "课程核心术语",
          occurrences: [
            { segmentId: segmentIds[1], segmentIdx: 1, startMs: 42_000, termStart: 0, termEnd: 5, context: segments[1].originalText },
            { segmentId: segmentIds[2], segmentIdx: 2, startMs: 84_000, termStart: 18, termEnd: 23, context: segments[2].originalText },
          ],
        },
      ],
      classifiedBy: "fallback",
      model: null,
      candidateCount: 8,
      filteredCount: 2,
    };
  }

  if (path === "/api/llm-profiles") {
    return [
      {
        id: llmProfileId,
        name: "默认豆包",
        providerKind: "volcengine",
        endpoint: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
        model: "doubao-seed-1-6-251015",
        thinkingEnabled: false,
        hasApiKey: true,
        apiKeyPreview: "****demo",
        isDefault: true,
        notes: "演示配置",
        lastTestedAt: now,
        lastTestOk: true,
        lastTestMessage: "连接正常",
        createdAt: now,
        updatedAt: now,
      },
    ];
  }
  if (path === "/api/prompt-templates") {
    return [];
  }
  if (path === "/api/obsidian/config") {
    return {
      id: "default",
      vaultPath: "C:/Users/Admin/Documents/Obsidian",
      subfolder: "听课记",
      autoSyncEnabled: true,
      syncOptions: { includeOriginal: true, includeAiDraft: true, includeSummary: true, includeHighlights: true, appendDailyNote: false },
      createdAt: now,
      updatedAt: now,
    };
  }
  if (path === "/api/batch-jobs") {
    return [];
  }
  if (path === "/api/trash") {
    return { projects: [], mediaFiles: [], total: 0 };
  }

  return undefined;
}

function createSilentWav() {
  const sampleRate = 8000;
  const seconds = 1;
  const dataSize = sampleRate * seconds * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
