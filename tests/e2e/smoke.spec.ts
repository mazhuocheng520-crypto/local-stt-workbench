import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const now = new Date("2026-05-27T08:00:00.000Z").toISOString();
const appPackageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version?: string };
const appVersion = appPackageJson.version ?? "0.0.0";
const disclosureProjectId = "11111111-1111-4111-8111-111111111111";
const disclosureMediaId = "22222222-2222-4222-8222-222222222222";
const disclosureJobId = "33333333-3333-4333-8333-333333333333";
const disclosureSegmentId = "44444444-4444-4444-8444-444444444444";
const disclosureProfileId = "55555555-5555-4555-8555-555555555555";
const obsidianConfigId = "66666666-6666-4666-8666-666666666666";

async function mockWorkbenchApi(page: Page) {
  const trashProject = {
    id: "trash-project-1",
    name: "误删课程项目",
    description: "回收站安全交互测试",
    projectType: "课程",
    speaker: "王老师",
    createdAt: now,
    updatedAt: now,
    deletedAt: now,
    mediaCount: 2,
  };
  const deletedTrashProjectIds = new Set<string>();
  let mediaUploadAttempts = 0;
  const disclosureJob = {
    id: disclosureJobId,
    mediaFileId: disclosureMediaId,
    projectId: disclosureProjectId,
    projectName: "披露测试项目",
    mediaName: "外部服务说明测试.mp3",
    provider: "volcengine",
    providerTaskId: "mock-task",
    transport: "standard",
    status: "succeeded",
    errorMessage: null,
    progressPercent: 100,
    progressMessage: "已完成",
    startedAt: now,
    finishedAt: now,
    rawResultJson: null,
    createdAt: now,
    updatedAt: now,
    durationSec: 120,
    audioSizeBytes: 4096,
    hotwordCount: 0,
    chapters: [],
  };
  const disclosureMedia = {
    id: disclosureMediaId,
    projectId: disclosureProjectId,
    originalName: "外部服务说明测试.mp3",
    originalPath: "data/projects/disclosure/source.mp3",
    sourceUrl: null,
    audioPath: "data/projects/disclosure/audio.mp3",
    audioSizeBytes: 4096,
    mimeType: "audio/mpeg",
    sizeBytes: 8192,
    durationSec: 120,
    summaryJson: null,
    status: "converted",
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
    latestJob: null,
  };
  const emptyProjectTerms = { items: [], total: 0, page: 1, size: 1000 };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path === "/api/health") {
      await route.fulfill({
        json: {
          ok: true,
          service: "api",
          message: "ready",
          timestamp: now,
          version: appVersion,
          db: "ok",
          ffmpegAvailable: true,
          asrConfigured: false,
          tosConfigured: false,
        },
      });
      return;
    }

    if (path === `/api/projects/${disclosureProjectId}`) {
      await route.fulfill({
        json: {
          id: disclosureProjectId,
          name: "披露测试项目",
          description: "用于检查外部服务、费用和隐私披露",
          projectType: "课程",
          speaker: "王老师",
          createdAt: now,
          updatedAt: now,
          mediaFiles: [disclosureMedia],
        },
      });
      return;
    }

    if (path === `/api/media/${disclosureMediaId}`) {
      await route.fulfill({ json: disclosureMedia });
      return;
    }

    if (path === `/api/projects/${disclosureProjectId}/media` && request.method() === "POST") {
      mediaUploadAttempts += 1;
      if (mediaUploadAttempts === 2) {
        await route.fulfill({ status: 500, json: { error: { message: "模拟上传失败" } } });
        return;
      }

      const uploadIdSuffix = String(mediaUploadAttempts).padStart(12, "0");
      await route.fulfill({
        json: {
          id: `77777777-7777-4777-8777-${uploadIdSuffix}`,
          projectId: disclosureProjectId,
          originalName: `mock-upload-${mediaUploadAttempts}.mp3`,
          originalPath: `data/projects/disclosure/mock-upload-${mediaUploadAttempts}.mp3`,
          sourceUrl: null,
          audioPath: `data/projects/disclosure/mock-upload-${mediaUploadAttempts}.mp3`,
          audioSizeBytes: 1024,
          mimeType: "audio/mpeg",
          sizeBytes: 1024,
          durationSec: 12,
          summaryJson: null,
          status: "converted",
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
          latestJob: null,
        },
      });
      return;
    }

    if (path === `/api/jobs/${disclosureJobId}`) {
      await route.fulfill({ json: disclosureJob });
      return;
    }

    if (path === `/api/jobs/${disclosureJobId}/segments`) {
      await route.fulfill({
        json: [
          {
            id: disclosureSegmentId,
            transcriptJobId: disclosureJobId,
            idx: 0,
            startMs: 0,
            endMs: 3000,
            originalText: "这是一段用于检查 AI 整理披露的逐字稿。",
            editedText: null,
            edited: false,
            isMarked: false,
            reviewerNote: null,
            speakerId: null,
            updatedAt: now,
          },
        ],
      });
      return;
    }

    if (path === `/api/jobs/${disclosureJobId}/revisions`) {
      await route.fulfill({
        json: [
          {
            id: "77777777-7777-4777-8777-000000000101",
            jobId: disclosureJobId,
            scope: "full",
            mode: "doubts",
            targetSegmentId: null,
            status: "succeeded",
            provider: "openai",
            model: "gpt-4o-mini",
            llmProfileId: disclosureProfileId,
            llmProfileLabel: "Mock OpenAI",
            diff: [],
            contentJson: null,
            resultJson: null,
            hallucinationSegments: [],
            progressPercent: 100,
            progressStep: null,
            progressDetail: null,
            estimatedRemainingSeconds: null,
            partialFailureCount: 0,
            batches: [],
            cancelledAt: null,
            tokensUsed: 0,
            estimatedCost: null,
            finalCost: null,
            errorMessage: null,
            createdAt: now,
            finishedAt: now,
          },
        ],
      });
      return;
    }

    if (path === `/api/jobs/${disclosureJobId}/revisions/estimate`) {
      await route.fulfill({
        json: {
          model: "gpt-4o-mini",
          provider: "openai",
          llmProfileId: disclosureProfileId,
          llmProfileLabel: "Mock OpenAI",
          mode: request.postDataJSON().mode ?? "polished",
          inputTokens: 120,
          outputTokens: 60,
          totalTokens: 180,
          estimatedCost: 0.18,
          estimatedCostLow: 0.12,
          estimatedCostHigh: 0.24,
          estimatedCostCurrency: "CNY",
          pricingSource: "fallback",
          pricingNote: "mock estimate",
          segmentCount: 1,
        },
      });
      return;
    }

    if (
      path === `/api/projects/${disclosureProjectId}/dictionaries` ||
      path === `/api/projects/${disclosureProjectId}/references` ||
      path === `/api/projects/${disclosureProjectId}/assets` ||
      path === "/api/reference-materials"
    ) {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === `/api/projects/${disclosureProjectId}/terms`) {
      await route.fulfill({ json: emptyProjectTerms });
      return;
    }

    if (path === `/api/projects/${disclosureProjectId}/hotwords/preview`) {
      await route.fulfill({
        json: {
          projectId: disclosureProjectId,
          generatedAt: now,
          snapshot: { version: 1, generatedAt: now, includedCount: 0, filteredCount: 0, clippedCount: 0, items: [] },
          groups: [],
        },
      });
      return;
    }

    if (path === `/api/jobs/${disclosureJobId}/pending-actions`) {
      await route.fulfill({ json: { items: [] } });
      return;
    }

    if (path === `/api/jobs/${disclosureJobId}/frequent-terms`) {
      await route.fulfill({ json: { items: [], classifiedBy: "fallback", model: null, candidateCount: 0, filteredCount: 0 } });
      return;
    }

    if (path === "/api/dictionaries") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === "/api/llm-profiles") {
      await route.fulfill({
        json: [
          {
            id: disclosureProfileId,
            name: "Mock OpenAI",
            providerKind: "openai",
            endpoint: "https://api.openai.com/v1/chat/completions",
            model: "gpt-4o-mini",
            thinkingEnabled: false,
            hasApiKey: true,
            apiKeyPreview: "sk-...mock",
            isDefault: true,
            notes: null,
            lastTestedAt: now,
            lastTestOk: true,
            lastTestMessage: "ok",
            createdAt: now,
            updatedAt: now,
          },
        ],
      });
      return;
    }

    if (path === "/api/obsidian/config") {
      await route.fulfill({
        json: {
          id: obsidianConfigId,
          vaultPath: "",
          subfolder: "",
          autoSyncEnabled: false,
          syncOptions: {
            includeTranscript: true,
            includeSummary: true,
            includeAiDraft: true,
            includeHighlights: true,
          },
          createdAt: now,
          updatedAt: now,
        },
      });
      return;
    }

    if (path === "/api/projects" || path === "/api/projects/recent-jobs" || path === "/api/batch-jobs" || path === "/api/prompt-templates") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === "/api/trash") {
      const projects = deletedTrashProjectIds.has(trashProject.id) ? [] : [trashProject];
      await route.fulfill({ json: { projects, mediaFiles: [], total: projects.length } });
      return;
    }

    if (path === `/api/trash/projects/${trashProject.id}` && request.method() === "DELETE") {
      deletedTrashProjectIds.add(trashProject.id);
      await route.fulfill({ status: 204 });
      return;
    }

    if (path === "/api/settings" && request.method() === "GET") {
      await route.fulfill({
        json: {
          settings: {
            "llm.active": "volcengine",
            "volcengine.llm.apiKey": "",
            "volcengine.asr.appKey": "",
            "volcengine.asr.accessKey": "",
            "volcengine.asr.resourceId": "",
            "volcengine.tos.accessKey": "",
            "volcengine.tos.secretKey": "",
            "volcengine.tos.bucket": "",
          },
        },
      });
      return;
    }

    if (path === "/api/settings" && request.method() === "PUT") {
      const body = request.postDataJSON() as { settings?: Record<string, string> };
      await route.fulfill({ json: { settings: body.settings ?? {} } });
      return;
    }

    if (path === "/api/settings/test-asr" || path === "/api/settings/test-tos" || path === "/api/settings/test-llm") {
      await route.fulfill({ json: { ok: true, message: "测试成功：mock 后端已响应" } });
      return;
    }

    if (path === "/api/settings/openai-oauth/status") {
      await route.fulfill({ json: { success: true, data: { connected: false, account_id: null } } });
      return;
    }

    if (path === "/api/error-reports") {
      await route.fulfill({ json: { items: [], total: 0 } });
      return;
    }

    if (path === "/api/metrics") {
      await route.fulfill({
        json: {
          database: { projects: 0, mediaFiles: 0, transcriptJobs: 0, segments: 0 },
          disk: { totalBytes: 0, byDirectory: {} },
          jobs: { total: 0, pending: 0, running: 0, succeeded: 0, failed: 0 },
          recent7Days: [],
          system: {
            nodeVersion: "v20.18.1",
            platform: "win32",
            arch: "x64",
            uptimeSec: 60,
            memory: { rss: 100, heapUsed: 50, heapTotal: 80 },
            dataDir: "data",
          },
        },
      });
      return;
    }

    await route.fulfill({ status: 404, json: { error: `未 mock 的接口：${path}` } });
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("language", "zh-CN");
  });
  await mockWorkbenchApi(page);
});

