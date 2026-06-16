import type { FastifyInstance } from "fastify";
import { createAuditLog } from "../services/audit.js";
import { createManualBackup, listBackups } from "../services/backups.js";

export async function registerBackupRoutes(app: FastifyInstance) {
  app.get("/api/backups", async () => listBackups());

  app.post("/api/backups/manual", async (request, reply) => {
    const backup = await createManualBackup();
    createAuditLog({
      action: "create",
      entityType: "backup",
      entityId: backup.id,
      entityName: backup.name,
      changes: { type: backup.type, copied: backup.copied },
    });
    return reply.code(201).send(backup);
  });
}
