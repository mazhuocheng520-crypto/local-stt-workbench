import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const paths = resolveApiPaths(currentDir, process.env);

export const packageRoot = paths.packageRoot;
export const workspaceRoot = paths.workspaceRoot;
export const dataDir = paths.dataDir;
export const databasePath = join(dataDir, "app.db");
export const projectsDataDir = join(dataDir, "projects");
export const referenceMaterialsDataDir = join(dataDir, "reference-materials");
export const logsDir = join(dataDir, "logs");
export const migrationsDir = paths.migrationsDir;

export function resolveApiPaths(
  moduleDir: string,
  env: Partial<Pick<NodeJS.ProcessEnv, "API_ROOT_DIR" | "WORKSPACE_ROOT" | "DATA_DIR" | "MIGRATIONS_DIR">>
) {
  const configuredPackageRoot = env.API_ROOT_DIR?.trim();
  const packageRoot = configuredPackageRoot ? resolve(configuredPackageRoot) : resolve(moduleDir, "..", "..");
  const configuredWorkspaceRoot = env.WORKSPACE_ROOT?.trim();
  const workspaceRoot = configuredWorkspaceRoot ? resolve(configuredWorkspaceRoot) : resolve(packageRoot, "..", "..");
  const configuredDataDir = env.DATA_DIR?.trim();
  const dataDir = configuredDataDir ? resolve(configuredDataDir) : join(workspaceRoot, "data");
  const configuredMigrationsDir = env.MIGRATIONS_DIR?.trim();
  const migrationsDir = configuredMigrationsDir ? resolve(configuredMigrationsDir) : join(packageRoot, "drizzle");

  return {
    packageRoot,
    workspaceRoot,
    dataDir,
    migrationsDir,
  };
}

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
