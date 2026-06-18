import { expect, test, type Page } from "@playwright/test";

const now = "2026-06-17T08:00:00.000Z";
const projectId = "10000000-0000-4000-8000-000000000001";
const mediaId = "10000000-0000-4000-8000-000000000002";
const jobId = "10000000-0000-4000-8000-000000000003";
const segmentAId = "10000000-0000-4000-8000-000000000004";
const segmentBId = "10000000-0000-4000-8000-000000000005";
const revisionId = "10000000-0000-4000-8000-000000000006";
const doubtsRevisionId = "10000000-0000-4000-8000-000000000007";
const summaryRevisionId = "10000000-0000-4000-8000-000000000008";
const dictionaryId = "10000000-0000-4000-8000-000000000009";
const referenceId = "10000000-0000-4000-8000-000000000010";
const profileId = "10000000-0000-4000-8000-000000000011";
const consoleErrorsByPage = new WeakMap<Page, string[]>();

type RequestLog = {
  confirmBodies: unknown[];
  pendingActionBodies: unknown[];
  estimateBodies: unknown[];
  fullRevisionBodies: unknown[];
  segmentRevisionBodies: unknown[];
  applyRevisionIds: string[];
  exportBodies: unknown[];
};

test.beforeEach(async ({ page }) => {
  const consoleErrors: string[] = [];
  consoleErrorsByPage.set(page, consoleErrors);
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(error.message);
  });
});

test.afterEach(async ({ page }) => {
  expect(consoleErrorsByPage.get(page) ?? []).toEqual([]);
});

function segment(id: string, idx: number, text: string) {
  return {
    id,
    transcriptJobId: jobId,
    idx,
    startMs: idx * 3000,
    endMs: idx * 3000 + 2800,
    originalText: text,
    editedText: null,
    edited: false,
    isMarked: idx === 1,
    reviewerNote: null,
    speakerId: null,
    updatedAt: now,
  };
}

function revision(overrides: Record<string, unknown> = {}) {
  return {
    id: revisionId,
    jobId,
    scope: "full",
    mode: "polished",
    targetSegmentId: null,
    status: "succeeded",
    provider: "openai",
    model: "gpt-4o-mini",
    llmProfileId: profileId,
    llmProfileLabel: "Mock profile",
    diff: [
      {
        segmentId: segmentAId,
        originalText: "alpha raw term original",
        revisedText: "alpha clean term revised",
        accepted: null,
        kind: "revision",
        note: null,
      },
    ],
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
    tokensUsed: 18,
    estimatedCost: 0.01,
    finalCost: 0.02,
    errorMessage: null,
    createdAt: now,
    finishedAt: now,
    ...overrides,
  };
}

function createMockState(overrides: { empty?: boolean; withFrequentTerm?: boolean } = {}) {
  const logs: RequestLog = {
    confirmBodies: [],
    pendingActionBodies: [],
    estimateBodies: [],
    fullRevisionBodies: [],
    segmentRevisionBodies: [],
    applyRevisionIds: [],
    exportBodies: [],
  };
  const segments = overrides.empty ? [] : [segment(segmentAId, 0, "alpha raw term original"), segment(segmentBId, 1, "beta raw term original")];
  const frequentTerms = overrides.withFrequentTerm
    ? [
        {
          term: "raw term",
          count: 2,
          firstSegmentId: segmentAId,
          firstSegmentIdx: 0,
          category: "domain_term",
          reason: "mock",
          occurrences: [
            {
              segmentId: segmentAId,
              segmentIdx: 0,
              startMs: 0,
              termStart: 6,
              termEnd: 14,
              context: "alpha raw term original",
            },
          ],
        },
      ]
    : [];
  const revisions = overrides.empty
    ? []
    : [
        revision({
          id: doubtsRevisionId,
          mode: "doubts",
          diff: [],
          tokensUsed: 0,
          estimatedCost: null,
          finalCost: null,
        }),
        revision(),
        revision({
          id: summaryRevisionId,
          mode: "summary",
          diff: [],
          contentJson: {
            overview: "mock overview",
            chapters: [],
            keyPoints: ["point"],
            actionItems: ["todo"],
            terms: [{ term: "clean term", explanation: "mock term" }],
          },
        }),
      ];
  return { logs, segments, frequentTerms, revisions };
}