test("smoke 1: 首页进入工作区后能看到项目列表", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("body")).toContainText(/听课记|工作台|转写/);

  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "项目", exact: true })).toBeVisible();
  const firstRunHeading = page.getByRole("heading", { name: "欢迎使用听课记" });
  await expect(firstRunHeading).toBeVisible();
  await expect(page.getByText("第一次使用 · 0/4")).toBeVisible();
  await expect(page.getByRole("link", { name: "去设置" })).toBeVisible();
  await expect(page.getByRole("button", { name: "暂时隐藏" })).toBeVisible();
  await expect(page.getByRole("link", { name: /新建项目|先新建项目/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /回收站/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "支持诊断" })).toBeVisible();

  await page.getByRole("button", { name: /快速搜索/ }).click();
  await expect(page.getByRole("button", { name: /打开首次配置/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /打开支持诊断/ })).toBeVisible();
  await page.getByRole("button", { name: /打开首次配置/ }).click();
  await expect(page).toHaveURL(/\/app#setup$/);
  await expect(firstRunHeading).toBeInViewport();

  await page.getByRole("button", { name: /快速搜索/ }).click();
  await page.getByRole("button", { name: /打开支持诊断/ }).click();
  await expect(page).toHaveURL(/\/app\/settings#errors$/);
  const recentErrorsHeading = page.getByRole("heading", { name: "最近错误" });
  await expect(recentErrorsHeading).toBeVisible();
  await expect(recentErrorsHeading).toBeInViewport();
});

