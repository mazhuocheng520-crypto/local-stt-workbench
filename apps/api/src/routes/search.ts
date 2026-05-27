import type { FastifyInstance } from "fastify";
import { and, eq, isNull, like, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  dictEntries,
  dictionaries,
  mediaFiles,
  personalMemories,
  projects,
  referenceMaterialFiles,
  referenceMaterialTerms,
  referenceMaterials,
  transcriptJobs,
  transcriptRevisions,
  transcriptSegments,
} from "../db/schema.js";

const searchQuerySchema = z.object({
  q: z.string().trim().min(1),
  type: z
    .enum(["all", "projects", "transcripts", "revisions", "dictionaries", "references", "memories"])
    .optional()
    .default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

type SearchItem = {
  id: string;
  name: string;
  description?: string | null;
  projectName?: string | null;
  type: string;
  href: string;
};

export async function registerSearchRoutes(app: FastifyInstance) {
  app.get("/api/search", async (request, reply) => {
    const query = searchQuerySchema.parse(request.query);
    const searchPattern = `%${query.q}%`;

    const results: Record<string, SearchItem[]> = {
      projects: [],
      transcripts: [],
      revisions: [],
      dictionaries: [],
      references: [],
      memories: [],
    };

    if (query.type === "all" || query.type === "projects") {
      const rows = db
        .select({
          id: projects.id,
          name: projects.name,
          description: projects.description,
        })
        .from(projects)
        .where(and(isNull(projects.deletedAt), or(like(projects.name, searchPattern), like(projects.description, searchPattern))))
        .limit(query.limit)
        .all();

      results.projects = rows.map((project) => ({
        id: project.id,
        name: project.name,
        description: project.description,
        type: "project",
        href: `/app/projects/${project.id}`,
      }));
    }

    if (query.type === "all" || query.type === "transcripts") {
      const rows = db
        .select({
          id: transcriptSegments.id,
          jobId: transcriptJobs.id,
          idx: transcriptSegments.idx,
          originalText: transcriptSegments.originalText,
          editedText: transcriptSegments.editedText,
          mediaName: mediaFiles.originalName,
          projectName: projects.name,
        })
        .from(transcriptSegments)
        .innerJoin(transcriptJobs, eq(transcriptSegments.transcriptJobId, transcriptJobs.id))
        .innerJoin(mediaFiles, eq(transcriptJobs.mediaFileId, mediaFiles.id))
        .innerJoin(projects, eq(mediaFiles.projectId, projects.id))
        .where(
          and(
            isNull(transcriptJobs.deletedAt),
            isNull(mediaFiles.deletedAt),
            isNull(projects.deletedAt),
            or(like(transcriptSegments.originalText, searchPattern), like(transcriptSegments.editedText, searchPattern))
          )
        )
        .limit(query.limit)
        .all();

      results.transcripts = rows.map((row) => ({
        id: row.id,
        name: `${row.mediaName} · 第 ${row.idx + 1} 段`,
        description: excerpt(row.editedText ?? row.originalText),
        projectName: row.projectName,
        type: "transcript",
        href: `/app/jobs/${row.jobId}`,
      }));
    }

    if (query.type === "all" || query.type === "revisions") {
      const rows = db
        .select({
          id: transcriptRevisions.id,
          jobId: transcriptJobs.id,
          mode: transcriptRevisions.mode,
          contentJson: transcriptRevisions.contentJson,
          resultJson: transcriptRevisions.resultJson,
          diff: transcriptRevisions.diff,
          mediaName: mediaFiles.originalName,
          projectName: projects.name,
        })
        .from(transcriptRevisions)
        .innerJoin(transcriptJobs, eq(transcriptRevisions.jobId, transcriptJobs.id))
        .innerJoin(mediaFiles, eq(transcriptJobs.mediaFileId, mediaFiles.id))
        .innerJoin(projects, eq(mediaFiles.projectId, projects.id))
        .where(
          and(
            eq(transcriptRevisions.status, "succeeded"),
            isNull(transcriptJobs.deletedAt),
            isNull(mediaFiles.deletedAt),
            isNull(projects.deletedAt),
            or(
              like(transcriptRevisions.contentJson, searchPattern),
              like(transcriptRevisions.resultJson, searchPattern),
              like(transcriptRevisions.diff, searchPattern)
            )
          )
        )
        .limit(query.limit)
        .all();

      results.revisions = rows.map((row) => ({
        id: row.id,
        name: `${row.mediaName} · AI 整理`,
        description: `模式：${row.mode}`,
        projectName: row.projectName,
        type: "revision",
        href: `/app/jobs/${row.jobId}`,
      }));
    }

    if (query.type === "all" || query.type === "dictionaries") {
      const dictionaryRows = db
        .select({
          id: dictionaries.id,
          name: dictionaries.name,
          description: dictionaries.description,
          scope: dictionaries.scope,
        })
        .from(dictionaries)
        .where(or(like(dictionaries.name, searchPattern), like(dictionaries.description, searchPattern)))
        .limit(query.limit)
        .all();

      const entryRows = db
        .select({
          id: dictEntries.id,
          dictionaryId: dictionaries.id,
          dictionaryName: dictionaries.name,
          pattern: dictEntries.pattern,
          replacement: dictEntries.replacement,
          note: dictEntries.note,
        })
        .from(dictEntries)
        .innerJoin(dictionaries, eq(dictEntries.dictId, dictionaries.id))
        .where(or(like(dictEntries.pattern, searchPattern), like(dictEntries.replacement, searchPattern), like(dictEntries.note, searchPattern)))
        .limit(query.limit)
        .all();

      results.dictionaries = dedupeById([
        ...dictionaryRows.map((dictionary) => ({
          id: dictionary.id,
          name: dictionary.name,
          description: dictionary.description ?? dictionary.scope,
          type: "dictionary",
          href: `/app/dictionaries/${dictionary.id}`,
        })),
        ...entryRows.map((entry) => ({
          id: `${entry.dictionaryId}:${entry.id}`,
          name: entry.pattern,
          description: `${entry.dictionaryName} → ${entry.replacement}`,
          type: "dictionary",
          href: `/app/dictionaries/${entry.dictionaryId}`,
        })),
      ]).slice(0, query.limit);
    }

    if (query.type === "all" || query.type === "references") {
      const materialRows = db
        .select({
          id: referenceMaterials.id,
          name: referenceMaterials.name,
          description: referenceMaterials.description,
        })
        .from(referenceMaterials)
        .where(or(like(referenceMaterials.name, searchPattern), like(referenceMaterials.description, searchPattern)))
        .limit(query.limit)
        .all();

      const termRows = db
        .select({
          id: referenceMaterialTerms.id,
          referenceId: referenceMaterials.id,
          referenceName: referenceMaterials.name,
          term: referenceMaterialTerms.term,
          source: referenceMaterialTerms.source,
        })
        .from(referenceMaterialTerms)
        .innerJoin(referenceMaterials, eq(referenceMaterialTerms.referenceId, referenceMaterials.id))
        .where(like(referenceMaterialTerms.term, searchPattern))
        .limit(query.limit)
        .all();

      const fileRows = db
        .select({
          id: referenceMaterialFiles.id,
          referenceId: referenceMaterials.id,
          referenceName: referenceMaterials.name,
          originalName: referenceMaterialFiles.originalName,
          extractedText: referenceMaterialFiles.extractedText,
        })
        .from(referenceMaterialFiles)
        .innerJoin(referenceMaterials, eq(referenceMaterialFiles.referenceId, referenceMaterials.id))
        .where(or(like(referenceMaterialFiles.originalName, searchPattern), like(referenceMaterialFiles.extractedText, searchPattern)))
        .limit(query.limit)
        .all();

      results.references = dedupeById([
        ...materialRows.map((material) => ({
          id: material.id,
          name: material.name,
          description: material.description,
          type: "reference",
          href: "/app/dictionaries",
        })),
        ...termRows.map((term) => ({
          id: `${term.referenceId}:${term.id}`,
          name: term.term,
          description: `${term.referenceName} · ${term.source === "manual" ? "手工词" : "AI 提取词"}`,
          type: "reference",
          href: "/app/dictionaries",
        })),
        ...fileRows.map((file) => ({
          id: `${file.referenceId}:${file.id}`,
          name: file.originalName,
          description: `${file.referenceName} · ${excerpt(file.extractedText)}`,
          type: "reference",
          href: "/app/dictionaries",
        })),
      ]).slice(0, query.limit);
    }

    if (query.type === "all" || query.type === "memories") {
      const rows = db
        .select({
          id: personalMemories.id,
          content: personalMemories.content,
          identity: personalMemories.identity,
          terminology: personalMemories.terminology,
          styleGuide: personalMemories.styleGuide,
        })
        .from(personalMemories)
        .where(
          or(
            like(personalMemories.content, searchPattern),
            like(personalMemories.identity, searchPattern),
            like(personalMemories.terminology, searchPattern),
            like(personalMemories.styleGuide, searchPattern)
          )
        )
        .limit(query.limit)
        .all();

      results.memories = rows.map((memory) => ({
        id: memory.id,
        name: "个人记忆",
        description: excerpt(`${memory.identity}\n${memory.terminology}\n${memory.styleGuide}\n${memory.content}`),
        type: "memory",
        href: "/app/dictionaries",
      }));
    }

    return reply.send(results);
  });
}

function excerpt(value?: string | null) {
  if (!value) {
    return null;
  }
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > 90 ? `${compact.slice(0, 90)}...` : compact;
}

function dedupeById<T extends { id: string }>(items: T[]) {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    result.push(item);
  }
  return result;
}