async function mockWorkbenchV2Api(page: Page, state = createMockState()) {
  await page.addInitScript(() => {
    window.localStorage.setItem("language", "zh-CN");
  });

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path === "/api/projects" || path === "/api/projects/recent-jobs" || path === "/api/batch-jobs") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === `/api/jobs/${jobId}`) {
      await route.fulfill({
        json: {
          id: jobId,
          mediaFileId: mediaId,
          projectId,
          projectName: "Workbench v2 project",
          mediaName: "workbench-v2.mp3",
          provider: "mock",
          providerTaskId: "task",
          transport: "standard",
          status: "succeeded",
          errorMessage: null,
          progressPercent: 100,
          progressMessage: "done",
          startedAt: now,
          finishedAt: now,
          rawResultJson: null,
          createdAt: now,
          updatedAt: now,
          durationSec: 7201,
          audioSizeBytes: 1024,
          hotwordCount: 1,
          hotwordSnapshot: {
            version: 1,
            generatedAt: now,
            includedCount: 1,
            filteredCount: 0,
            clippedCount: 0,
            items: [{ word: "clean term", source: "selected_dictionary", sourceLabel: "Mock dictionary", reviewStatus: "confirmed", confidence: 1 }],
          },
          chapters: [],
        },
      });
      return;
    }

    if (path === `/api/jobs/${jobId}/segments`) {
      await route.fulfill({ json: state.segments });
      return;
    }

    if (path === `/api/jobs/${jobId}/revisions`) {
      await route.fulfill({ json: state.revisions });
      return;
    }

    if (path === `/api/jobs/${jobId}/pending-actions`) {
      if (request.method() === "POST") {
        state.logs.pendingActionBodies.push(request.postDataJSON());
        await route.fulfill({ json: { ok: true } });
        return;
      }
      await route.fulfill({ json: { items: [] } });
      return;
    }

    if (path === `/api/jobs/${jobId}/pending-actions/confirm-to-dictionary`) {
      const body = request.postDataJSON();
      state.logs.confirmBodies.push(body);
      await route.fulfill({ json: { items: body.items, created: 1, updated: 0, skipped: 0, updatedSegments: [], replacementMisses: [] } });
      return;
    }

    if (path === `/api/jobs/${jobId}/frequent-terms`) {
      await route.fulfill({ json: { items: state.frequentTerms, classifiedBy: "fallback", model: null, candidateCount: state.frequentTerms.length, filteredCount: 0 } });
      return;
    }

    if (path === `/api/jobs/${jobId}/revisions/estimate`) {
      state.logs.estimateBodies.push(request.postDataJSON());
      await route.fulfill({
        json: {
          model: "gpt-4o-mini",
          provider: "openai",
          llmProfileId: profileId,
          llmProfileLabel: "Mock profile",
          mode: request.postDataJSON().mode ?? "polished",
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
          estimatedCost: 0.12,
          estimatedCostLow: 0.1,
          estimatedCostHigh: 0.2,
          estimatedCostCurrency: "CNY",
          pricingSource: "fallback",
          pricingNote: "mock",
          segmentCount: state.segments.length,
        },
      });
      return;
    }

    if (path === `/api/jobs/${jobId}/revisions/full`) {
      state.logs.fullRevisionBodies.push(request.postDataJSON());
      await route.fulfill({ json: revision({ id: "10000000-0000-4000-8000-000000000012", status: "running", finishedAt: null }) });
      return;
    }

    if (path === `/api/segments/${segmentAId}/revisions`) {
      state.logs.segmentRevisionBodies.push(request.postDataJSON());
      await route.fulfill({ json: revision({ id: "10000000-0000-4000-8000-000000000013", scope: "segment", targetSegmentId: segmentAId, status: "running", finishedAt: null }) });
      return;
    }

    if (path === `/api/revisions/${revisionId}/apply`) {
      state.logs.applyRevisionIds.push(revisionId);
      await route.fulfill({ json: { applied: 1 } });
      return;
    }

    if (path === `/api/jobs/${jobId}/export`) {
      state.logs.exportBodies.push(request.postDataJSON());
      await route.fulfill({
        body: "exported",
        headers: {
          "Content-Type": "text/markdown;charset=utf-8",
          "Content-Disposition": "attachment; filename=workbench-v2.md",
        },
      });
      return;
    }

    if (path === `/api/projects/${projectId}/terms`) {
      await route.fulfill({ json: { items: [], total: 0, page: 1, size: 1000 } });
      return;
    }

    if (path === `/api/projects/${projectId}/dictionaries`) {
      await route.fulfill({
        json: [{ id: dictionaryId, name: "Mock dictionary", scope: "project", kind: "professional", projectId, description: null, enabled: true, priority: 1, createdAt: now, updatedAt: now, entryCount: 2 }],
      });
      return;
    }

    if (path === `/api/projects/${projectId}/references`) {
      await route.fulfill({ json: [{ id: referenceId, name: "Mock reference", description: null, createdAt: now, updatedAt: now, fileCount: 1, termCount: 2 }] });
      return;
    }

    if (path === "/api/dictionaries") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === "/api/reference-materials") {
      await route.fulfill({ json: [{ id: referenceId, name: "Mock reference", description: null, createdAt: now, updatedAt: now, fileCount: 1, termCount: 2 }] });
      return;
    }

    if (path === "/api/llm-profiles") {
      await route.fulfill({
        json: [{ id: profileId, name: "Mock profile", providerKind: "openai", endpoint: "https://example.test", model: "gpt-4o-mini", thinkingEnabled: false, hasApiKey: true, apiKeyPreview: "sk-***", isDefault: true, notes: null, lastTestedAt: now, lastTestOk: true, lastTestMessage: "ok", createdAt: now, updatedAt: now }],
      });
      return;
    }

    if (path === "/api/obsidian/config") {
      await route.fulfill({ json: { id: "obsidian", vaultPath: "C:/Vault", subfolder: "Transcripts", autoSyncEnabled: false, syncOptions: { includeOriginal: true, includeAiDraft: true, includeSummary: true, includeHighlights: true, appendDailyNote: false }, createdAt: now, updatedAt: now } });
      return;
    }

    if (path === "/api/prompt-templates") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === `/api/media/${mediaId}/file`) {
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    await route.fulfill({ status: 404, json: { error: `unmocked ${request.method()} ${path}` } });
  });

  return state;
}

