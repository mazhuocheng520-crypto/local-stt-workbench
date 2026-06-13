import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type DbModule = typeof import("../src/db/client.js");
type SchemaModule = typeof import("../src/db/schema.js");

let app: FastifyInstance;
let tempDataDir: string;
let db: DbModule["db"];
let schema: SchemaModule;

const ids = {
  projectId: "",
  mediaId: "",
  jobId: "",
  segmentId: "",
  dictionaryId: "",
  entryId: "",
  termId: "",
  revisionId: "",
  correctionId: "",
};

describe("api routes", () => {
  beforeAll(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "local-stt-api-"));
    process.env.DATA_DIR = tempDataDir;

    const appModule = await import("../src/app.js");
    const dbModule = await import("../src/db/client.js");
    schema = await import("../src/db/schema.js");
    db = dbModule.db;
    app = await appModule.createApp({ cleanLogs: false, logger: false, requireLocalClientHeader: false, startPoller: false });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    delete process.env.DATA_DIR;
    await removeTempDataDir();
  });

  it("covers health, projects and settings happy paths", async () => {
    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ ok: true, service: "api", db: "ok" });

    const tauriHealth = await app.inject({
      method: "GET",
      url: "/api/health",
      headers: { origin: "http://tauri.localhost" },
    });
    expect(tauriHealth.statusCode).toBe(200);
    expect(tauriHealth.headers["access-control-allow-origin"]).toBe("http://tauri.localhost");

    const rejectedCrossSiteWrite = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { origin: "http://127.0.0.1:5173" },
      payload: {
        name: "should be blocked",
        description: "missing local client header",
        projectType: "test",
        speaker: "test",
      },
    });
    expect(rejectedCrossSiteWrite.statusCode).toBe(403);

    const createProject = await app.inject({
      method: "POST",
      url: "/api/projects",
      payload: {
        name: "集成测试项目",
        description: "用于 API 集成测试",
        projectType: "课程",
        speaker: "测试讲师",
      },
    });
    expect(createProject.statusCode).toBe(201);
    ids.projectId = createProject.json<{ id: string }>().id;
    expect(ids.projectId).toMatch(/^[0-9a-f-]{36}$/);

    const listProjects = await app.inject({ method: "GET", url: "/api/projects" });
    expect(listProjects.statusCode).toBe(200);
    expect(listProjects.json<Array<{ id: string }>>()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: ids.projectId })])
    );

    const pagedProjects = await app.inject({ method: "GET", url: "/api/projects?limit=1&offset=0" });
    expect(pagedProjects.statusCode).toBe(200);
    expect(pagedProjects.json<Array<{ id: string }>>()).toHaveLength(1);

    const getProject = await app.inject({ method: "GET", url: `/api/projects/${ids.projectId}` });
    expect(getProject.statusCode).toBe(200);
    expect(getProject.json()).toMatchObject({ id: ids.projectId, name: "集成测试项目" });

    const settings = await app.inject({ method: "GET", url: "/api/settings" });
    expect(settings.statusCode).toBe(200);
    expect(settings.json()).toHaveProperty("settings");

    const openaiOAuthStatus = await app.inject({ method: "GET", url: "/api/settings/openai-oauth/status" });
    expect(openaiOAuthStatus.statusCode).toBe(200);
    expect(openaiOAuthStatus.json()).toMatchObject({ success: true, data: { connected: false, account_id: null } });

    const updateSettings = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { settings: { activeTranscriptProvider: "volcengine" } },
    });
    expect(updateSettings.statusCode).toBe(200);
    expect(updateSettings.json()).toMatchObject({ settings: { "provider.active": "volcengine" } });
  });

  it("returns route validation errors consistently", async () => {
    const invalidProject = await app.inject({ method: "GET", url: "/api/projects/not-a-uuid" });
    expect(invalidProject.statusCode).toBe(400);
    expect(invalidProject.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });

    const missingProject = await app.inject({ method: "GET", url: `/api/projects/${randomUUID()}` });
    expect(missingProject.statusCode).toBe(404);

    const invalidProjectsQuery = await app.inject({ method: "GET", url: "/api/projects?limit=501" });
    expect(invalidProjectsQuery.statusCode).toBe(400);
    expect(invalidProjectsQuery.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });

    const invalidSettings = await app.inject({ method: "PUT", url: "/api/settings", payload: {} });
    expect(invalidSettings.statusCode).toBe(400);

    const unknownSetting = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { settings: { "unknown.setting": "value" } },
    });
    expect(unknownSetting.statusCode).toBe(400);
    expect(unknownSetting.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });

    const unsupportedTranscriptProvider = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { settings: { "provider.active": "xunfei" } },
    });
    expect(unsupportedTranscriptProvider.statusCode).toBe(400);
    expect(unsupportedTranscriptProvider.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
  });

  it("covers llm profile CRUD, default protection and connection test route", async () => {
    const createKimi = await app.inject({
      method: "POST",
      url: "/api/llm-profiles",
      payload: {
        name: "Kimi 长稿",
        providerKind: "kimi",
        apiKey: "kimi-secret",
        model: "moonshot-v1-128k",
        isDefault: true,
      },
    });
    expect(createKimi.statusCode).toBe(201);
    const kimiProfile = createKimi.json<{ id: string; apiKeyPreview: string; isDefault: boolean }>();
    expect(kimiProfile.isDefault).toBe(true);
    expect(kimiProfile.apiKeyPreview).not.toContain("kimi-secret");

    const createCustom = await app.inject({
      method: "POST",
      url: "/api/llm-profiles",
      payload: {
        name: "本地测试网关",
        providerKind: "custom",
        apiKey: "local-secret",
        endpoint: "http://127.0.0.1:9/v1/chat/completions",
        model: "local-test",
      },
    });
    expect(createCustom.statusCode).toBe(201);
    const customProfile = createCustom.json<{ id: string; isDefault: boolean }>();
    expect(customProfile.isDefault).toBe(false);

    const deleteDefault = await app.inject({ method: "DELETE", url: `/api/llm-profiles/${kimiProfile.id}` });
    expect(deleteDefault.statusCode).toBe(400);

    const setDefault = await app.inject({ method: "POST", url: `/api/llm-profiles/${customProfile.id}/set-default` });
    expect(setDefault.statusCode).toBe(200);
    expect(setDefault.json()).toMatchObject({ id: customProfile.id, isDefault: true });

    const listProfiles = await app.inject({ method: "GET", url: "/api/llm-profiles" });
    expect(listProfiles.statusCode).toBe(200);
    expect(listProfiles.json<Array<{ id: string; isDefault: boolean }>>().filter((item) => item.isDefault)).toHaveLength(1);

    const testProfile = await app.inject({ method: "POST", url: `/api/llm-profiles/${customProfile.id}/test` });
    expect(testProfile.statusCode).toBe(200);
    expect(testProfile.json()).toMatchObject({ ok: false, profile: { id: customProfile.id } });

    const updateKimi = await app.inject({
      method: "PATCH",
      url: `/api/llm-profiles/${kimiProfile.id}`,
      payload: { name: "Kimi 长稿 128K", notes: "长音频优先" },
    });
    expect(updateKimi.statusCode).toBe(200);
    expect(updateKimi.json()).toMatchObject({ id: kimiProfile.id, name: "Kimi 长稿 128K" });

    const deleteKimi = await app.inject({ method: "DELETE", url: `/api/llm-profiles/${kimiProfile.id}` });
    expect(deleteKimi.statusCode).toBe(204);
  });

  it("covers URL import detection and validation errors", async () => {
    const detect = await app.inject({
      method: "GET",
      url: "/api/media/import-url/detect?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dtest",
    });
    expect(detect.statusCode).toBe(200);
    expect(detect.json()).toEqual({ platform: "youtube", needsLogin: true });

    const invalidImport = await app.inject({
      method: "POST",
      url: "/api/media/import-url",
      payload: { projectId: ids.projectId, url: "not-a-url" },
    });
    expect(invalidImport.statusCode).toBe(400);
  });

  it("covers prompt template CRUD and built-in protections", async () => {
    const listTemplates = await app.inject({ method: "GET", url: "/api/prompt-templates" });
    expect(listTemplates.statusCode).toBe(200);
    const builtIn = listTemplates.json<Array<{ id: string; isBuiltIn: boolean }>>().find((item) => item.isBuiltIn);
    expect(builtIn).toBeTruthy();

    const updateBuiltIn = await app.inject({
      method: "PUT",
      url: `/api/prompt-templates/${builtIn!.id}`,
      payload: { name: "Built-in edited", description: "edited", content: "Keep original meaning." },
    });
    expect(updateBuiltIn.statusCode).toBe(400);

    const listAfterEdit = await app.inject({ method: "GET", url: "/api/prompt-templates" });
    expect(listAfterEdit.json<Array<{ id: string; name: string }>>()).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: builtIn!.id, name: "Built-in edited" })])
    );

    const deleteBuiltIn = await app.inject({ method: "DELETE", url: `/api/prompt-templates/${builtIn!.id}` });
    expect(deleteBuiltIn.statusCode).toBe(400);

    const createTemplate = await app.inject({
      method: "POST",
      url: "/api/prompt-templates",
      payload: { name: "Custom prompt", description: "custom", content: "Write a readable article." },
    });
    expect(createTemplate.statusCode).toBe(201);
    const customId = createTemplate.json<{ id: string }>().id;

    const duplicateTemplate = await app.inject({ method: "POST", url: `/api/prompt-templates/${customId}/duplicate` });
    expect(duplicateTemplate.statusCode).toBe(201);

    const deleteTemplate = await app.inject({ method: "DELETE", url: `/api/prompt-templates/${customId}` });
    expect(deleteTemplate.statusCode).toBe(204);
  });

  it("covers dictionary CRUD and import helpers through HTTP", async () => {
    const createDictionary = await app.inject({
      method: "POST",
      url: "/api/dictionaries",
      payload: { name: "集成测试词典", scope: "global", description: "测试词典" },
    });
    expect(createDictionary.statusCode).toBe(201);
    ids.dictionaryId = createDictionary.json<{ id: string }>().id;

    const createEntry = await app.inject({
      method: "POST",
      url: `/api/dictionaries/${ids.dictionaryId}/entries`,
      payload: { pattern: "豆包", replacement: "豆包", matchType: "exact" },
    });
    expect(createEntry.statusCode).toBe(201);
    ids.entryId = createEntry.json<{ id: string }>().id;

    const listEntries = await app.inject({ method: "GET", url: `/api/dictionaries/${ids.dictionaryId}/entries?q=豆包` });
    expect(listEntries.statusCode).toBe(200);
    expect(listEntries.json()).toMatchObject({ total: 1 });

    const dryRun = await app.inject({
      method: "POST",
      url: `/api/dictionaries/${ids.dictionaryId}/entries/bulk?dryRun=true`,
      payload: { entries: [{ pattern: "豆包", replacement: "豆包", matchType: "exact" }] },
    });
    expect(dryRun.statusCode).toBe(200);
    expect(dryRun.json()).toMatchObject({ total: 1, conflictCount: 1 });

    const formulaTerm = "=SUM(1,1)";
    const now = new Date().toISOString();
    db.insert(schema.dictEntries)
      .values({
        id: randomUUID(),
        dictId: ids.dictionaryId,
        pattern: formulaTerm,
        replacement: formulaTerm,
        matchType: "exact",
        caseSensitive: true,
        priority: 99,
        enabled: true,
        note: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const exportCsv = await app.inject({ method: "GET", url: `/api/dictionaries/${ids.dictionaryId}/export` });
    expect(exportCsv.statusCode).toBe(200);
    expect(exportCsv.headers["content-type"]).toContain("text/csv");
    expect(exportCsv.body).toContain(`"'${formulaTerm}"`);

    const duplicateDictionary = await app.inject({
      method: "POST",
      url: "/api/dictionaries",
      payload: { name: "集成测试词典", scope: "global" },
    });
    expect(duplicateDictionary.statusCode).toBe(400);
  });

  it("covers personal memory, project terms and search", async () => {
    const emptyMemory = await app.inject({ method: "GET", url: "/api/personal-memory" });
    expect(emptyMemory.statusCode).toBe(200);
    expect(emptyMemory.json()).toHaveProperty("content");

    const updateMemory = await app.inject({
      method: "PUT",
      url: "/api/personal-memory",
      payload: { content: "常用表达：集成测试" },
    });
    expect(updateMemory.statusCode).toBe(200);
    expect(updateMemory.json()).toMatchObject({
      identity: "常用表达：集成测试",
      terminology: "",
      styleGuide: "",
    });

    const createTerms = await app.inject({
      method: "POST",
      url: `/api/projects/${ids.projectId}/terms`,
      payload: { terms: ["火山引擎", "转写"] },
    });
    expect(createTerms.statusCode).toBe(201);
    const terms = createTerms.json<{ items: Array<{ id: string; term: string }> }>().items;
    ids.termId = terms[0]!.id;

    const patchTerm = await app.inject({
      method: "PATCH",
      url: `/api/terms/${ids.termId}`,
      payload: { enabled: false },
    });
    expect(patchTerm.statusCode).toBe(200);
    expect(patchTerm.json()).toMatchObject({ id: ids.termId, enabled: false });

    const bulkToDictionary = await app.inject({
      method: "POST",
      url: `/api/projects/${ids.projectId}/terms/bulk-to-dict`,
      payload: { termIds: [ids.termId], targetDictId: ids.dictionaryId },
    });
    expect(bulkToDictionary.statusCode).toBe(200);
    expect(bulkToDictionary.json()).toMatchObject({ total: 1 });

    const listAssets = await app.inject({ method: "GET", url: `/api/projects/${ids.projectId}/assets` });
    expect(listAssets.statusCode).toBe(200);
    expect(listAssets.json()).toEqual([]);

    const search = await app.inject({ method: "GET", url: "/api/search?q=集成&type=all" });
    expect(search.statusCode).toBe(200);
    expect(search.json()).toHaveProperty("projects");

    const invalidSearch = await app.inject({ method: "GET", url: "/api/search" });
    expect(invalidSearch.statusCode).toBe(400);
  });

  it("covers transcript, revision and error-correction routes", async () => {
    seedTranscriptFixture();

    const job = await app.inject({ method: "GET", url: `/api/jobs/${ids.jobId}` });
    expect(job.statusCode).toBe(200);
    expect(job.json()).toMatchObject({ id: ids.jobId, mediaFileId: ids.mediaId, status: "succeeded" });

    const segments = await app.inject({ method: "GET", url: `/api/jobs/${ids.jobId}/segments?limit=10` });
    expect(segments.statusCode).toBe(200);
    expect(segments.json<Array<{ id: string }>>()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: ids.segmentId })])
    );

    const updateSegment = await app.inject({
      method: "PATCH",
      url: `/api/segments/${ids.segmentId}`,
      payload: { editedText: "玉米新品种介绍" },
    });
    expect(updateSegment.statusCode).toBe(200);
    expect(updateSegment.json()).toMatchObject({ id: ids.segmentId, edited: true });

    const frequentTerms = await app.inject({ method: "GET", url: `/api/jobs/${ids.jobId}/frequent-terms?threshold=1&aiFilter=false` });
    expect(frequentTerms.statusCode).toBe(200);
    expect(frequentTerms.json()).toMatchObject({ classifiedBy: "fallback" });
    expect(Array.isArray(frequentTerms.json<{ items: unknown[] }>().items)).toBe(true);

    const emptyPendingActions = await app.inject({ method: "GET", url: `/api/jobs/${ids.jobId}/pending-actions` });
    expect(emptyPendingActions.statusCode).toBe(200);
    expect(emptyPendingActions.json()).toEqual({ items: [] });

    const invalidPendingAction = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions`,
      payload: { action: "ignore", source: "frequent_term", term: "invalid", segmentId: "missing-segment" },
    });
    expect(invalidPendingAction.statusCode).toBe(400);

    const ignorePendingAction = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions`,
      payload: { action: "ignore", source: "frequent_term", term: "新品种", segmentId: ids.segmentId },
    });
    expect(ignorePendingAction.statusCode).toBe(200);

    const confirmPendingAction = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions`,
      payload: { action: "add_to_dictionary", source: "frequent_term", term: "新品种", segmentId: ids.segmentId, dictionaryId: ids.dictionaryId },
    });
    expect(confirmPendingAction.statusCode).toBe(200);

    const confirmPendingToDictionary = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions/confirm-to-dictionary`,
      payload: {
        items: [{ source: "doubt", term: "入库词", segmentId: ids.segmentId, dictionaryId: ids.dictionaryId }],
      },
    });
    expect(confirmPendingToDictionary.statusCode).toBe(200);
    expect(confirmPendingToDictionary.json()).toMatchObject({ created: 1, skipped: 0 });

    const confirmPendingToDictionaryAgain = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions/confirm-to-dictionary`,
      payload: {
        items: [{ source: "doubt", term: "入库词", segmentId: ids.segmentId, dictionaryId: ids.dictionaryId }],
      },
    });
    expect(confirmPendingToDictionaryAgain.statusCode).toBe(200);
    expect(confirmPendingToDictionaryAgain.json()).toMatchObject({ created: 0, skipped: 1 });

    const confirmPendingWithReplacement = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions/confirm-to-dictionary`,
      payload: {
        items: [
          {
            source: "doubt",
            term: "玉米",
            dictionaryTerm: "甜玉米",
            segmentId: ids.segmentId,
            dictionaryId: ids.dictionaryId,
            replacement: { from: "玉米", to: "甜玉米" },
          },
        ],
      },
    });
    expect(confirmPendingWithReplacement.statusCode).toBe(200);
    expect(confirmPendingWithReplacement.json()).toMatchObject({
      created: 1,
      skipped: 0,
      updatedSegments: [expect.objectContaining({ id: ids.segmentId, editedText: "甜玉米新品种介绍" })],
    });

    const confirmPendingWithMissingReplacement = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/pending-actions/confirm-to-dictionary`,
      payload: {
        items: [
          {
            source: "doubt",
            term: "熟手运营",
            dictionaryTerm: "资深运营",
            segmentId: ids.segmentId,
            dictionaryId: ids.dictionaryId,
            replacement: { from: "熟手运营", to: "资深运营" },
          },
        ],
      },
    });
    expect(confirmPendingWithMissingReplacement.statusCode).toBe(200);
    expect(confirmPendingWithMissingReplacement.json()).toMatchObject({
      items: [],
      created: 0,
      skipped: 0,
      updatedSegments: [],
      replacementMisses: [{ segmentId: ids.segmentId, from: "熟手运营", to: "资深运营" }],
    });

    const confirmedDictionaryEntry = await app.inject({ method: "GET", url: `/api/dictionaries/${ids.dictionaryId}/entries?q=入库词` });
    expect(confirmedDictionaryEntry.statusCode).toBe(200);
    expect(confirmedDictionaryEntry.json()).toMatchObject({ total: 1 });

    const pendingActions = await app.inject({ method: "GET", url: `/api/jobs/${ids.jobId}/pending-actions` });
    expect(pendingActions.statusCode).toBe(200);
    expect(pendingActions.json<{ items: Array<{ action: string; term: string }> }>().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "add_to_dictionary", term: "新品种" }),
      expect.objectContaining({ action: "add_to_dictionary", term: "入库词" }),
    ]));

    const batchReplace = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/segments/batch-replace`,
      payload: { from: "新品种", to: "测试品种" },
    });
    expect(batchReplace.statusCode).toBe(200);
    expect(batchReplace.json()).toMatchObject({ updatedCount: 1 });

    const exportTxt = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/export`,
      payload: { format: "txt" },
    });
    expect(exportTxt.statusCode).toBe(200);
    expect(exportTxt.body).toContain("测试品种");

    const exportWithOptions = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/export`,
      payload: {
        format: "txt",
        options: {
          includeSummary: false,
          includeAiDraft: false,
          includeOriginalSegments: true,
          includeSpeakerLabels: true,
          includeTimestamps: true,
        },
      },
    });
    expect(exportWithOptions.statusCode).toBe(200);
    expect(exportWithOptions.body).toContain("[00:00:00]");
    expect(exportWithOptions.body).toContain("A");

    const revisionEstimate = await app.inject({
      method: "POST",
      url: `/api/jobs/${ids.jobId}/revisions/estimate`,
      payload: { mode: "polished" },
    });
    expect(revisionEstimate.statusCode).toBe(200);
    expect(revisionEstimate.json()).toMatchObject({ segmentCount: 1, mode: "polished" });

    const revisionList = await app.inject({ method: "GET", url: `/api/jobs/${ids.jobId}/revisions` });
    expect(revisionList.statusCode).toBe(200);
    expect(revisionList.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: ids.revisionId })]));

    const revision = await app.inject({ method: "GET", url: `/api/revisions/${ids.revisionId}` });
    expect(revision.statusCode).toBe(200);
    expect(revision.json()).toMatchObject({ id: ids.revisionId, status: "succeeded", progressPercent: 0 });

    const pendingRevisionId = randomUUID();
    db.insert(schema.transcriptRevisions)
      .values({
        id: pendingRevisionId,
        jobId: ids.jobId,
        scope: "full",
        mode: "polished",
        targetSegmentId: null,
        status: "pending",
        provider: "test",
        model: "test-model",
        diff: JSON.stringify([]),
        contentJson: null,
        resultJson: null,
        hallucinationSegmentsJson: null,
        progressPercent: 25,
        progressStep: "调用 LLM 第 1/2 批",
        progressDetail: JSON.stringify({ totalBatches: 2, completedBatches: 0, currentBatch: 1 }),
        estimatedRemainingSeconds: 120,
        cancelledAt: null,
        tokensUsed: null,
        estimatedCost: 0.01,
        finalCost: null,
        errorMessage: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
      })
      .run();
    const cancelRevision = await app.inject({ method: "POST", url: `/api/revisions/${pendingRevisionId}/cancel` });
    expect(cancelRevision.statusCode).toBe(200);
    expect(cancelRevision.json()).toMatchObject({
      id: pendingRevisionId,
      status: "cancelled",
      progressStep: "已取消",
      estimatedRemainingSeconds: 0,
    });
    expect(cancelRevision.json<{ cancelledAt: string | null }>().cancelledAt).toEqual(expect.any(String));

    const updateDiff = await app.inject({
      method: "PATCH",
      url: `/api/revisions/${ids.revisionId}/diff`,
      payload: { items: [{ segmentId: ids.segmentId, accepted: true }] },
    });
    expect(updateDiff.statusCode).toBe(200);

    const applyRevision = await app.inject({ method: "POST", url: `/api/revisions/${ids.revisionId}/apply` });
    expect(applyRevision.statusCode).toBe(200);
    expect(applyRevision.json()).toMatchObject({ applied: 1 });

    const corrections = await app.inject({ method: "GET", url: "/api/error-corrections?status=pending" });
    expect(corrections.statusCode).toBe(200);
    expect(corrections.json()).toMatchObject({ limit: 100, offset: 0 });
    const correctionItems = corrections.json<{ items: Array<{ id: string }> }>().items;
    expect(correctionItems.length).toBeGreaterThan(0);
    ids.correctionId = correctionItems[0]!.id;

    const pagedCorrections = await app.inject({ method: "GET", url: "/api/error-corrections?status=pending&limit=1&offset=0" });
    expect(pagedCorrections.statusCode).toBe(200);
    expect(pagedCorrections.json<{ items: Array<{ id: string }>; limit: number; offset: number; total: number }>()).toMatchObject({
      limit: 1,
      offset: 0,
    });
    expect(pagedCorrections.json<{ items: Array<{ id: string }> }>().items.length).toBeLessThanOrEqual(1);

    const addCorrectionToDictionary = await app.inject({
      method: "POST",
      url: `/api/error-corrections/${ids.correctionId}/add-to-dictionary`,
      payload: { dictId: ids.dictionaryId, word: "玉米" },
    });
    expect(addCorrectionToDictionary.statusCode).toBe(200);
    expect(addCorrectionToDictionary.json()).toMatchObject({ id: ids.correctionId, status: "added" });

    const ignoreMissingCorrection = await app.inject({
      method: "POST",
      url: `/api/error-corrections/${randomUUID()}/ignore`,
    });
    expect(ignoreMissingCorrection.statusCode).toBe(404);
  });

  it("covers reference materials, batch export, Obsidian sync and trash routes", async () => {
    const createReference = await app.inject({
      method: "POST",
      url: "/api/reference-materials",
      payload: { name: "集成参考资料", description: "用于路线覆盖" },
    });
    expect(createReference.statusCode).toBe(201);
    const referenceId = createReference.json<{ id: string }>().id;

    const listReferences = await app.inject({ method: "GET", url: "/api/reference-materials?q=集成" });
    expect(listReferences.statusCode).toBe(200);
    expect(listReferences.json<Array<{ id: string }>>()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: referenceId })])
    );

    const getReference = await app.inject({ method: "GET", url: `/api/reference-materials/${referenceId}` });
    expect(getReference.statusCode).toBe(200);

    const linkReference = await app.inject({
      method: "PUT",
      url: `/api/projects/${ids.projectId}/references`,
      payload: { referenceIds: [referenceId] },
    });
    expect(linkReference.statusCode).toBe(200);
    expect(linkReference.json<Array<{ id: string }>>()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: referenceId })])
    );

    const projectReferences = await app.inject({ method: "GET", url: `/api/projects/${ids.projectId}/references` });
    expect(projectReferences.statusCode).toBe(200);

    const createBatchExport = await app.inject({
      method: "POST",
      url: "/api/batch-jobs",
      payload: { type: "export", jobIds: [ids.jobId], format: "md" },
    });
    expect(createBatchExport.statusCode).toBe(201);
    const batchId = createBatchExport.json<{ id: string }>().id;
    const batch = await waitForBatchJob(batchId, "succeeded");
    expect(batch).toMatchObject({ id: batchId, status: "succeeded", done: 1 });

    const downloadBatch = await app.inject({ method: "GET", url: `/api/batch-jobs/${batchId}/download` });
    expect(downloadBatch.statusCode).toBe(200);
    expect(downloadBatch.headers["content-type"]).toContain("application/zip");

    const retryBatch = await app.inject({ method: "POST", url: `/api/batch-jobs/${batchId}/retry` });
    expect(retryBatch.statusCode).toBe(201);
    const retryBatchId = retryBatch.json<{ id: string }>().id;
    const cancelRetry = await app.inject({ method: "POST", url: `/api/batch-jobs/${retryBatchId}/cancel` });
    expect(cancelRetry.statusCode).toBe(200);

    const syncWithoutVault = await app.inject({ method: "POST", url: `/api/jobs/${ids.jobId}/obsidian-sync` });
    expect(syncWithoutVault.statusCode).toBe(400);
    expect(syncWithoutVault.body).toContain("还没有配置 Obsidian Vault 路径");

    const vaultPath = join(tempDataDir, "obsidian-vault");
    await mkdir(vaultPath, { recursive: true });
    const obsidianConfig = await app.inject({
      method: "PUT",
      url: "/api/obsidian/config",
      payload: {
        vaultPath,
        subfolder: "听课记",
        syncOptions: { includeOriginal: true, includeHighlights: true },
      },
    });
    expect(obsidianConfig.statusCode).toBe(200);

    const syncJob = await app.inject({ method: "POST", url: "/api/obsidian/sync", payload: { jobId: ids.jobId } });
    expect(syncJob.statusCode).toBe(200);
    expect(syncJob.json<{ path: string }>().path).toContain("听课记");

    const syncByJobRoute = await app.inject({ method: "POST", url: `/api/jobs/${ids.jobId}/obsidian-sync` });
    expect(syncByJobRoute.statusCode).toBe(200);

    const syncAll = await app.inject({ method: "POST", url: "/api/obsidian/sync-all" });
    expect(syncAll.statusCode).toBe(200);
    expect(syncAll.json<{ total: number }>().total).toBeGreaterThanOrEqual(1);

    const deleteProject = await app.inject({ method: "DELETE", url: `/api/projects/${ids.projectId}` });
    expect(deleteProject.statusCode).toBe(204);

    const updateDeletedSegment = await app.inject({
      method: "PATCH",
      url: `/api/segments/${ids.segmentId}`,
      payload: { editedText: "不应该写入已删除项目" },
    });
    expect(updateDeletedSegment.statusCode).toBe(404);

    const markDeletedSegment = await app.inject({
      method: "PATCH",
      url: `/api/segments/${ids.segmentId}/mark`,
      payload: { isMarked: true },
    });
    expect(markDeletedSegment.statusCode).toBe(404);

    const trash = await app.inject({ method: "GET", url: "/api/trash" });
    expect(trash.statusCode).toBe(200);
    expect(trash.json<{ total: number }>().total).toBeGreaterThanOrEqual(1);

    const restoreProject = await app.inject({ method: "POST", url: `/api/trash/projects/${ids.projectId}/restore` });
    expect(restoreProject.statusCode).toBe(200);
    expect(restoreProject.json()).toEqual({ restored: true, id: ids.projectId });

    const deleteProjectAgain = await app.inject({ method: "DELETE", url: `/api/projects/${ids.projectId}` });
    expect(deleteProjectAgain.statusCode).toBe(204);

    const permanentDeleteProject = await app.inject({ method: "DELETE", url: `/api/trash/projects/${ids.projectId}` });
    expect(permanentDeleteProject.statusCode).toBe(204);
  });

  it("covers audit route output after mutations", async () => {
    const auditModule = await import("../src/services/audit.js");
    await auditModule.createAuditLog({
      action: "update",
      entityType: "transcript",
      entityId: randomUUID(),
      entityName: "审计测试",
      changes: { name: "审计测试" },
    });
    await auditModule.createAuditLog({
      action: "update",
      entityType: "transcript",
      entityId: randomUUID(),
      entityName: "=danger",
      changes: { name: "=danger" },
    });
    const corruptAuditLogId = randomUUID();
    db.insert(schema.auditLogs)
      .values({
        id: corruptAuditLogId,
        userId: "local",
        action: "update",
        entityType: "transcript",
        entityId: randomUUID(),
        entityName: "损坏审计记录",
        changes: "{bad json",
        ip: null,
        createdAt: new Date().toISOString(),
      })
      .run();

    const logs = await app.inject({ method: "GET", url: "/api/audit-logs?limit=20" });
    expect(logs.statusCode).toBe(200);
    expect(logs.json<{ logs: unknown[]; total: number }>()).toMatchObject({ limit: 20, offset: 0 });
    expect(logs.json<{ logs: unknown[]; total: number }>().total).toBeGreaterThan(0);
    expect(logs.json<{ logs: unknown[] }>().logs).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: corruptAuditLogId, changes: null })])
    );

    const stats = await app.inject({ method: "GET", url: "/api/audit-logs/stats" });
    expect(stats.statusCode).toBe(200);
    expect(stats.json()).toHaveProperty("byAction");

    const filteredLogs = await app.inject({ method: "GET", url: "/api/audit-logs?action=update&entityType=transcript&limit=10" });
    expect(filteredLogs.statusCode).toBe(200);
    expect(filteredLogs.json()).toMatchObject({ limit: 10, offset: 0 });

    const llmProfileLogs = await app.inject({ method: "GET", url: "/api/audit-logs?entityType=llm_profile&limit=10" });
    expect(llmProfileLogs.statusCode).toBe(200);
    expect(llmProfileLogs.json()).toMatchObject({ limit: 10, offset: 0 });

    const exportCsv = await app.inject({ method: "GET", url: "/api/audit-logs/export?action=update" });
    expect(exportCsv.statusCode).toBe(200);
    expect(exportCsv.headers["content-type"]).toContain("text/csv");
    expect(exportCsv.body).toContain("动作");
    expect(exportCsv.body).toContain("\"'=danger\"");

    const invalidAuditFilter = await app.inject({ method: "GET", url: "/api/audit-logs?entityType=bad" });
    expect(invalidAuditFilter.statusCode).toBe(400);
  });

  it("covers error report create, list and clear routes", async () => {
    const createReport = await app.inject({
      method: "POST",
      url: "/api/error-reports",
      payload: {
        source: "web",
        message: "测试错误 Authorization: Bearer message-secret-123456",
        stack: "Error: 测试错误\nCookie: session=stack-secret-123456; path=/",
        context: {
          path: "/app/settings?token=url-token-123456",
          nested: { apiKey: "context-secret-123456" },
        },
        userAction: "unit-test sk-actionsecret123456",
      },
    });
    expect(createReport.statusCode).toBe(201);
    const createdReportText = JSON.stringify(createReport.json());
    expect(createReport.json()).toMatchObject({ source: "web" });
    expect(createdReportText).toContain("[REDACTED]");
    expect(createdReportText).not.toContain("message-secret-123456");
    expect(createdReportText).not.toContain("stack-secret-123456");
    expect(createdReportText).not.toContain("url-token-123456");
    expect(createdReportText).not.toContain("context-secret-123456");
    expect(createdReportText).not.toContain("sk-actionsecret123456");

    const listReports = await app.inject({ method: "GET", url: "/api/error-reports?limit=20" });
    expect(listReports.statusCode).toBe(200);
    const listedReportText = JSON.stringify(listReports.json());
    expect(listReports.json<{ items: Array<{ message: string }> }>().items[0]?.message).toContain("[REDACTED]");
    expect(listedReportText).not.toContain("message-secret-123456");
    expect(listedReportText).not.toContain("stack-secret-123456");
    expect(listedReportText).not.toContain("url-token-123456");
    expect(listedReportText).not.toContain("context-secret-123456");
    expect(listedReportText).not.toContain("sk-actionsecret123456");

    const clearReports = await app.inject({ method: "DELETE", url: "/api/error-reports" });
    expect(clearReports.statusCode).toBe(200);
    expect(clearReports.json()).toEqual({ deleted: true });
  });

  it("covers metrics route", async () => {
    const metrics = await app.inject({ method: "GET", url: "/api/metrics" });
    expect(metrics.statusCode).toBe(200);
    expect(metrics.json()).toMatchObject({
      database: expect.objectContaining({ projects: expect.any(Number), transcriptJobs: expect.any(Number) }),
      jobs: expect.objectContaining({ total: expect.any(Number), running: expect.any(Number) }),
      disk: expect.objectContaining({ totalBytes: expect.any(Number) }),
      system: expect.objectContaining({ nodeVersion: expect.stringMatching(/^v20\./) }),
    });
    expect(metrics.json<{ system: { dataDir: string } }>().system.dataDir).toBe("custom DATA_DIR");
  });
});

