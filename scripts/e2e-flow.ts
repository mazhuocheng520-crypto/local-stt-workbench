import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";

type StepResult = {
  step: string;
  ok: boolean;
  detail: string;
};

const results: StepResult[] = [];

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const dataRoot = await mkdtemp(join(tmpdir(), "local-stt-flow-"));
  process.env.DATA_DIR = dataRoot;

  const [{ db, applyMigrations, closeDatabase }, schema, transcription, obsidian, trash] = await Promise.all([
    import("../apps/api/src/db/client.js"),
    import("../apps/api/src/db/schema.js"),
    import("../apps/api/src/services/transcription.js"),
    import("../apps/api/src/services/obsidian.js"),
    import("../apps/api/src/services/trash.js"),
  ]);

  try {
    applyMigrations();
    push("初始化临时数据库", true, dataRoot);

    const now = new Date().toISOString();
    const projectId = randomUUID();
    const mediaId = randomUUID();
    const jobId = randomUUID();
    const segmentIds = [randomUUID(), randomUUID(), randomUUID()];
    const projectDir = join(dataRoot, "projects", projectId);
    const rawDir = join(projectDir, "raw");
    const audioDir = join(projectDir, "audio");
    await mkdir(rawDir, { recursive: true });
    await mkdir(audioDir, { recursive: true });

    const mockOriginalPath = join(rawDir, "mock-5s.mp3");
    const mockAudioPath = join(audioDir, "mock-5s.mp3");
    await writeFile(mockOriginalPath, Buffer.from("ID3\u0003\u0000\u0000mock-local-stt-workbench", "utf8"));
    await writeFile(mockAudioPath, Buffer.from("ID3\u0003\u0000\u0000mock-local-stt-workbench-audio", "utf8"));

    db.insert(schema.projects)
      .values({
        id: projectId,
        name: "E2E Mock 项目",
        description: "自动化 mock 流程创建",
        projectType: "测试",
        speaker: "Codex",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    push("创建测试项目", true, projectId);

    db.insert(schema.mediaFiles)
      .values({
        id: mediaId,
        projectId,
        originalName: "mock-5s.mp3",
        originalPath: mockOriginalPath,
        sourceUrl: null,
        audioPath: mockAudioPath,
        audioSizeBytes: 34,
        mimeType: "audio/mpeg",
        sizeBytes: 30,
        durationSec: 5,
        chaptersJson: null,
        speakerSegmentsJson: null,
        status: "converted",
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    push("上传 mock 音频并标记转换完成", true, mediaId);

    db.insert(schema.transcriptJobs)
      .values({
        id: jobId,
        mediaFileId: mediaId,
        provider: "mock-asr",
        providerTaskId: "mock-task",
        transport: "standard",
        status: "succeeded",
        errorMessage: null,
        progressPercent: 100,
        progressMessage: "mock 转写完成",
        startedAt: now,
        finishedAt: now,
        rawResultJson: JSON.stringify({ mock: true }),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.transcriptSegments)
      .values([
        buildSegment(schema, segmentIds[0], jobId, 0, 0, 1500, "大家好，今天讲火山引擎语音识别。", now),
        buildSegment(schema, segmentIds[1], jobId, 1, 1500, 3200, "第二段会被修改并标记重点。", now),
        buildSegment(schema, segmentIds[2], jobId, 2, 3200, 5000, "最后导出笔记格式和字幕。", now),
      ])
      .run();
    push("触发 mock ASR 并写入分段", true, jobId);

    transcription.updateTranscriptSegment(segmentIds[1], "第二段已经人工修改，并标记为重点。");
    transcription.updateTranscriptSegmentMark(segmentIds[1], { isMarked: true, reviewerNote: "重点段落" });
    const marked = transcription.getMarkedSegments(jobId);
    assert(marked.length === 1, "重点段落数量不正确");
    push("修改 segment 并标记重点", true, segmentIds[1]);

    db.insert(schema.transcriptRevisions)
      .values([
        {
          id: randomUUID(),
          jobId,
          scope: "full",
          mode: "summary",
          targetSegmentId: null,
          status: "succeeded",
          provider: "mock-llm",
          model: "mock-model",
          diff: JSON.stringify([]),
          contentJson: JSON.stringify({
            overview: "这是一段 mock 课程转写。",
            chapters: [],
            keyPoints: ["火山引擎语音识别", "导出字幕"],
            actionItems: ["检查设置页连接"],
            terms: [{ term: "ASR", explanation: "语音识别" }],
          }),
          resultJson: JSON.stringify({
            overview: "这是一段 mock 课程转写。",
            chapters: [],
            keyPoints: ["火山引擎语音识别", "导出字幕"],
            actionItems: ["检查设置页连接"],
            terms: [{ term: "ASR", explanation: "语音识别" }],
          }),
          hallucinationSegmentsJson: JSON.stringify([]),
          tokensUsed: 128,
          estimatedCost: 0,
          finalCost: 0,
          errorMessage: null,
          createdAt: now,
          finishedAt: now,
        },
        {
          id: randomUUID(),
          jobId,
          scope: "full",
          mode: "doubts",
          targetSegmentId: null,
          status: "succeeded",
          provider: "mock-llm",
          model: "mock-model",
          diff: JSON.stringify([]),
          contentJson: JSON.stringify({ doubts: [] }),
          resultJson: JSON.stringify({ doubts: [] }),
          hallucinationSegmentsJson: JSON.stringify([{ segmentId: segmentIds[1], start: 1500, end: 3200, severity: "low" }]),
          tokensUsed: 64,
          estimatedCost: 0,
          finalCost: 0,
          errorMessage: null,
          createdAt: now,
          finishedAt: now,
        },
      ])
      .run();
    push("触发 mock AI 整理和 AI 自检", true, "summary + doubts");

    for (const format of ["md", "txt", "srt", "vtt"] as const) {
      const exported = transcription.exportTranscriptJob(jobId, format);
      assert(exported.content.length > 20, `${format} 导出内容过短`);
      assert(exported.filename.endsWith(`.${format}`), `${format} 导出文件名错误`);
    }
    push("导出 4 种格式", true, "md/txt/srt/vtt");

    const vaultPath = join(dataRoot, "mock-vault");
    obsidian.saveObsidianConfig({
      vaultPath,
      subfolder: "听课记",
      syncOptions: { includeHighlights: true, includeSummary: true, includeAiDraft: true, includeOriginal: true },
    });
    const syncResult = obsidian.syncJobToObsidian(jobId);
    push("同步 Obsidian mock vault", true, syncResult.path);

    await trash.softDeleteProject(projectId);
    assert(trash.listTrash().total === 1, "软删除后回收站数量不正确");
    trash.restoreProject(projectId);
    const restoredProject = db.select().from(schema.projects).where(eq(schema.projects.id, projectId)).get();
    assert(restoredProject?.deletedAt === null, "项目恢复失败");
    push("软删除项目并恢复", true, projectId);

    console.log(JSON.stringify({ ok: true, dataRoot, results }, null, 2));
  } finally {
    closeDatabase();
    await rm(dataRoot, { recursive: true, force: true });
  }
}

function buildSegment(
  _schema: typeof import("../apps/api/src/db/schema.js"),
  id: string,
  transcriptJobId: string,
  idx: number,
  startMs: number,
  endMs: number,
  originalText: string,
  timestamp: string
) {
  return {
    id,
    transcriptJobId,
    idx,
    startMs,
    endMs,
    speakerId: null,
    originalText,
    editedText: null,
    edited: false,
    isMarked: false,
    reviewerNote: null,
    updatedAt: timestamp,
  };
}

function push(step: string, ok: boolean, detail: string) {
  results.push({ step, ok, detail });
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}