test("v2 renders stage rail, switches stages, and opens more menu panels", async ({ page }) => {
  await mockWorkbenchV2Api(page);
  await page.goto(`/app/jobs/${jobId}/v2`);

  for (const stage of ["proofread", "precheck", "revision", "summary", "export"]) {
    await expect(page.getByTestId(`workbench-stage-${stage}`)).toBeVisible();
  }

  await page.getByTestId("workbench-stage-revision").click();
  await expect(page.getByTestId("revision-start")).toBeVisible();
  await page.getByTestId("workbench-stage-export").click();
  await expect(page.getByTestId("workbench-export")).toBeVisible();

  await page.locator("header button").last().click();
  await page.getByTestId("more-hotword-snapshot").click();
  await expect(page.getByTestId("hotword-snapshot-panel")).toBeVisible();

  await page.locator("header button").last().click();
  await page.locator('[role="menuitem"]').nth(3).click();
  await expect(page.getByTestId("shortcuts-dialog")).toBeVisible();
});

test("v2 precheck confirms frequent terms with the correct request body", async ({ page }) => {
  const state = await mockWorkbenchV2Api(page, createMockState({ withFrequentTerm: true }));
  await page.goto(`/app/jobs/${jobId}/v2`);

  await page.getByTestId("workbench-stage-precheck").click();
  await page.getByTestId("precheck-tab-terms").click();
  await page.getByTestId(`precheck-confirm-term-${segmentAId}`).click();
  await expect.poll(() => state.logs.confirmBodies.length).toBe(1);
  expect(state.logs.confirmBodies[0]).toMatchObject({
    items: [{ term: "raw term", dictionaryId, segmentId: segmentAId, source: "frequent_term" }],
  });
});

