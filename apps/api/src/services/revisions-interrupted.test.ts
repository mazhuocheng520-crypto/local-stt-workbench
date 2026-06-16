import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let tempDataDir: string;
let dbModule: typeof import("../db/client.js");
let schema: typeof import("../db/schema.js");
let reconcileInterruptedRevisions: typeof import("./revisions.js").reconcileInterruptedRevisions;

describe("interrupted revision reconciliation", () => {
  beforeAll(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "local-stt-revisions-interrupted-"));
    process.env.DATA_DIR = tempDataDir;
    process.env.NODE_ENV = "test";

    dbModule = await import("../db/client.js");
    schema = await import("../db/schema.js");
    ({ reconcileInterruptedRevisions } = await import("./revisions.js"));
    dbModule.applyMigrations();
  });

  afterAll(async () => {
    dbModule.closeDatabase();
    delete process.env.DATA_DIR;
    await rm(tempDataDir, { recursive: true, force: true });
  });

  it("marks orphaned running revisions as recoverable failures on startup", () => {
    const fixture = seedSucceededJob();
    const runningRevisionId = randomUUID();
    const pendingRevisionId = randomUUID();
    const succeededBatchId = randomUUID();
    const runningBatchId = randomUUID();
    const pendingBatchId = randomUUID();
    const now = new Date().toISOString();

    dbModule.db.insert(schema.transcriptRevisions)
      .values({
        id: runningRevisionId,
        jobId: fixture.jobId,
        scope: "full",
        mode: "polished",
        targetSegmentId: null,
        status: "running",
        provider: "volcengine",
        model: "doubao-test",
        llmProfileId: null,
        llmProfileLabel: null,
        diff: JSON.stringify([]),
        contentJson: null,
        resultJson: null,
        hallucinationSegmentsJson: null,
        progressPercent: 45,
        progressStep: "调用 LLM 第 2/3 批",
        progressDetail: JSON.stringify({ totalBatches: 3, completedBatches: 1, currentBatch: 2 }),
        estimatedRemainingSeconds: 120,
        partialFailureCount: 0,
        cancelledAt: null,
        tokensUsed: null,
        estimatedCost: 0.1,
        finalCost: null,
        errorMessage: null,
        createdAt: now,
        finishedAt: null,
      })
      .run();

    dbModule.db.insert(schema.transcriptRevisionBatches)
      .values([
        {
          id: succeededBatchId,
          revisionId: runningRevisionId,
          batchIndex: 1,
          segmentStartId: fixture.segmentIds[0],
          segmentEndId: fixture.segmentIds[0],
          status: "succeeded",
          resultDiffJson: JSON.stringify([]),
          partialContent: null,
          tokensUsed: 10,
          promptTokens: 6,
          completionTokens: 4,
          startedAt: now,
          finishedAt: now,
          errorMessage: null,
          errorCode: null,
          errorCategory: null,
          httpStatus: null,
          retryCount: 0,
          createdAt: now,
        },
        {
          id: runningBatchId,
          revisionId: runningRevisionId,
          batchIndex: 2,
          segmentStartId: fixture.segmentIds[1],
          segmentEndId: fixture.segmentIds[1],
          status: "running",
          resultDiffJson: null,
          partialContent: "partial text",
          tokensUsed: null,
          promptTokens: null,
          completionTokens: null,
          startedAt: now,
          finishedAt: null,
          errorMessage: null,
          errorCode: null,
          errorCategory: null,
          httpStatus: null,
          retryCount: 0,
          createdAt: now,
        },
        {
          id: pendingBatchId,
          revisionId: runningRevisionId,
          batchIndex: 3,
          segmentStartId: fixture.segmentIds[1],
          segmentEndId: fixture.segmentIds[1],
          status: "pending",
          resultDiffJson: null,
          partialContent: null,
          tokensUsed: null,
          promptTokens: null,
          completionTokens: null,
          startedAt: null,
          finishedAt: null,
          errorMessage: null,
          errorCode: null,
          errorCategory: null,
          httpStatus: null,
          retryCount: 0,
          createdAt: now,
        },
      ])
      .run();

    dbModule.db.insert(schema.transcriptRevisions)
      .values({
        id: pendingRevisionId,
        jobId: fixture.jobId,
        scope: "full",
        mode: "summary",
        targetSegmentId: null,
        status: "pending",
        provider: "volcengine",
        model: "doubao-test",
        llmProfileId: null,
        llmProfileLabel: null,
        diff: JSON.stringify([]),
        contentJson: null,
        resultJson: null,
        hallucinationSegmentsJson: null,
        progressPercent: 0,
        progressStep: null,
        progressDetail: null,
        estimatedRemainingSeconds: null,
        partialFailureCount: 0,
        cancelledAt: null,
        tokensUsed: null,
        estimatedCost: 0.01,
        finalCost: null,
        errorMessage: null,
        createdAt: now,
        finishedAt: null,
      })
      .run();

    expect(reconcileInterruptedRevisions()).toEqual({ revisions: 2, batches: 2 });

    const runningRevision = dbModule.db.select().from(schema.transcriptRevisions).where(eq(schema.transcriptRevisions.id, runningRevisionId)).get();
    expect(runningRevision).toMatchObject({
      status: "partial_failure",
      progressPercent: 100,
      progressStep: "上次运行中断",
      partialFailureCount: 2,
    });
    expect(runningRevision?.errorMessage).toContain("重试失败批次");

    const batches = dbModule.db
      .select()
      .from(schema.transcriptRevisionBatches)
      .where(eq(schema.transcriptRevisionBatches.revisionId, runningRevisionId))
      .orderBy(asc(schema.transcriptRevisionBatches.batchIndex))
      .all();
    expect(batches.map((batch) => batch.status)).toEqual(["succeeded", "failed", "failed"]);
    expect(batches[1]).toMatchObject({
      errorCode: "revision_interrupted",
      errorCategory: "unknown",
      partialContent: "partial text",
    });

    const pendingRevision = dbModule.db.select().from(schema.transcriptRevisions).where(eq(schema.transcriptRevisions.id, pendingRevisionId)).get();
    expect(pendingRevision).toMatchObject({
      status: "failed",
      progressStep: "上次运行中断",
      partialFailureCount: 0,
    });
    expect(pendingRevision?.errorMessage).toContain("重新生成");
  });
});

