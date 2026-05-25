import type { FastifyInstance } from "fastify";
import { buildMetrics } from "../services/metrics.js";

export async function registerMetricsRoutes(app: FastifyInstance) {
  app.get("/api/metrics", async () => {
    return buildMetrics();
  });
}