test("v2 precheck ignores frequent terms with the correct request body", async ({ page }) => {
  const state = await mockWorkbenchV2Api(page, createMockState({ withFrequentTerm: true }));
  await page.goto(`/app/jobs/${jobId}/v2`);

  await page.getByTestId("workbench-stage-precheck").click();
  await page.getByTestId("precheck-tab-terms").click();
  await page.getByTestId(`precheck-ignore-term-${segmentAId}`).click();
  await expect.poll(() => state.logs.pendingActionBodies.length).toBe(1);
  expect(state.logs.pendingActionBodies[0]).toMatchObject({
    action: "ignore",
    term: "raw term",
    segmentId: segmentAId,
    source: "frequent_term",
  });
});

test("v2 gates paid revision, apply revision, segment revision, and export requests", async ({ page }) => {
  const state = await mockWorkbenchV2Api(page);
  await page.goto(`/app/jobs/${jobId}/v2`);

  await page.getByTestId("workbench-stage-revision").click();
  await page.getByTestId("revision-start").click();
  await expect.poll(() => state.logs.estimateBodies.length).toBe(1);
  expect(state.logs.fullRevisionBodies).toHaveLength(0);
  expect(state.logs.estimateBodies[0]).toMatchObject({ mode: "polished", dictionaryIds: [dictionaryId], referenceIds: [referenceId] });

  await page.getByTestId("revision-estimate-confirm").click();
  await expect.poll(() => state.logs.fullRevisionBodies.length).toBe(1);
  expect(state.logs.fullRevisionBodies[0]).toMatchObject({ mode: "polished", dictionaryIds: [dictionaryId], referenceIds: [referenceId] });

  await page.getByTestId("revision-apply").click();
  expect(state.logs.applyRevisionIds).toHaveLength(0);
  await page.getByTestId("simple-confirm-confirm").click();
  await expect.poll(() => state.logs.applyRevisionIds.length).toBe(1);

  await page.getByTestId("workbench-stage-proofread").click();
  await page.getByTestId(`segment-revise-${segmentAId}`).click();
  await page.getByRole("dialog").getByRole("button").first().click();
  await expect.poll(() => state.logs.segmentRevisionBodies.length).toBe(1);
  expect(state.logs.segmentRevisionBodies[0]).toMatchObject({ mode: "verbatim", profileId: null });

  await page.getByTestId("workbench-stage-revision").click();
  const draftDownload = page.waitForEvent("download");
  await page.getByTestId("revision-export-current").click();
  expect((await draftDownload).suggestedFilename()).toContain(".md");

  await page.getByTestId("workbench-stage-export").click();
  await page.getByTestId("workbench-export").click();
  await expect.poll(() => state.logs.exportBodies.length).toBe(1);
  expect(state.logs.exportBodies[0]).toMatchObject({ format: "md", options: { includeAiDraft: true, includeOriginalSegments: true } });
});

test("v2 blocks empty export and has no horizontal overflow on 390px", async ({ page }) => {
  const state = await mockWorkbenchV2Api(page, createMockState({ empty: true }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/jobs/${jobId}/v2`);

  await page.getByTestId("workbench-stage-export").click();
  await expect(page.getByTestId("workbench-export")).toBeDisabled();
  expect(state.logs.exportBodies).toHaveLength(0);

  const width = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  expect(width).toBeLessThanOrEqual(390);
});