test("smoke 2: 设置页填写 mock 凭证后能测试连接", async ({ page }) => {
  await page.goto("/app/settings");

  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await expect(page.getByText(appVersion)).toBeVisible();
  await expect(page.getByRole("button", { name: "下载诊断包" })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载诊断包" }).click();
  const diagnosticDownload = await downloadPromise;
  expect(diagnosticDownload.suggestedFilename()).toMatch(/^tingke-diagnostics-[\dT-]+\.txt$/);

  await page.locator('input[type="password"]').first().fill("mock-api-key");
  await page.getByRole("button", { name: /测试连接|Test connection/ }).first().click();

  await expect(page.getByText("测试成功：mock 后端已响应").first()).toBeVisible();
});

test("smoke 3: 设置页未保存离开使用应用内确认弹窗", async ({ page }) => {
  await page.goto("/app/settings");

  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await page.locator('input[type="password"]').first().fill("dirty-api-key");
  await page.getByRole("link", { name: "记忆中心" }).click();

  await expect(page.getByText("离开设置页？")).toBeVisible();
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);

  await page.getByRole("link", { name: "记忆中心" }).click();
  await page.getByRole("button", { name: "离开" }).click();
  await expect(page).toHaveURL(/\/app\/dictionaries$/);
});

test("smoke 4: 回收站永久删除需要输入完整名称", async ({ page }) => {
  await page.goto("/app/trash");

  await expect(page.getByRole("heading", { name: "回收站" })).toBeVisible();
  await expect(page.getByText("误删课程项目")).toBeVisible();
  await page.getByRole("button", { name: "永久删除" }).click();

  const confirmButton = page.getByRole("button", { name: "永久删除" }).last();
  await expect(page.getByText("请输入下方完整名称后再确认")).toBeVisible();
  await expect(confirmButton).toBeDisabled();

  await page.getByLabel("输入完整名称").fill("误删课程");
  await expect(confirmButton).toBeDisabled();

  await page.getByLabel("输入完整名称").fill("误删课程项目");
  await expect(confirmButton).toBeEnabled();
  await confirmButton.click();

  await expect(page.getByText("项目已永久删除")).toBeVisible();
  await expect(page.getByText("误删课程项目")).not.toBeVisible();
});

