import {
  createDictEntryRequestSchema,
  createDictionaryRequestSchema,
  createProjectRequestSchema,
  batchJobSchema,
  backupRecordSchema,
  backupsResponseSchema,
  dictEntryListResponseSchema,
  dictEntrySchema,
  dictionarySchema,
  errorCorrectionListResponseSchema,
  errorCorrectionSchema,
  errorReportListResponseSchema,
  errorReportSchema,
  frequentTermsResponseSchema,
  healthResponseSchema,
  hotwordPreviewResponseSchema,
  mediaFileSchema,
  llmProfileSchema,
  llmProfileTestResponseSchema,
  projectDetailSchema,
  projectAssetSchema,
  projectTermListResponseSchema,
  projectTermSchema,
  projectListItemSchema,
  projectSchema,
  recentTranscriptJobSchema,
  settingsResponseSchema,
  personalMemorySchema,
  obsidianConfigSchema,
  pendingReviewActionsResponseSchema,
  promptTemplateSchema,
  upsertPromptTemplateRequestSchema,
  createReferenceMaterialRequestSchema,
  referenceMaterialSchema,
  referenceMaterialTermSchema,
  revisionEstimateSchema,
  transcriptRevisionSchema,
  transcriptJobSchema,
  transcriptSegmentSchema,
  type CreateProjectRequest,
  type CreateDictEntryRequest,
  type CreateDictionaryRequest,
  type BatchJob,
  type BackupRecord,
  type BackupsResponse,
  type DictEntry,
  type DictEntryListResponse,
  type Dictionary,
  type DictionaryKind,
  type DictionaryScope,
  type ErrorCorrection,
  type ErrorCorrectionListResponse,
  type ErrorReport,
  type ErrorReportListResponse,
  type FrequentTermsResponse,
  type HealthResponse,
  type HotwordPreviewResponse,
  type HotwordReviewStatus,
  type LlmProfile,
  type LlmProfileTestResponse,
  type LlmProviderKind,
  type MediaFile,
  type PersonalMemory,
  type ObsidianConfig,
  type ObsidianSyncOptions,
  type PendingReviewActionsResponse,
  type PromptTemplate,
  type Project,
  type ProjectAsset,
  type ProjectListItem,
  type ReferenceMaterial,
  type ReferenceMaterialTerm,
  type CreateReferenceMaterialRequest,
  type ProjectTerm,
  type ProjectTermListResponse,
  type ProjectDetail,
  type RecentTranscriptJob,
  type RevisionEstimate,
  type SettingsResponse,
  type TranscriptJob,
  type TranscriptRevision,
  type TranscriptRevisionDiffItem,
  type TranscriptRevisionMode,
  type TranscriptSegment,
  type TranscriptTransport,
  type UpsertPromptTemplateRequest,
} from "@local-stt/shared";
import { readFriendlyResponseError, readFriendlyXhrError, toUserErrorMessage } from "./error-messages";
import { apiUrl } from "./api-url";

export { apiUrl } from "./api-url";
export type { BackupRecord, BackupsResponse };

const maxMediaUploadBytes = 2 * 1024 * 1024 * 1024;
const maxProjectAssetUploadBytes = 50 * 1024 * 1024;
const localClientHeaderName = "X-Local-STT-Client";
const localClientHeaderValue = "web";
const safeHttpMethods = new Set(["GET", "HEAD", "OPTIONS"]);

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = withLocalClientHeader(init);
  if (init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(apiUrl(url), {
      ...init,
      headers,
    });
  } catch (error) {
    throw new Error(toUserErrorMessage(error));
  }

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new Error("服务处理失败，请稍后重试");
  }
}

export async function listProjects(): Promise<ProjectListItem[]> {
  const data = await requestJson<unknown>("/api/projects");
  return projectListItemSchema.array().parse(data);
}

export async function getHealth(): Promise<HealthResponse> {
  const data = await requestJson<unknown>("/api/health");
  return healthResponseSchema.parse(data);
}

export async function listRecentTranscriptJobs(): Promise<RecentTranscriptJob[]> {
  const data = await requestJson<unknown>("/api/projects/recent-jobs");
  return recentTranscriptJobSchema.array().parse(data);
}

export async function getProject(id: string): Promise<ProjectDetail> {
  const data = await requestJson<unknown>(`/api/projects/${id}`);
  return projectDetailSchema.parse(data);
}

