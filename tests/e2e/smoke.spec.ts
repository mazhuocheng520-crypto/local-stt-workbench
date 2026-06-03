import { expect, test, type Page } from "@playwright/test";

const now = new Date("2026-05-27T08:00:00.000Z").toISOString();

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
          version: "1.0.0",
          db: "ok",
          ffmpegAvailable: true,
          asrConfigured: false,
          tosConfigured: false,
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
  await expect(page.getByRole("link", { name: /新建项目|先新建项目/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /回收站/ })).toBeVisible();
});

test("smoke 2: 设置页填写 mock 凭证后能测试连接", async ({ page }) => {
  await page.goto("/app/settings");

  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await expect(page.getByText("1.0.0")).toBeVisible();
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