test("smoke 5: 项目详情页在上传和转写入口展示外部服务披露", async ({ page }) => {
  await page.goto(`/app/projects/${disclosureProjectId}`);

  await expect(page.getByText("上传和链接导入会牵涉外部服务")).toBeVisible();
  await expect(page.getByText(/URL 导入会用 yt-dlp/)).toBeVisible();
  await expect(page.getByText(/音频会上传到已配置的云盘和语音识别服务/)).toBeVisible();
  await expect(page.getByText("开始转写前请确认外部调用")).toBeVisible();
  await expect(page.getByText(/服务商可能按音频时长或调用量计费/)).toBeVisible();
});

test("smoke 6: 工作台在 AI 整理入口展示发送内容和费用披露", async ({ page }) => {
  await page.goto(`/app/jobs/${disclosureJobId}`);

  await expect(page.getByTestId("workbench-stage-revision")).toBeVisible();
  await expect(page.locator(`a[href="/app/jobs/${disclosureJobId}/legacy"]`)).toBeVisible();
  await page.getByTestId("workbench-stage-revision").click();
  await expect(page.getByTestId("revision-start")).toBeEnabled();
  await page.getByTestId("revision-start").click();
  await expect(page.getByText(/预计花费：/)).toBeVisible();
  await expect(page.getByTestId("revision-estimate-confirm")).toBeVisible();
  await page.getByRole("button", { name: "取消" }).click();

  await page.getByTestId("workbench-stage-export").click();
  const obsidianSetupLink = page.getByRole("link", { name: "配置 Obsidian 后同步" });
  await expect(obsidianSetupLink).toBeVisible();
  await obsidianSetupLink.click();
  await expect(page).toHaveURL(/\/app\/obsidian$/);
  await expect(page.getByRole("heading", { name: "本地笔记同步" })).toBeVisible();
});

test("smoke 7: 移动端工作台不横向溢出且滚动后播放器保持紧凑", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/jobs/${disclosureJobId}`);

  await expect(page.getByTestId("workbench-stage-proofread")).toBeVisible();
  await expect(page.getByRole("button", { name: /播放音频|暂停音频/ })).toBeVisible();
  const initialScrollWidth = await page.evaluate(() =>
    Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  );
  expect(initialScrollWidth).toBeLessThanOrEqual(390);

  await page.evaluate(() => window.scrollTo(0, 520));
  await page.waitForFunction(() => window.scrollY > 240);
  await expect(page.getByRole("button", { name: /播放音频|暂停音频/ })).toBeVisible();
  await page.getByTestId("workbench-stage-export").click();
  await expect(page.getByTestId("workbench-export")).toBeVisible();

  const scrolledWidth = await page.evaluate(() =>
    Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  );
  expect(scrolledWidth).toBeLessThanOrEqual(390);
});

test("smoke 8: 项目详情批量上传显示部分失败并可单项重试", async ({ page }) => {
  await page.goto(`/app/projects/${disclosureProjectId}`);

  await page.locator('input[type="file"]').setInputFiles([
    { name: "lesson-a.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("mock-audio-a") },
    { name: "lesson-b.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("mock-audio-b") },
  ]);

  await expect(page.getByText("上传队列")).toBeVisible();
  await expect(page.getByText("lesson-a.mp3")).toBeVisible();
  await expect(page.getByText("lesson-b.mp3")).toBeVisible();
  await expect(page.getByText("1/2 已完成")).toBeVisible();
  await expect(page.getByText("模拟上传失败")).toBeVisible();

  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByText("2/2 已完成")).toBeVisible();
  await expect(page.getByText("模拟上传失败")).not.toBeVisible();
});

test("smoke 9: 简单模式隐藏高级侧栏入口", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("displayMode", "simple");
  });

  await page.goto("/app");

  await expect(page.getByRole("link", { name: "新建项目", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "记忆中心" })).toBeVisible();
  await expect(page.getByRole("link", { name: "批处理任务" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "本地笔记同步" })).toHaveCount(0);
});