export async function createProject(input: CreateProjectRequest): Promise<Project> {
  const body = createProjectRequestSchema.parse(input);
  const data = await requestJson<unknown>("/api/projects", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return projectSchema.parse(data);
}

export async function deleteProject(id: string): Promise<void> {
  const response = await safeFetch(`/api/projects/${id}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function batchDeleteProjects(ids: string[]): Promise<{ deletedCount: number; deletedIds: string[] }> {
  const data = await requestJson("/api/projects/batch", {
    method: "DELETE",
    body: JSON.stringify({ ids }),
  });
  return data as { deletedCount: number; deletedIds: string[] };
}

export type TrashProject = Project & { mediaCount: number; deletedAt: string | null };
export type TrashMediaFile = MediaFile & { projectName: string; deletedAt: string | null };
export type TrashListResponse = {
  projects: TrashProject[];
  mediaFiles: TrashMediaFile[];
  total: number;
};

export async function listTrash(): Promise<TrashListResponse> {
  return requestJson("/api/trash");
}

export async function restoreTrashProject(id: string): Promise<{ restored: boolean; id: string }> {
  return requestJson(`/api/trash/projects/${id}/restore`, { method: "POST" });
}

export async function permanentlyDeleteTrashProject(id: string): Promise<void> {
  const response = await safeFetch(`/api/trash/projects/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function restoreTrashMedia(id: string): Promise<{ restored: boolean; id: string }> {
  return requestJson(`/api/trash/media/${id}/restore`, { method: "POST" });
}

export async function permanentlyDeleteTrashMedia(id: string): Promise<void> {
  const response = await safeFetch(`/api/trash/media/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function listDictionaries(filters: { scope?: DictionaryScope; kind?: DictionaryKind; projectId?: string } = {}): Promise<Dictionary[]> {
  const params = new URLSearchParams();
  if (filters.scope) {
    params.set("scope", filters.scope);
  }
  if (filters.kind) {
    params.set("kind", filters.kind);
  }
  if (filters.projectId) {
    params.set("projectId", filters.projectId);
  }
  const query = params.toString();
  const data = await requestJson<unknown>(`/api/dictionaries${query ? `?${query}` : ""}`);
  return dictionarySchema.array().parse(data);
}

export async function createDictionary(input: CreateDictionaryRequest): Promise<Dictionary> {
  const body = createDictionaryRequestSchema.parse(input);
  const data = await requestJson<unknown>("/api/dictionaries", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return dictionarySchema.parse(data);
}

export async function getDictionary(id: string): Promise<Dictionary> {
  const data = await requestJson<unknown>(`/api/dictionaries/${id}`);
  return dictionarySchema.parse(data);
}

export async function updateDictionary(id: string, input: Partial<CreateDictionaryRequest>): Promise<Dictionary> {
  const data = await requestJson<unknown>(`/api/dictionaries/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return dictionarySchema.parse(data);
}

export async function deleteDictionary(id: string): Promise<void> {
  const response = await safeFetch(`/api/dictionaries/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function listProjectDictionaries(projectId: string): Promise<Dictionary[]> {
  const data = await requestJson<unknown>(`/api/projects/${projectId}/dictionaries`);
  return dictionarySchema.array().parse(data);
}

export async function setProjectDictionaries(projectId: string, dictionaryIds: string[]): Promise<Dictionary[]> {
  const data = await requestJson<unknown>(`/api/projects/${projectId}/dictionaries`, {
    method: "PUT",
    body: JSON.stringify({ dictionaryIds }),
  });
  return dictionarySchema.array().parse(data);
}

export async function listDictionaryEntries(
  dictionaryId: string,
  options: { q?: string; page?: number; size?: number } = {}
): Promise<DictEntryListResponse> {
  const params = new URLSearchParams();
  if (options.q) {
    params.set("q", options.q);
  }
  if (options.page) {
    params.set("page", String(options.page));
  }
  if (options.size) {
    params.set("size", String(options.size));
  }
  const query = params.toString();
  const data = await requestJson<unknown>(`/api/dictionaries/${dictionaryId}/entries${query ? `?${query}` : ""}`);
  return dictEntryListResponseSchema.parse(data);
}

export async function createDictionaryEntry(dictionaryId: string, input: CreateDictEntryRequest): Promise<DictEntry> {
  const body = createDictEntryRequestSchema.parse(input);
  const data = await requestJson<unknown>(`/api/dictionaries/${dictionaryId}/entries`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return dictEntrySchema.parse(data);
}

export async function updateDictionaryEntry(id: string, input: Partial<CreateDictEntryRequest>): Promise<DictEntry> {
  const data = await requestJson<unknown>(`/api/entries/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return dictEntrySchema.parse(data);
}

export async function deleteDictionaryEntry(id: string): Promise<void> {
  const response = await safeFetch(`/api/entries/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function bulkCreateDictionaryEntries(
  dictionaryId: string,
  entries: CreateDictEntryRequest[],
  onConflict: "skip" | "overwrite" = "skip"
): Promise<{ created: number; updated: number; skipped: number }> {
  return requestJson(`/api/dictionaries/${dictionaryId}/entries/bulk?onConflict=${onConflict}`, {
    method: "POST",
    body: JSON.stringify({ entries }),
  });
}

export async function dryRunDictionaryEntries(
  dictionaryId: string,
  entries: CreateDictEntryRequest[]
): Promise<DictionaryImportDryRun> {
  return requestJson(`/api/dictionaries/${dictionaryId}/entries/bulk?dryRun=true`, {
    method: "POST",
    body: JSON.stringify({ entries }),
  });
}

export async function importDictionaryCsv(
  dictionaryId: string,
  file: File,
  onConflict: "skip" | "overwrite" = "skip"
): Promise<{ created: number; updated: number; skipped: number }> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await safeFetch(`/api/dictionaries/${dictionaryId}/import?onConflict=${onConflict}`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return response.json() as Promise<{ created: number; updated: number; skipped: number }>;
}

export type DictionaryImportDryRun = {
  total: number;
  conflictCount: number;
  conflicts: Array<{
    pattern: string;
    replacement: string;
    existingReplacement: string;
    source: "database" | "file";
  }>;
};

export async function dryRunImportDictionaryCsv(dictionaryId: string, file: File): Promise<DictionaryImportDryRun> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await safeFetch(`/api/dictionaries/${dictionaryId}/import?dryRun=true`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return response.json() as Promise<DictionaryImportDryRun>;
}

export async function exportDictionaryCsv(dictionaryId: string): Promise<{ blob: Blob; filename: string }> {
  const response = await safeFetch(`/api/dictionaries/${dictionaryId}/export?format=csv`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return {
    blob: await response.blob(),
    filename: readDownloadFilename(response.headers.get("Content-Disposition")) ?? "dictionary.csv",
  };
}

export async function listErrorCorrections(status: "pending" | "ignored" | "added" = "pending"): Promise<ErrorCorrectionListResponse> {
  const params = new URLSearchParams({ status });
  const data = await requestJson<unknown>(`/api/error-corrections?${params.toString()}`);
  return errorCorrectionListResponseSchema.parse(data);
}

export async function ignoreErrorCorrection(id: string): Promise<ErrorCorrection> {
  const data = await requestJson<unknown>(`/api/error-corrections/${id}/ignore`, { method: "POST" });
  return errorCorrectionSchema.parse(data);
}

export async function addErrorCorrectionToDictionary(id: string, dictId: string, word: string): Promise<ErrorCorrection> {
  const data = await requestJson<unknown>(`/api/error-corrections/${id}/add-to-dictionary`, {
    method: "POST",
    body: JSON.stringify({ dictId, word }),
  });
  return errorCorrectionSchema.parse(data);
}

export async function listErrorReports(limit = 20): Promise<ErrorReportListResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  const data = await requestJson<unknown>(`/api/error-reports?${params.toString()}`);
  return errorReportListResponseSchema.parse(data);
}

export async function createErrorReport(input: {
  source?: "web" | "api";
  message: string;
  stack?: string | null;
  context?: unknown;
  userAction?: string | null;
}): Promise<ErrorReport> {
  const data = await requestJson<unknown>("/api/error-reports", {
    method: "POST",
    body: JSON.stringify({ source: "web", ...input }),
  });
  return errorReportSchema.parse(data);
}

export async function clearErrorReports(): Promise<{ deleted: boolean }> {
  return requestJson("/api/error-reports", { method: "DELETE" });
}

export type SystemMetrics = {
  database: Record<string, number>;
  disk: {
    totalBytes: number;
    byDirectory: Record<string, number>;
  };
  jobs: {
    total: number;
    pending: number;
    running: number;
    succeeded: number;
    failed: number;
  };
  recent7Days: Array<{
    date: string;
    transcriptionCount: number;
    totalDurationSec: number;
    totalSegments: number;
  }>;
  system: {
    nodeVersion: string;
    platform: string;
    arch: string;
    uptimeSec: number;
    memory: Record<string, number>;
    dataDir: string;
  };
};

export async function getMetrics(): Promise<SystemMetrics> {
  return requestJson("/api/metrics");
}

export async function listBackups(): Promise<BackupsResponse> {
  const data = await requestJson<unknown>("/api/backups");
  return backupsResponseSchema.parse(data);
}

export async function createManualBackup(): Promise<BackupRecord> {
  const data = await requestJson<unknown>("/api/backups/manual", { method: "POST" });
  return backupRecordSchema.parse(data);
}

export async function getMedia(id: string): Promise<MediaFile> {
  const data = await requestJson<unknown>(`/api/media/${id}`);
  return mediaFileSchema.parse(data);
}

export async function getSettings(): Promise<SettingsResponse> {
  const data = await requestJson<unknown>("/api/settings");
  return settingsResponseSchema.parse(data);
}

export async function saveSettings(settings: Record<string, string>): Promise<SettingsResponse> {
  const data = await requestJson<unknown>("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ settings }),
  });
  return settingsResponseSchema.parse(data);
}

export async function testAsrSettings(): Promise<{ ok: boolean; message?: string }> {
  return requestJson("/api/settings/test-asr", { method: "POST" });
}

export async function testTosSettings(): Promise<{ ok: boolean; message?: string }> {
  return requestJson("/api/settings/test-tos", { method: "POST" });
}

export async function testLlmSettings(): Promise<{ ok: boolean; message?: string }> {
  return requestJson("/api/settings/test-llm", { method: "POST" });
}

export type OpenAIOAuthStatusResponse = {
  success: true;
  data: {
    connected: boolean;
    account_id: string | null;
  };
};

export type OpenAIOAuthAuthorizeResponse = {
  success: true;
  data: {
    auth_url: string;
    state: string;
  };
};

export async function getOpenAIOAuthStatus(): Promise<OpenAIOAuthStatusResponse> {
  return requestJson("/api/settings/openai-oauth/status");
}

export async function authorizeOpenAIOAuth(): Promise<OpenAIOAuthAuthorizeResponse> {
  return requestJson("/api/settings/openai-oauth/authorize", { method: "POST" });
}

export async function disconnectOpenAIOAuth(): Promise<{ success: true }> {
  return requestJson("/api/settings/openai-oauth/disconnect", { method: "POST" });
}

export type UpsertLlmProfileRequest = {
  name: string;
  providerKind: LlmProviderKind;
  apiKey?: string | null;
  endpoint?: string | null;
  model?: string | null;
  thinkingEnabled?: boolean | null;
  notes?: string | null;
  isDefault?: boolean;
};

export async function listLlmProfiles(): Promise<LlmProfile[]> {
  const data = await requestJson<unknown>("/api/llm-profiles");
  return llmProfileSchema.array().parse(data);
}

export async function createLlmProfile(input: UpsertLlmProfileRequest): Promise<LlmProfile> {
  const data = await requestJson<unknown>("/api/llm-profiles", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return llmProfileSchema.parse(data);
}

export async function updateLlmProfile(id: string, input: Partial<UpsertLlmProfileRequest>): Promise<LlmProfile> {
  const data = await requestJson<unknown>(`/api/llm-profiles/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return llmProfileSchema.parse(data);
}

export async function deleteLlmProfile(id: string): Promise<void> {
  const response = await safeFetch(`/api/llm-profiles/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function setDefaultLlmProfile(id: string): Promise<LlmProfile> {
  const data = await requestJson<unknown>(`/api/llm-profiles/${id}/set-default`, { method: "POST" });
  return llmProfileSchema.parse(data);
}

export async function testLlmProfile(id: string): Promise<LlmProfileTestResponse> {
  const data = await requestJson<unknown>(`/api/llm-profiles/${id}/test`, { method: "POST" });
  return llmProfileTestResponseSchema.parse(data);
}

export async function testLlmProfileDraft(input: UpsertLlmProfileRequest): Promise<{ ok: boolean; message: string }> {
  return requestJson("/api/llm-profiles/test", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function getPersonalMemory(): Promise<PersonalMemory> {
  const data = await requestJson<unknown>("/api/personal-memory");
  return personalMemorySchema.parse(data);
}

export async function savePersonalMemory(
  content: string,
  sections?: { identity?: string; terminology?: string; styleGuide?: string }
): Promise<PersonalMemory> {
  const data = await requestJson<unknown>("/api/personal-memory", {
    method: "PUT",
    body: JSON.stringify({ content, ...sections }),
  });
  return personalMemorySchema.parse(data);
}

export async function listPromptTemplates(): Promise<PromptTemplate[]> {
  const data = await requestJson<unknown>("/api/prompt-templates");
  return promptTemplateSchema.array().parse(data);
}

export async function createPromptTemplate(input: UpsertPromptTemplateRequest): Promise<PromptTemplate> {
  const body = upsertPromptTemplateRequestSchema.parse(input);
  const data = await requestJson<unknown>("/api/prompt-templates", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return promptTemplateSchema.parse(data);
}

export async function updatePromptTemplate(id: string, input: UpsertPromptTemplateRequest): Promise<PromptTemplate> {
  const body = upsertPromptTemplateRequestSchema.parse(input);
  const data = await requestJson<unknown>(`/api/prompt-templates/${id}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
  return promptTemplateSchema.parse(data);
}

export async function duplicatePromptTemplate(id: string): Promise<PromptTemplate> {
  const data = await requestJson<unknown>(`/api/prompt-templates/${id}/duplicate`, { method: "POST" });
  return promptTemplateSchema.parse(data);
}

export async function deletePromptTemplate(id: string): Promise<void> {
  const response = await safeFetch(`/api/prompt-templates/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function transcribeMedia(id: string, transport: TranscriptTransport = "standard"): Promise<TranscriptJob> {
  const data = await requestJson<unknown>(`/api/media/${id}/transcribe`, {
    method: "POST",
    body: JSON.stringify({ transport }),
  });
  return transcriptJobSchema.parse(data);
}

export async function transcribeMediaWithDictionaries(
  id: string,
  transport: TranscriptTransport = "standard",
  dictionaryIds: string[] = [],
  includeProjectTerms = true
): Promise<TranscriptJob> {
  const data = await requestJson<unknown>(`/api/media/${id}/transcribe`, {
    method: "POST",
    body: JSON.stringify({ transport, dictionaryIds, includeProjectTerms }),
  });
  return transcriptJobSchema.parse(data);
}

export async function getProjectHotwordPreview(
  projectId: string,
  options: { dictionaryIds?: string[]; includeProjectTerms?: boolean } = {}
): Promise<HotwordPreviewResponse> {
  const params = new URLSearchParams();
  for (const dictionaryId of options.dictionaryIds ?? []) {
    params.append("dictionaryIds", dictionaryId);
  }
  if (typeof options.includeProjectTerms === "boolean") {
    params.set("includeProjectTerms", String(options.includeProjectTerms));
  }
  const query = params.toString();
  const data = await requestJson<unknown>(`/api/projects/${projectId}/hotwords/preview${query ? `?${query}` : ""}`);
  return hotwordPreviewResponseSchema.parse(data);
}

export async function listProjectAssets(projectId: string): Promise<ProjectAsset[]> {
  const data = await requestJson<unknown>(`/api/projects/${projectId}/assets`);
  return projectAssetSchema.array().parse(data);
}

export async function getProjectAsset(id: string): Promise<ProjectAsset> {
  const data = await requestJson<unknown>(`/api/assets/${id}`);
  return projectAssetSchema.parse(data);
}

export async function reextractProjectAsset(id: string): Promise<ProjectAsset> {
  const data = await requestJson<unknown>(`/api/assets/${id}/reextract`, { method: "POST" });
  return projectAssetSchema.parse(data);
}

export async function deleteProjectAsset(id: string): Promise<void> {
  const response = await safeFetch(`/api/assets/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function listProjectTerms(
  projectId: string,
  options: { enabled?: boolean; source?: "extracted" | "manual"; q?: string; page?: number; size?: number } = {}
): Promise<ProjectTermListResponse> {
  const params = new URLSearchParams();
  if (typeof options.enabled === "boolean") {
    params.set("enabled", String(options.enabled));
  }
  if (options.source) {
    params.set("source", options.source);
  }
  if (options.q) {
    params.set("q", options.q);
  }
  if (options.page) {
    params.set("page", String(options.page));
  }
  if (options.size) {
    params.set("size", String(options.size));
  }
  const query = params.toString();
  const data = await requestJson<unknown>(`/api/projects/${projectId}/terms${query ? `?${query}` : ""}`);
  return projectTermListResponseSchema.parse(data);
}

export async function listReferenceMaterials(options: { q?: string } = {}): Promise<ReferenceMaterial[]> {
  const params = new URLSearchParams();
  if (options.q) {
    params.set("q", options.q);
  }
  const query = params.toString();
  const data = await requestJson<unknown>(`/api/reference-materials${query ? `?${query}` : ""}`);
  return referenceMaterialSchema.array().parse(data);
}

export async function createReferenceMaterial(input: CreateReferenceMaterialRequest): Promise<ReferenceMaterial> {
  const body = createReferenceMaterialRequestSchema.parse(input);
  const data = await requestJson<unknown>("/api/reference-materials", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return referenceMaterialSchema.parse(data);
}

export function uploadReferenceMaterialFile(referenceId: string, file: File, onProgress: (progress: number) => void): Promise<ReferenceMaterial> {
  return new Promise((resolve, reject) => {
    if (file.size > maxProjectAssetUploadBytes) {
      reject(new Error("参考资料不能超过 50MB，请先压缩后再上传。"));
      return;
    }

    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(readXhrError(xhr)));
        return;
      }

      try {
        resolve(referenceMaterialSchema.parse(JSON.parse(xhr.responseText)));
      } catch (error) {
        reject(new Error(toUserErrorMessage(error)));
      }
    };

    xhr.onerror = () => reject(new Error("网络异常，请检查连接后重试"));
    xhr.open("POST", apiUrl(`/api/reference-materials/${referenceId}/files`));
    xhr.setRequestHeader(localClientHeaderName, localClientHeaderValue);
    xhr.send(formData);
  });
}

export async function listProjectReferences(projectId: string): Promise<ReferenceMaterial[]> {
  const data = await requestJson<unknown>(`/api/projects/${projectId}/references`);
  return referenceMaterialSchema.array().parse(data);
}

export async function setProjectReferences(projectId: string, referenceIds: string[]): Promise<ReferenceMaterial[]> {
  const data = await requestJson<unknown>(`/api/projects/${projectId}/references`, {
    method: "PUT",
    body: JSON.stringify({ referenceIds }),
  });
  return referenceMaterialSchema.array().parse(data);
}

export async function createProjectTerms(projectId: string, terms: string[]): Promise<ProjectTermListResponse> {
  const data = await requestJson<unknown>(`/api/projects/${projectId}/terms`, {
    method: "POST",
    body: JSON.stringify({ terms }),
  });
  return projectTermListResponseSchema.parse(data);
}

export async function updateProjectTerm(
  id: string,
  input: { enabled?: boolean; term?: string; reviewStatus?: HotwordReviewStatus }
): Promise<ProjectTerm> {
  const data = await requestJson<unknown>(`/api/terms/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return projectTermSchema.parse(data);
}

export async function updateReferenceMaterialTerm(
  id: string,
  input: { enabled?: boolean; term?: string; reviewStatus?: HotwordReviewStatus }
): Promise<ReferenceMaterialTerm> {
  const data = await requestJson<unknown>(`/api/reference-material-terms/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return referenceMaterialTermSchema.parse(data);
}

export async function deleteProjectTerm(id: string): Promise<void> {
  const response = await safeFetch(`/api/terms/${id}`, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
}

export async function bulkProjectTermsToDictionary(
  projectId: string,
  termIds: string[],
  targetDictId: string
): Promise<{ created: number; skipped: number; total: number }> {
  return requestJson(`/api/projects/${projectId}/terms/bulk-to-dict`, {
    method: "POST",
    body: JSON.stringify({ termIds, targetDictId }),
  });
}

export async function getJob(id: string): Promise<TranscriptJob> {
  const data = await requestJson<unknown>(`/api/jobs/${id}`);
  return transcriptJobSchema.parse(data);
}

export async function getJobSegments(
  id: string,
  options: { cursor?: number; limit?: number } = {}
): Promise<TranscriptSegment[]> {
  const params = new URLSearchParams();
  if (typeof options.cursor === "number") {
    params.set("cursor", String(options.cursor));
  }
  if (typeof options.limit === "number") {
    params.set("limit", String(options.limit));
  }
  const query = params.toString();
  const data = await requestJson<unknown>(`/api/jobs/${id}/segments${query ? `?${query}` : ""}`);
  return transcriptSegmentSchema.array().parse(data);
}

export async function getFrequentTerms(id: string, threshold = 8, options: { aiFilter?: boolean } = {}): Promise<FrequentTermsResponse> {
  const params = new URLSearchParams({ threshold: String(threshold) });
  params.set("aiFilter", String(options.aiFilter === true));
  const data = await requestJson<unknown>(`/api/jobs/${id}/frequent-terms?${params.toString()}`);
  return frequentTermsResponseSchema.parse(data);
}

export async function listJobPendingActions(id: string): Promise<PendingReviewActionsResponse> {
  const data = await requestJson<unknown>(`/api/jobs/${id}/pending-actions`);
  return pendingReviewActionsResponseSchema.parse(data);
}

export async function batchReplaceJobTerm(
  id: string,
  from: string,
  to: string
): Promise<{ updatedCount: number; segments: TranscriptSegment[] }> {
  const data = await requestJson<unknown>(`/api/jobs/${id}/segments/batch-replace`, {
    method: "POST",
    body: JSON.stringify({ from, to }),
  });
  return {
    updatedCount: Number((data as { updatedCount?: unknown }).updatedCount ?? 0),
    segments: transcriptSegmentSchema.array().parse((data as { segments?: unknown }).segments ?? []),
  };
}

export async function updateSegment(id: string, editedText: string | null): Promise<TranscriptSegment> {
  const data = await requestJson<unknown>(`/api/segments/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ editedText }),
  });
  return transcriptSegmentSchema.parse(data);
}

export async function updateSegmentMark(
  id: string,
  input: { isMarked?: boolean; reviewerNote?: string | null }
): Promise<TranscriptSegment> {
  const data = await requestJson<unknown>(`/api/segments/${id}/mark`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return transcriptSegmentSchema.parse(data);
}

export async function listJobHighlights(id: string): Promise<TranscriptSegment[]> {
  const data = await requestJson<unknown>(`/api/jobs/${id}/highlights`);
  return transcriptSegmentSchema.array().parse(data);
}

export async function exportJobHighlights(id: string): Promise<{ blob: Blob; filename: string }> {
  const response = await safeFetch(`/api/jobs/${id}/highlights/export`, { method: "POST" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return {
    blob: await response.blob(),
    filename: readDownloadFilename(response.headers.get("Content-Disposition")) ?? "highlights.md",
  };
}

export type TranscriptExportFormat = "md" | "txt" | "srt" | "vtt";
export type TranscriptExportOptions = {
  includeSummary: boolean;
  includeAiDraft: boolean;
  includeOriginalSegments: boolean;
  includeHighlights: boolean;
  highlightsOnly: boolean;
  includeSpeakerLabels: boolean;
  includeTimestamps: boolean;
};

export async function exportJobFile(
  id: string,
  format: TranscriptExportFormat,
  options?: TranscriptExportOptions
): Promise<{ blob: Blob; filename: string }> {
  const response = await safeFetch(`/api/jobs/${id}/export`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ format, options }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return {
    blob: await response.blob(),
    filename: readDownloadFilename(response.headers.get("Content-Disposition")) ?? `transcript.${format}`,
  };
}

export async function recordPendingAction(
  id: string,
  input: {
    action: "add_to_dictionary" | "ignore" | "jump";
    term?: string;
    segmentId?: string;
    dictionaryId?: string;
    source?: "frequent_term" | "doubt";
  }
): Promise<void> {
  await requestJson(`/api/jobs/${id}/pending-actions`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type ConfirmPendingTermInput = {
  term: string;
  dictionaryTerm?: string;
  replacement?: {
    from: string;
    to: string;
  };
  segmentId: string;
  dictionaryId: string;
  source: "frequent_term" | "doubt";
};

export type ConfirmPendingTermsResult = {
  items: ConfirmPendingTermInput[];
  created: number;
  updated: number;
  skipped: number;
  updatedSegments: TranscriptSegment[];
  replacementMisses: Array<{ segmentId: string; from: string; to: string }>;
};

export async function confirmPendingTermsToDictionary(
  id: string,
  items: ConfirmPendingTermInput[]
): Promise<ConfirmPendingTermsResult> {
  return requestJson(`/api/jobs/${id}/pending-actions/confirm-to-dictionary`, {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

export async function estimateJobRevision(
  id: string,
  mode: TranscriptRevisionMode = "polished",
  profileId?: string | null,
  context?: { dictionaryIds?: string[]; referenceIds?: string[] }
): Promise<RevisionEstimate> {
  const data = await requestJson<unknown>(`/api/jobs/${id}/revisions/estimate`, {
    method: "POST",
    body: JSON.stringify({ mode, profileId, ...context }),
  });
  return revisionEstimateSchema.parse(data);
}

export async function createFullRevision(
  id: string,
  mode: TranscriptRevisionMode = "polished",
  templateId?: string,
  profileId?: string | null,
  context?: { dictionaryIds?: string[]; referenceIds?: string[] }
): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/jobs/${id}/revisions/full`, {
    method: "POST",
    body: JSON.stringify({ mode, templateId, profileId, ...context }),
  });
  return transcriptRevisionSchema.parse(data);
}

export async function createSegmentRevision(
  id: string,
  mode: TranscriptRevisionMode = "verbatim",
  profileId?: string | null
): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/segments/${id}/revisions`, {
    method: "POST",
    body: JSON.stringify({ mode, profileId }),
  });
  return transcriptRevisionSchema.parse(data);
}

export async function cancelRevision(id: string): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/revisions/${id}/cancel`, {
    method: "POST",
  });
  return transcriptRevisionSchema.parse(data);
}

export async function retryFailedRevisionBatches(id: string): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/revisions/${id}/retry-failed-batches`, {
    method: "POST",
  });
  return transcriptRevisionSchema.parse(data);
}

export async function listJobRevisions(id: string): Promise<TranscriptRevision[]> {
  const data = await requestJson<unknown>(`/api/jobs/${id}/revisions`);
  return transcriptRevisionSchema.array().parse(data);
}

export async function updateRevisionDiff(
  id: string,
  items: Array<Pick<TranscriptRevisionDiffItem, "segmentId" | "accepted">>
): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/revisions/${id}/diff`, {
    method: "PATCH",
    body: JSON.stringify({ items }),
  });
  return transcriptRevisionSchema.parse(data);
}

export async function acceptHallucinationSegment(id: string, segmentId: string): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/revisions/${id}/hallucinations/accept`, {
    method: "POST",
    body: JSON.stringify({ segmentId }),
  });
  return transcriptRevisionSchema.parse(data);
}

export async function rejectHallucinationSegment(id: string, segmentId: string): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/revisions/${id}/hallucinations/reject`, {
    method: "POST",
    body: JSON.stringify({ segmentId }),
  });
  return transcriptRevisionSchema.parse(data);
}

export async function regenerateHallucinationSegment(id: string, segmentId: string): Promise<TranscriptRevision> {
  const data = await requestJson<unknown>(`/api/revisions/${id}/hallucinations/regenerate`, {
    method: "POST",
    body: JSON.stringify({ segmentId }),
  });
  return transcriptRevisionSchema.parse(data);
}

export async function applyRevision(id: string): Promise<{ applied: number }> {
  return requestJson(`/api/revisions/${id}/apply`, { method: "POST" });
}

export function uploadMedia(projectId: string, file: File, onProgress: (progress: number) => void): Promise<MediaFile> {
  return new Promise((resolve, reject) => {
    if (file.size > maxMediaUploadBytes) {
      reject(new Error("文件不能超过 2GB，请先压缩或拆分后再上传。"));
      return;
    }

    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(readXhrError(xhr)));
        return;
      }

      try {
        resolve(mediaFileSchema.parse(JSON.parse(xhr.responseText)));
      } catch (error) {
        reject(new Error(toUserErrorMessage(error)));
      }
    };

    xhr.onerror = () => reject(new Error("网络异常，请检查连接后重试"));
    xhr.open("POST", apiUrl(`/api/projects/${projectId}/media`));
    xhr.setRequestHeader(localClientHeaderName, localClientHeaderValue);
    xhr.send(formData);
  });
}

