import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const configuredDataDir = process.env.DATA_DIR?.trim();

export const workspaceRoot = join(currentDir, "..", "..", "..", "..");
export const dataDir = configuredDataDir ? resolve(configuredDataDir) : join(workspaceRoot, "data");
export const databasePath = join(dataDir, "app.db");
export const projectsDataDir = join(dataDir, "projects");
export const referenceMaterialsDataDir = join(dataDir, "reference-materials");
export const logsDir = join(dataDir, "logs");
export const migrationsDir = join(workspaceRoot, "apps", "api", "drizzle");

export function getProjectDataDir(projectId: string) {
  return join(projectsDataDir, projectId);
}

export function getProjectRawDir(projectId: string) {
  return join(getProjectDataDir(projectId), "raw");
}

export function getProjectAudioDir(projectId: string) {
  return join(getProjectDataDir(projectId), "audio");
}

export function getProjectAssetsDir(projectId: string) {
  return join(getProjectDataDir(projectId), "assets");
}

export function getReferenceMaterialFilesDir(referenceId: string) {
  return join(referenceMaterialsDataDir, referenceId);
}
