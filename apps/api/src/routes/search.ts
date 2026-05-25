import type { FastifyInstance } from "fastify";
import { or, like, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { projects, mediaFiles, transcriptJobs, dictionaries, dictEntries } from "../db/schema.js";

const searchQuerySchema = z.object({
  q: z.string().trim().min(1),
  type: z.enum(["all", "projects", "transcripts", "dictionaries"]).optional().default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export async function registerSearchRoutes(app: FastifyInstance) {
  app.get("/api/search", async (request, reply) => {
    const query = searchQuerySchema.parse(request.query);
    const searchPattern = `%${query.q}%`;

    const results: Record<string, unknown[]> = {
      projects: [],
      transcripts: [],
      dictionaries: [],
    };

    // 搜索项目
    if (query.type === "all" || query.type === "projects") {
      const projectResults = db
        .select()
        .from(projects)
        .where(or(like(projects.name, searchPattern), like(projects.description, searchPattern)))
        .limit(query.limit)
        .all();
      results.projects = projectResults.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        type: "project",
        href: `/app/projects/${p.id}`,
      }));
    }

    // 搜索转写记录
    if (query.type === "all" || query.type === "transcripts") {
      const transcriptResults = db
        .select({
          id: transcriptJobs.id,
          mediaName: mediaFiles.originalName,
          projectName: projects.name,
          status: transcriptJobs.status,
          transport: transcriptJobs.transport,
        })
        .from(transcriptJobs)
        .innerJoin(mediaFiles, eq(transcriptJobs.mediaFileId, mediaFiles.id))
        .innerJoin(projects, eq(mediaFiles.projectId, projects.id))
        .where(like(mediaFiles.originalName, searchPattern))
        .limit(query.limit)
        .all();

      results.transcripts = transcriptResults.map((t) => ({
        id: t.id,
        name: t.mediaName,
        projectName: t.projectName,
        status: t.status,
        transport: t.transport,
        type: "transcript",
        href: `/app/jobs/${t.id}`,
      }));
    }

    // 搜索词典
    if (query.type === "all" || query.type === "dictionaries") {
      const dictResults = db
        .select()
        .from(dictionaries)
        .where(like(dictionaries.name, searchPattern))
        .limit(query.limit)
        .all();

      results.dictionaries = dictResults.map((d) => ({
        id: d.id,
        name: d.name,
        scope: d.scope,
        type: "dictionary",
        href: `/app/dictionaries/${d.id}`,
      }));
    }

    return reply.send(results);
  });
}