export type ImportUrlPlatform = "douyin" | "bilibili" | "xiaoyuzhou" | "ximalaya" | "zhihu" | "youtube" | "generic";
export type UrlImportCookiesSource = "browser:firefox" | "browser:chrome" | "browser:edge" | "file" | "none";

export async function importMediaFromUrl(input: {
  projectId: string;
  url: string;
  overwrite?: boolean;
  autoTranscribe?: boolean;
  transport?: "standard" | "flash";
  dictionaryIds?: string[];
  includeProjectTerms?: boolean;
  cookiesSource?: UrlImportCookiesSource;
}): Promise<MediaFile> {
  const data = await requestJson<unknown>(`/api/projects/${input.projectId}/media/import-url`, {
    method: "POST",
    body: JSON.stringify({
      url: input.url,
      overwrite: input.overwrite,
      autoTranscribe: input.autoTranscribe,
      transport: input.transport,
      dictionaryIds: input.dictionaryIds,
      includeProjectTerms: input.includeProjectTerms,
      cookiesSource: input.cookiesSource,
    }),
  });
  return mediaFileSchema.parse(data);
}

export async function uploadUrlImportCookies(file: File): Promise<{ ok: boolean; cookiesSource: UrlImportCookiesSource; configured: boolean }> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await safeFetch("/api/url-import/cookies", {
    method: "POST",
    body: formData,
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return (await response.json()) as { ok: boolean; cookiesSource: UrlImportCookiesSource; configured: boolean };
}

export async function testUrlImportCookies(input: { url: string; cookiesSource?: UrlImportCookiesSource }) {
  return requestJson<{ ok: boolean; title: string; durationSec: number | null; uploader: string | null }>("/api/url-import/test-cookies", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function uploadProjectAsset(projectId: string, file: File, onProgress: (progress: number) => void): Promise<ProjectAsset> {
  return new Promise((resolve, reject) => {
    if (file.size > maxProjectAssetUploadBytes) {
      reject(new Error("参考资料不能超过 50MB，请先压缩后再上传。"));
      return;
    }

    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(readXhrError(xhr)));
        return;
      }

      try {
        resolve(projectAssetSchema.parse(JSON.parse(xhr.responseText)));
      } catch (error) {
        reject(new Error(toUserErrorMessage(error)));
      }
    };

    xhr.onerror = () => reject(new Error("网络异常，请检查连接后重试"));
    xhr.open("POST", apiUrl(`/api/projects/${projectId}/assets`));
    xhr.setRequestHeader(localClientHeaderName, localClientHeaderValue);
    xhr.send(formData);
  });
}