async function waitForBatchJob(id: string, status: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await app.inject({ method: "GET", url: "/api/batch-jobs" });
    const job = response.json<Array<{ id: string; status: string; done: number }>>().find((item) => item.id === id);
    if (job?.status === status) {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`batch job ${id} did not reach ${status}`);
}

function seedTranscriptFixture() {
  const timestamp = new Date().toISOString();
  ids.mediaId = randomUUID();
  ids.jobId = randomUUID();
  ids.segmentId = randomUUID();
  ids.revisionId = randomUUID();

  db.insert(schema.mediaFiles)
    .values({
      id: ids.mediaId,
      projectId: ids.projectId,
      originalName: "集成测试音频.mp3",
      originalPath: join(tempDataDir, "raw", "fixture.mp3"),
      audioPath: null,
      audioSizeBytes: 1024,
      mimeType: "audio/mpeg",
      sizeBytes: 1024,
      durationSec: 12,
      status: "converted",
      errorMessage: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();

  db.insert(schema.transcriptJobs)
    .values({
      id: ids.jobId,
      mediaFileId: ids.mediaId,
      provider: "test",
      providerTaskId: "test-task",
      transport: "standard",
      status: "succeeded",
      errorMessage: null,
      startedAt: timestamp,
      finishedAt: timestamp,
      rawResultJson: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();

  db.insert(schema.transcriptSegments)
    .values({
      id: ids.segmentId,
      transcriptJobId: ids.jobId,
      idx: 0,
      startMs: 0,
      endMs: 3000,
      speakerId: "A",
      originalText: "玉米原品种介绍",
      editedText: null,
      edited: false,
      updatedAt: timestamp,
    })
    .run();

  db.insert(schema.transcriptRevisions)
    .values({
      id: ids.revisionId,
      jobId: ids.jobId,
      scope: "full",
      mode: "polished",
      targetSegmentId: null,
      status: "succeeded",
      provider: "test",
      model: "test-model",
      diff: JSON.stringify([
        {
          segmentId: ids.segmentId,
          originalText: "玉米新品种介绍",
          revisedText: "玉米测试品种介绍",
          accepted: null,
          kind: "revision",
          note: null,
        },
      ]),
      contentJson: null,
      resultJson: null,
      tokensUsed: 10,
      estimatedCost: 0.001,
      finalCost: 0.001,
      errorMessage: null,
      createdAt: timestamp,
      finishedAt: timestamp,
    })
    .run();
}

async function removeTempDataDir() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rm(tempDataDir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!isBusyFileError(error) || attempt === 7) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

function isBusyFileError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as { code?: string }).code === "EBUSY" || (error as { code?: string }).code === "EPERM")
  );
}
