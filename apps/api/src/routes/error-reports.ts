import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { clearErrorReports, createErrorReport, listErrorReports } from "../services/error-reports.js";

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

const createBodySchema = z.object({
  source: z.enum(["web", "api"]).default("web"),
  message: z.string().trim().min(1).max(2000),
  stack: z.string().max(8000).nullable().optional(),
  context: z.unknown().optional(),
  userAction: z.string().max(500).nullable().optional(),
});

export async function registerErrorReportRoutes(app: FastifyInstance) {
  app.get("/api/error-reports", async (request) => {
    const query = listQuerySchema.parse(request.query);
    return { items: listErrorReports(query.limit) };
  });

  app.post("/api/error-reports", async (request, reply) => {
    const body = createBodySchema.parse(request.body);
    const report = createErrorReport(body);
    return reply.code(201).send(report);
  });

  app.delete("/api/error-reports", async () => {
    return clearErrorReports();
  });
}