async function readErrorMessage(response: Response) {
  return readFriendlyResponseError(response);
}

function readXhrError(xhr: XMLHttpRequest) {
  return readFriendlyXhrError(xhr);
}

async function safeFetch(input: RequestInfo | URL, init?: RequestInit) {
  try {
    return await fetch(typeof input === "string" ? apiUrl(input) : input, {
      ...init,
      headers: withLocalClientHeader(init),
    });
  } catch (error) {
    throw new Error(toUserErrorMessage(error));
  }
}

function withLocalClientHeader(init?: RequestInit) {
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? "GET").toUpperCase();
  if (!safeHttpMethods.has(method)) {
    headers.set(localClientHeaderName, localClientHeaderValue);
  }
  return headers;
}

function readDownloadFilename(contentDisposition: string | null) {
  if (!contentDisposition) {
    return null;
  }

  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }

  const fallbackMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  return fallbackMatch?.[1] ?? null;
}

export type AuditAction = "create" | "update" | "delete" | "upload" | "transcribe" | "export" | "import" | "settings_update";

export type EntityType =
  | "project"
  | "media"
  | "transcript"
  | "revision"
  | "dictionary"
  | "dict_entry"
  | "error_correction"
  | "project_asset"
  | "project_term"
  | "reference_material"
  | "backup"
  | "batch_job"
  | "obsidian_config"
  | "llm_profile"
  | "prompt_template"
  | "personal_memory"
  | "settings";

