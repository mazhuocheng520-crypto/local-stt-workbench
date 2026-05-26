import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { addErrorCorrectionToDictRequestSchema, errorCorrectionStatusSchema } from "@local-stt/shared";
import { db } from "../db/client.js";
import {
  dictEntries,
  errorCorrections,
  mediaFiles,
  projects,
  transcriptJobs,
  type ErrorCorrectionRow,
  type TranscriptSegmentRow,
} from "../db/schema.js";
import { notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { bulkUpsertEntries, getDictionary, toProfessionalWordEntry } from "./dictionaries.js";

type ErrorCorrectionStatus = "pending" | "ignored" | "added";
const maxErrorCorrections = 5000;

export function recordErrorCorrection(segment: TranscriptSegmentRow, editedText: string | null) {
  const originalText = segment.originalText.trim();
  const nextText = editedText?.trim() ?? "";

  if (!nextText || nextText === originalText) {
    return null;
  }

  const existing = db
    .select()
    .from(errorCorrections)
    .where(
      and(
        eq(errorCorrections.segmentId, segment.id),
        eq(errorCorrections.originalText, originalText),
        eq(errorCorrections.editedText, nextText)
      )
    )
    .get();

  if (existing) {
    if (existing.status !== "added") {
      db.update(errorCorrections)
        .set({ status: "pending", updatedAt: nowIso() })
        .where(eq(errorCorrections.id, existing.id))
        .run();
    }
    return getErrorCorrection(existing.id);
  }

  const job = db.select().from(transcriptJobs).where(eq(transcriptJobs.id, segment.transcriptJobId)).get();
  const media = job ? db.select().from(mediaFiles).where(eq(mediaFiles.id, job.mediaFileId)).get() : null;
  const timestamp = nowIso();
  const row = {
    id: randomUUID(),
    segmentId: segment.id,
    jobId: segment.transcriptJobId,
    projectId: media?.projectId ?? null,
    mediaFileId: media?.id ?? null,
    originalText,
    editedText: nextText,
    status: "pending" as const,
    dictEntryId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  db.insert(errorCorrections).values(row).run();
  pruneErrorCorrections();
  return getErrorCorrection(row.id);
}

export function listErrorCorrections(options: { status?: ErrorCorrectionStatus } = {}) {
  const status = options.status ? errorCorrectionStatusSchema.parse(options.status) : undefined;
  const query = db.select().from(errorCorrections).orderBy(desc(errorCorrections.createdAt));
  const rows = status ? query.where(eq(errorCorrections.status, status)).all() : query.all();

  return {
    items: rows.map(enrichCorrection),
    total: rows.length,
  };
}

export function ignoreErrorCorrection(id: string) {
  requireErrorCorrection(id);
  db.update(errorCorrections).set({ status: "ignored", updatedAt: nowIso() }).where(eq(errorCorrections.id, id)).run();
  return getErrorCorrection(id);
}

export function addErrorCorrectionToDictionary(id: string, input: unknown) {
  const correction = requireErrorCorrection(id);
  const body = addErrorCorrectionToDictRequestSchema.parse(input);
  const dictionary = getDictionary(body.dictId);
  const result = bulkUpsertEntries(body.dictId, [toProfessionalWordEntry(body.word)], "skip");
  const entry = db
    .select()
    .from(dictEntries)
    .where(and(eq(dictEntries.dictId, body.dictId), eq(dictEntries.pattern, body.word), eq(dictEntries.matchType, "exact")))
    .get();

  db.update(errorCorrections)
    .set({ status: "added", dictEntryId: entry?.id ?? correction.dictEntryId, updatedAt: nowIso() })
    .where(eq(errorCorrections.id, id))
    .run();

  return {
    correction: getErrorCorrection(id),
    dictionary,
    result,
  };
}

function requireErrorCorrection(id: string) {
  const correction = db.select().from(errorCorrections).where(eq(errorCorrections.id, id)).get();
  if (!correction) {
    throw notFound("错词记录不存在");
  }
  return correction;
}

function getErrorCorrection(id: string) {
  return enrichCorrection(requireErrorCorrection(id));
}

function enrichCorrection(row: ErrorCorrectionRow) {
  const project = row.projectId ? db.select().from(projects).where(eq(projects.id, row.projectId)).get() : null;
  const media = row.mediaFileId ? db.select().from(mediaFiles).where(eq(mediaFiles.id, row.mediaFileId)).get() : null;
  return {
    ...row,
    projectName: project?.name ?? null,
    mediaName: media?.originalName ?? null,
  };
}

function pruneErrorCorrections() {
  const rows = db
    .select({ id: errorCorrections.id, status: errorCorrections.status })
    .from(errorCorrections)
    .orderBy(asc(errorCorrections.createdAt))
    .all();
  const overflow = rows.length - maxErrorCorrections;
  if (overflow <= 0) {
    return;
  }

  const lowPriorityIds = rows
    .filter((row) => row.status === "ignored" || row.status === "added")
    .slice(0, overflow)
    .map((row) => row.id);
  const remaining = overflow - lowPriorityIds.length;
  const fallbackIds =
    remaining > 0
      ? rows
          .filter((row) => !lowPriorityIds.includes(row.id))
          .slice(0, remaining)
          .map((row) => row.id)
      : [];
  const deleteIds = [...lowPriorityIds, ...fallbackIds];
  if (deleteIds.length > 0) {
    db.delete(errorCorrections).where(inArray(errorCorrections.id, deleteIds)).run();
  }
}
