import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(scriptDir, "../apps/web/src/fixtures/ai-self-check-fixture.json");
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:5173";

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    try {
      return await import("@playwright/test");
    } catch {
      console.error("未找到 Playwright。请先安装浏览器验收依赖，或在已装 Playwright 的环境里运行此脚本。");
      console.error("建议命令：pnpm add -D playwright");
      process.exit(2);
    }
  }
}

function json(body) {
  return {
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  };
}

function obsidianConfig() {
  return {
    id: "fixture",
    vaultPath: "",
    subfolder: "听课记",
    autoSyncEnabled: false,
    syncOptions: {
      includeOriginal: true,
      includeAiDraft: true,
      includeSummary: true,
      includeHighlights: true,
      appendDailyNote: false,
    },
    createdAt: "2026-05-27T01:00:00.000Z",
    updatedAt: "2026-05-27T01:00:00.000Z",
  };
}

function projectTerms() {
  return {
    items: [],
    page: 1,
    size: 1000,
    total: 0,
    totalPages: 0,
  };
}

async function fulfillApi(route) {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname;
  const jobId = fixture.job.id;
  const projectId = fixture.job.projectId;

  if (request.method() === "GET" && path === "/api/projects") {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "GET" && path === "/api/projects/recent-jobs") {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "GET" && path === "/api/batch-jobs") {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "GET" && path === `/api/jobs/${jobId}`) {
    await route.fulfill(json(fixture.job));
    return;
  }
  if (request.method() === "GET" && path === `/api/jobs/${jobId}/segments`) {
    await route.fulfill(json(fixture.segments));
    return;
  }
  if (request.method() === "GET" && path === `/api/jobs/${jobId}/revisions`) {
    await route.fulfill(json(fixture.revisions));
    return;
  }
  if (request.method() === "GET" && path === `/api/jobs/${jobId}/frequent-terms`) {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "GET" && path === `/api/jobs/${jobId}/highlights`) {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "POST" && path === `/api/jobs/${jobId}/pending-actions`) {
    await route.fulfill(json({ ok: true }));
    return;
  }
  if (request.method() === "GET" && path === `/api/projects/${projectId}/terms`) {
    await route.fulfill(json(projectTerms()));
    return;
  }
  if (request.method() === "GET" && path === "/api/dictionaries") {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "GET" && path === "/api/prompt-templates") {
    await route.fulfill(json([]));
    return;
  }
  if (request.method() === "GET" && path === "/api/obsidian/config") {
    await route.fulfill(json(obsidianConfig()));
    return;
  }

  await route.fulfill(json({}));
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

try {
  await page.route("**/api/**", fulfillApi);
  await page.goto(`${baseUrl}/app/jobs/${fixture.job.id}`, { waitUntil: "networkidle" });

  const targetText = fixture.revisions[0].diff[1].revisedText;
  await page.getByText(targetText, { exact: false }).waitFor({ timeout: 10000 });

  const buttonTexts = await page.locator("button").allTextContents();
  for (const required of ["接受", "拒绝", "重新生成"]) {
    if (!buttonTexts.some((text) => text.includes(required))) {
      throw new Error(`移动端没有看到「${required}」按钮`);
    }
  }

  console.log("AI 自检浏览器验收通过：移动端能看到高风险段落和接受/拒绝/重新生成按钮。");
} finally {
  await browser.close();
}