export type AuditLog = {
  id: string;
  userId: string;
  action: AuditAction;
  entityType: EntityType;
  entityId: string;
  entityName: string | null;
  changes: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
};

export type AuditLogListResponse = {
  logs: AuditLog[];
  total: number;
  limit: number;
  offset: number;
};

export type AuditLogStats = {
  total: number;
  byAction: Record<string, number>;
  byEntityType: Record<string, number>;
  recent: Array<{
    id: string;
    action: string;
    entityType: string;
    entityName: string | null;
    createdAt: string;
  }>;
};

export type AuditLogFilterOptions = {
  limit?: number;
  offset?: number;
  action?: string;
  entityType?: string;
  from?: string;
  to?: string;
};

function appendAuditLogFilters(params: URLSearchParams, options: AuditLogFilterOptions) {
  if (options.limit) params.set("limit", String(options.limit));
  if (typeof options.offset === "number") params.set("offset", String(options.offset));
  if (options.action) params.set("action", options.action);
  if (options.entityType) params.set("entityType", options.entityType);
  if (options.from) params.set("from", options.from);
  if (options.to) params.set("to", options.to);
}

export async function listAuditLogs(options: AuditLogFilterOptions = {}): Promise<AuditLogListResponse> {
  const params = new URLSearchParams();
  appendAuditLogFilters(params, options);
  const query = params.toString();
  return requestJson(`/api/audit-logs${query ? `?${query}` : ""}`);
}