function seedSucceededJob() {
  const now = new Date().toISOString();
  const projectId = randomUUID();
  const mediaId = randomUUID();
  const jobId = randomUUID();
  const segmentIds = [randomUUID(), randomUUID()];

  dbModule.db.insert(schema.projects)
    .values({
      id: projectId,
      name: "AI 整理中断恢复测试",
      description: null,
      projectType: "课程",
      speaker: "讲师",
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  dbModule.db.insert(schema.mediaFiles)
    .values({
      id: mediaId,
      projectId,
      originalName: "fixture.mp3",
      originalPath: join(tempDataDir, "fixture.mp3"),
      sourceUrl: null,
      audioPath: null,
      audioSizeBytes: null,
      mimeType: "audio/mpeg",
      sizeBytes: 1024,
      durationSec: 60,
      summaryJson: null,
      chaptersJson: null,
      speakerSegmentsJson: null,
      status: "converted",
      errorMessage: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  dbModule.db.insert(schema.transcriptJobs)
    .values({
      id: jobId,
      mediaFileId: mediaId,
      provider: "volcengine",
      providerTaskId: "task",
      transport: "standard",
      status: "succeeded",
      errorMessage: null,
      progressPercent: 100,
      progressMessage: "转写完成",
      deletedAt: null,
      startedAt: now,
      finishedAt: now,
      rawResultJson: null,
      hotwordSnapshotJson: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  dbModule.db.insert(schema.transcriptSegments)
    .values(
      segmentIds.map((id, index) => ({
        id,
        transcriptJobId: jobId,
        idx: index,
        startMs: index * 10_000,
        endMs: (index + 1) * 10_000,
        speakerId: "speaker0",
        originalText: `测试分段 ${index + 1}`,
        editedText: null,
        edited: false,
        isMarked: false,
        reviewerNote: null,
        updatedAt: now,
      }))
    )
    .run();

  return { projectId, mediaId, jobId, segmentIds };
}