export async function getAuditLogStats(): Promise<AuditLogStats> {
  return requestJson("/api/audit-logs/stats");
}

export async function exportAuditLogsCsv(options: AuditLogFilterOptions = {}): Promise<{ blob: Blob; filename: string }> {
  const params = new URLSearchParams();
  appendAuditLogFilters(params, options);
  params.delete("limit");
  params.delete("offset");
  const query = params.toString();
  const response = await safeFetch(`/api/audit-logs/export${query ? `?${query}` : ""}`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return {
    blob: await response.blob(),
    filename: readDownloadFilename(response.headers.get("Content-Disposition")) ?? "audit-logs.csv",
  };
}

export async function listBatchJobs(): Promise<BatchJob[]> {
  const data = await requestJson<unknown>("/api/batch-jobs");
  return batchJobSchema.array().parse(data);
}

export async function createBatchJob(input: {
  type: "upload" | "transcribe" | "export" | "delete";
  mediaIds?: string[];
  jobIds?: string[];
  format?: "md" | "txt" | "srt" | "vtt";
  transport?: TranscriptTransport;
  dictionaryIds?: string[];
  includeProjectTerms?: boolean;
}): Promise<BatchJob> {
  const data = await requestJson<unknown>("/api/batch-jobs", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return batchJobSchema.parse(data);
}

export async function cancelBatchJob(id: string): Promise<BatchJob> {
  const data = await requestJson<unknown>(`/api/batch-jobs/${id}/cancel`, { method: "POST" });
  return batchJobSchema.parse(data);
}

export async function retryBatchJob(id: string): Promise<BatchJob> {
  const data = await requestJson<unknown>(`/api/batch-jobs/${id}/retry`, { method: "POST" });
  return batchJobSchema.parse(data);
}

export async function getObsidianConfig(): Promise<ObsidianConfig> {
  const data = await requestJson<unknown>("/api/obsidian/config");
  return obsidianConfigSchema.parse(data);
}

export async function saveObsidianConfig(input: {
  vaultPath?: string;
  subfolder?: string;
  autoSyncEnabled?: boolean;
  syncOptions?: Partial<ObsidianSyncOptions>;
}): Promise<ObsidianConfig> {
  const data = await requestJson<unknown>("/api/obsidian/config", {
    method: "PUT",
    body: JSON.stringify(input),
  });
  return obsidianConfigSchema.parse(data);
}

export async function syncAllToObsidian(): Promise<{ total: number; results: Array<{ jobId: string; path?: string; error?: string }> }> {
  return requestJson("/api/obsidian/sync-all", { method: "POST" });
}

export async function syncJobToObsidian(id: string): Promise<{ path: string }> {
  return requestJson("/api/obsidian/sync", {
    method: "POST",
    body: JSON.stringify({ jobId: id }),
  });
}
