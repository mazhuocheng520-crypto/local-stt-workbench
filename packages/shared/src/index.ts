import { z } from "zod";

export const projectSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  projectType: z.string().nullable().optional(),
  speaker: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const createProjectRequestSchema = z.object({
  name: z.string().trim().min(1, "项目名称不能为空").max(120, "项目名称不能超过 120 个字符"),
  description: z.string().trim().max(2000, "项目描述不能超过 2000 个字符").optional(),
  projectType: z.string().trim().max(80, "项目类型不能超过 80 个字符").optional(),
  speaker: z.string().trim().max(80, "主讲人不能超过 80 个字符").optional(),
});

export const mediaStatusSchema = z.enum(["uploaded", "converting", "converted", "failed"]);
export const transcriptTransportSchema = z.enum(["flash", "standard"]);
export const transcriptJobStatusSchema = z.enum(["pending", "running", "succeeded", "failed"]);
export const dictionaryScopeSchema = z.enum(["global", "project"]);
export const dictionaryKindSchema = z.enum(["common", "professional"]);
export const dictMatchTypeSchema = z.enum(["exact", "contains"]);
export const transcriptRevisionScopeSchema = z.enum(["full", "segment"]);
export const transcriptRevisionModeSchema = z.enum(["verbatim", "polished", "summary", "doubts"]);
export const transcriptRevisionStatusSchema = z.enum(["pending", "running", "succeeded", "partial_failure", "failed", "cancelled"]);
export const transcriptRevisionBatchStatusSchema = z.enum(["pending", "running", "succeeded", "failed", "cancelled"]);
export const revisionErrorCategorySchema = z.enum(["rate_limit", "timeout", "json_parse", "context_length", "network", "unknown", "model_refusal"]);
export const llmProviderKindSchema = z.enum(["volcengine", "deepseek", "kimi", "openai", "codex-oauth", "custom"]);
export const projectAssetStatusSchema = z.enum(["uploaded", "parsing", "parsed", "failed"]);
export const projectTermSourceSchema = z.enum(["extracted", "manual"]);
export const referenceMaterialFileTypeSchema = z.enum(["text", "document", "image"]);
export const referenceMaterialTermSourceSchema = z.enum(["ai", "manual"]);
export const hotwordReviewStatusSchema = z.enum(["confirmed", "suggested", "rejected"]);
export const hotwordSourceSchema = z.enum(["common_dictionary", "selected_dictionary", "reference_material", "project_term"]);
export const errorCorrectionStatusSchema = z.enum(["pending", "ignored", "added"]);
export const batchJobTypeSchema = z.enum(["upload", "transcribe", "export", "delete"]);
export const batchJobStatusSchema = z.enum(["pending", "running", "succeeded", "failed", "cancelled"]);
export const pendingActionSchema = z.enum(["add_to_dictionary", "ignore"]);
export const pendingActionSourceSchema = z.enum(["frequent_term", "doubt"]);

export const hotwordSnapshotItemSchema = z.object({
  word: z.string(),
  source: hotwordSourceSchema,
  sourceLabel: z.string(),
  reviewStatus: hotwordReviewStatusSchema,
  confidence: z.number().min(0).max(1).optional().default(1),
  createdAt: z.string().nullable().optional().default(null),
});

export const hotwordSnapshotSchema = z.object({
  version: z.literal(1).optional().default(1),
  generatedAt: z.string(),
  includedCount: z.number().int().nonnegative(),
  filteredCount: z.number().int().nonnegative().optional().default(0),
  clippedCount: z.number().int().nonnegative().optional().default(0),
  items: z.array(hotwordSnapshotItemSchema),
});

export const hotwordPreviewGroupSchema = z.object({
  source: hotwordSourceSchema,
  label: z.string(),
  includedCount: z.number().int().nonnegative(),
  suggestedCount: z.number().int().nonnegative().optional().default(0),
  rejectedCount: z.number().int().nonnegative().optional().default(0),
  disabledCount: z.number().int().nonnegative().optional().default(0),
  filteredCount: z.number().int().nonnegative().optional().default(0),
  totalCount: z.number().int().nonnegative(),
});

export const hotwordPreviewResponseSchema = z.object({
  projectId: z.string().uuid(),
  generatedAt: z.string(),
  snapshot: hotwordSnapshotSchema,
  groups: z.array(hotwordPreviewGroupSchema),
});

export const transcriptChapterSchema = z.object({
  title: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  points: z.array(z.string()).optional().default([]),
});

export const transcriptJobSchema = z.object({
  id: z.string().uuid(),
  mediaFileId: z.string().uuid(),
  projectId: z.string().uuid().nullable().optional(),
  projectName: z.string().nullable().optional(),
  mediaName: z.string().optional(),
  provider: z.string(),
  providerTaskId: z.string().nullable(),
  transport: transcriptTransportSchema,
  status: transcriptJobStatusSchema,
  errorMessage: z.string().nullable(),
  progressPercent: z.number().int().min(0).max(100).nullable().optional(),
  progressMessage: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  rawResultJson: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  durationSec: z.number().nullable().optional(),
  audioSizeBytes: z.number().nullable().optional(),
  hotwordCount: z.number().int().nonnegative().optional(),
  hotwordSnapshot: hotwordSnapshotSchema.nullable().optional().default(null),
  chapters: z.array(transcriptChapterSchema).optional().default([]),
});

export const mediaFileSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  originalName: z.string(),
  originalPath: z.string(),
  sourceUrl: z.string().nullable().optional().default(null),
  audioPath: z.string().nullable(),
  audioSizeBytes: z.number().int().nonnegative().nullable().optional().default(null),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  durationSec: z.number().nullable(),
  summaryJson: z.string().nullable().optional(),
  status: mediaStatusSchema,
  errorMessage: z.string().nullable(),
  deletedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  latestJob: transcriptJobSchema.nullable().optional(),
});

export const projectDetailSchema = projectSchema.extend({
  mediaFiles: z.array(mediaFileSchema),
});

export const healthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.literal("api"),
  message: z.string(),
  timestamp: z.string(),
  version: z.string(),
  db: z.enum(["ok", "error"]),
  ffmpegAvailable: z.boolean(),
  ytDlpAvailable: z.boolean().optional().default(false),
  ytDlpVersion: z.string().nullable().optional().default(null),
  asrConfigured: z.boolean(),
  tosConfigured: z.boolean(),
});

export const transcriptSegmentSchema = z.object({
  id: z.string().uuid(),
  transcriptJobId: z.string().uuid(),
  idx: z.number().int(),
  startMs: z.number().int(),
  endMs: z.number().int(),
  originalText: z.string(),
  editedText: z.string().nullable(),
  edited: z.boolean(),
  isMarked: z.boolean().optional().default(false),
  reviewerNote: z.string().nullable().optional(),
  speakerId: z.string().nullable().optional(),
  updatedAt: z.string(),
});

export const hallucinationSegmentSchema = z.object({
  segmentId: z.string().uuid().optional(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  severity: z.enum(["low", "medium", "high"]).optional().default("medium"),
  text: z.string().optional(),
  reason: z.string().optional(),
  source: z.enum(["post_check", "hallucination"]).optional(),
});

export const transcriptRevisionDiffItemSchema = z.object({
  segmentId: z.string().uuid(),
  originalText: z.string(),
  revisedText: z.string(),
  term: z.string().nullable().optional(),
  suggestedTerm: z.string().nullable().optional(),
  accepted: z.boolean().nullable(),
  kind: z.enum(["revision", "question"]).optional(),
  note: z.string().nullable().optional(),
});

export const transcriptRevisionArticleSchema = z.object({
  article: z.string(),
  chapters: z.array(
    z.object({
      title: z.string(),
      anchorSegmentId: z.string().uuid(),
    })
  ),
});

export const transcriptRevisionDiffSchema = z.union([
  z.array(transcriptRevisionDiffItemSchema),
  transcriptRevisionArticleSchema,
]);

export const transcriptSummaryResultSchema = z.object({
  overview: z.string(),
  chapters: z.array(transcriptChapterSchema),
  keyPoints: z.array(z.string()),
  actionItems: z.array(z.string()),
  terms: z.array(
    z.object({
      term: z.string(),
      explanation: z.string(),
    })
  ),
});

export const transcriptRevisionResultSchema = z.union([transcriptSummaryResultSchema, z.record(z.unknown())]).nullable();

export const transcriptRevisionBatchSchema = z.object({
  id: z.string().uuid(),
  revisionId: z.string().uuid(),
  batchIndex: z.number().int().positive(),
  segmentStartId: z.string().uuid(),
  segmentEndId: z.string().uuid(),
  status: transcriptRevisionBatchStatusSchema,
  resultDiff: transcriptRevisionDiffSchema.optional().default([]),
  partialContent: z.string().nullable().optional().default(null),
  tokensUsed: z.number().int().nonnegative().nullable().optional().default(null),
  promptTokens: z.number().int().nonnegative().nullable().optional().default(null),
  completionTokens: z.number().int().nonnegative().nullable().optional().default(null),
  startedAt: z.string().nullable().optional().default(null),
  finishedAt: z.string().nullable().optional().default(null),
  errorMessage: z.string().nullable().optional().default(null),
  errorCode: z.string().nullable().optional().default(null),
  errorCategory: revisionErrorCategorySchema.nullable().optional().default(null),
  httpStatus: z.number().int().positive().nullable().optional().default(null),
  retryCount: z.number().int().nonnegative().optional().default(0),
  createdAt: z.string(),
});

export const transcriptRevisionSchema = z.object({
  id: z.string().uuid(),
  jobId: z.string().uuid(),
  scope: transcriptRevisionScopeSchema,
  mode: transcriptRevisionModeSchema,
  targetSegmentId: z.string().uuid().nullable(),
  status: transcriptRevisionStatusSchema,
  provider: z.string(),
  model: z.string(),
  llmProfileId: z.string().uuid().nullable().optional().default(null),
  llmProfileLabel: z.string().nullable().optional().default(null),
  diff: transcriptRevisionDiffSchema,
  contentJson: transcriptRevisionResultSchema,
  resultJson: transcriptRevisionResultSchema,
  hallucinationSegments: z.array(hallucinationSegmentSchema).optional().default([]),
  progressPercent: z.number().int().min(0).max(100).optional().default(0),
  progressStep: z.string().nullable().optional().default(null),
  progressDetail: z.record(z.unknown()).nullable().optional().default(null),
  estimatedRemainingSeconds: z.number().int().nonnegative().nullable().optional().default(null),
  partialFailureCount: z.number().int().nonnegative().optional().default(0),
  batches: z.array(transcriptRevisionBatchSchema).optional().default([]),
  cancelledAt: z.string().nullable().optional().default(null),
  tokensUsed: z.number().int().nonnegative().nullable(),
  estimatedCost: z.number().nullable(),
  finalCost: z.number().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});

export const batchJobSchema = z.object({
  id: z.string().uuid(),
  type: batchJobTypeSchema,
  total: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  status: batchJobStatusSchema,
  payloadJson: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const backupRecordSchema = z.object({
  id: z.string(),
  type: z.enum(["manual", "auto", "legacy"]),
  name: z.string(),
  path: z.string(),
  createdAt: z.string().nullable(),
  copied: z.array(z.string()),
  manifestOk: z.boolean(),
  databaseIncluded: z.boolean(),
});

export const backupsResponseSchema = z.object({
  backupRoot: z.string(),
  dataDir: z.string(),
  backups: z.array(backupRecordSchema),
});

export const obsidianSyncOptionsSchema = z.object({
  includeOriginal: z.boolean().default(true),
  includeAiDraft: z.boolean().default(true),
  includeSummary: z.boolean().default(true),
  includeHighlights: z.boolean().default(true),
  appendDailyNote: z.boolean().default(false),
});

export const obsidianConfigSchema = z.object({
  id: z.string(),
  vaultPath: z.string(),
  subfolder: z.string(),
  autoSyncEnabled: z.boolean(),
  syncOptions: obsidianSyncOptionsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const projectListItemSchema = projectSchema.extend({
  mediaCount: z.number().int().nonnegative().optional(),
  latestMediaId: z.string().uuid().nullable().optional(),
  latestMediaName: z.string().nullable().optional(),
  latestMediaStatus: mediaStatusSchema.nullable().optional(),
  latestDurationSec: z.number().nullable().optional(),
  latestJobId: z.string().uuid().nullable().optional(),
  latestJobStatus: transcriptJobStatusSchema.nullable().optional(),
  latestJobUpdatedAt: z.string().nullable().optional(),
  latestSummaryOverview: z.string().nullable().optional(),
  segmentCount: z.number().int().nonnegative().optional(),
  editedSegmentCount: z.number().int().nonnegative().optional(),
  transcriptJobCount: z.number().int().nonnegative().optional(),
  revisionCount: z.number().int().nonnegative().optional(),
});

export const recentTranscriptJobSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  projectName: z.string(),
  mediaFileId: z.string().uuid(),
  mediaName: z.string(),
  status: transcriptJobStatusSchema,
  transport: transcriptTransportSchema,
  provider: z.string(),
  durationSec: z.number().nullable(),
  updatedAt: z.string(),
  createdAt: z.string(),
});

export const revisionEstimateSchema = z.object({
  model: z.string(),
  provider: z.string(),
  llmProfileId: z.string().uuid().nullable().optional().default(null),
  llmProfileLabel: z.string().nullable().optional().default(null),
  mode: transcriptRevisionModeSchema,
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  estimatedCost: z.number().nonnegative(),
  estimatedCostLow: z.number().nonnegative().optional().default(0),
  estimatedCostHigh: z.number().nonnegative().optional().default(0),
  estimatedCostCurrency: z.enum(["CNY", "USD"]).optional().default("CNY"),
  pricingSource: z.enum(["model", "provider-default", "fallback"]).optional().default("fallback"),
  pricingNote: z.string().optional().default(""),
  segmentCount: z.number().int().nonnegative(),
});

export const personalMemorySchema = z.object({
  id: z.string(),
  content: z.string(),
  identity: z.string().optional().default(""),
  terminology: z.string().optional().default(""),
  styleGuide: z.string().optional().default(""),
  legacyBackup: z.string().nullable().optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const upsertPersonalMemoryRequestSchema = z.object({
  content: z.string().max(20000),
  identity: z.string().max(8000).optional(),
  terminology: z.string().max(8000).optional(),
  styleGuide: z.string().max(8000).optional(),
});

export const settingsResponseSchema = z.object({
  settings: z.record(z.string()),
});

export const llmProfileSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  providerKind: llmProviderKindSchema,
  endpoint: z.string(),
  model: z.string(),
  thinkingEnabled: z.boolean().optional().default(false),
  hasApiKey: z.boolean(),
  apiKeyPreview: z.string(),
  isDefault: z.boolean(),
  notes: z.string().nullable(),
  lastTestedAt: z.string().nullable(),
  lastTestOk: z.boolean().nullable(),
  lastTestMessage: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const llmProfileTestResponseSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  profile: llmProfileSchema,
});

export const transcribeRequestSchema = z.object({
  transport: transcriptTransportSchema.optional(),
  dictionaryIds: z.array(z.string().uuid()).optional(),
  includeProjectTerms: z.boolean().optional(),
});

export const projectAssetSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  originalName: z.string(),
  originalPath: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  extractedText: z.string().nullable().optional(),
  extractedTextPreview: z.string().nullable().optional(),
  aiSummary: z.string().nullable().optional(),
  recommendedKeywords: z.array(z.string()).optional().default([]),
  status: projectAssetStatusSchema,
  errorMessage: z.string().nullable(),
  termCount: z.number().int().nonnegative().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const promptTemplateSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  content: z.string(),
  isBuiltIn: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const upsertPromptTemplateRequestSchema = z.object({
  name: z.string().trim().min(1, "模板名称不能为空").max(120),
  description: z.string().trim().max(500).nullable().optional(),
  content: z.string().trim().min(1, "模板内容不能为空").max(20000),
});

export const projectTermSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  assetId: z.string().uuid().nullable(),
  assetName: z.string().nullable().optional(),
  term: z.string(),
  frequency: z.number().int().nonnegative(),
  source: projectTermSourceSchema,
  enabled: z.boolean(),
  confidence: z.number().min(0).max(1).optional().default(1),
  reviewStatus: hotwordReviewStatusSchema.optional().default("confirmed"),
  evidence: z.record(z.unknown()).nullable().optional().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const projectTermListResponseSchema = z.object({
  items: z.array(projectTermSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  size: z.number().int().positive(),
});

export const referenceMaterialFileSchema = z.object({
  id: z.string().uuid(),
  referenceId: z.string().uuid(),
  type: referenceMaterialFileTypeSchema,
  filePath: z.string().nullable(),
  originalName: z.string(),
  extractedText: z.string().nullable(),
  createdAt: z.string(),
});

export const referenceMaterialTermSchema = z.object({
  id: z.string().uuid(),
  referenceId: z.string().uuid(),
  term: z.string(),
  source: referenceMaterialTermSourceSchema,
  enabled: z.boolean(),
  confidence: z.number().min(0).max(1).optional().default(1),
  reviewStatus: hotwordReviewStatusSchema.optional().default("confirmed"),
  evidence: z.record(z.unknown()).nullable().optional().default(null),
  createdAt: z.string(),
});

export const referenceMaterialSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  fileCount: z.number().int().nonnegative().optional(),
  termCount: z.number().int().nonnegative().optional(),
  associatedProjectCount: z.number().int().nonnegative().optional(),
  associatedProjects: z.array(projectSchema.pick({ id: true, name: true })).optional(),
  files: z.array(referenceMaterialFileSchema).optional(),
  terms: z.array(referenceMaterialTermSchema).optional(),
});

export const createReferenceMaterialRequestSchema = z.object({
  name: z.string().trim().min(1, "参考资料名称不能为空").max(120),
  description: z.string().trim().max(2000).nullable().optional(),
});

export const projectReferenceAssociationRequestSchema = z.object({
  referenceIds: z.array(z.string().uuid()).default([]),
});

export const createProjectTermsRequestSchema = z
  .object({
    term: z.string().trim().optional(),
    terms: z.array(z.string().trim()).optional(),
  })
  .refine((value) => Boolean(value.term || value.terms?.length), "请填写术语");

export const updateProjectTermRequestSchema = z.object({
  enabled: z.boolean().optional(),
  term: z.string().trim().optional(),
  reviewStatus: hotwordReviewStatusSchema.optional(),
});

export const bulkProjectTermsToDictRequestSchema = z.object({
  termIds: z.array(z.string().uuid()).min(1),
  targetDictId: z.string().uuid(),
});

export const frequentTermSchema = z.object({
  term: z.string(),
  count: z.number().int().nonnegative(),
  firstSegmentId: z.string().uuid(),
  firstSegmentIdx: z.number().int(),
  category: z.enum(["proper_noun", "domain_term", "common_word", "uncertain"]).optional(),
  reason: z.string().optional(),
  occurrences: z.array(
    z.object({
      segmentId: z.string().uuid(),
      segmentIdx: z.number().int(),
      startMs: z.number().int().nonnegative(),
      termStart: z.number().int().nonnegative(),
      termEnd: z.number().int().nonnegative(),
      context: z.string(),
    })
  ),
});

export const frequentTermsResponseSchema = z.object({
  items: z.array(frequentTermSchema),
  classifiedBy: z.enum(["ai", "fallback"]),
  model: z.string().nullable().optional().default(null),
  candidateCount: z.number().int().nonnegative().optional().default(0),
  filteredCount: z.number().int().nonnegative().optional().default(0),
});

export const pendingReviewActionSchema = z.object({
  id: z.string().uuid(),
  jobId: z.string().uuid(),
  action: pendingActionSchema,
  source: pendingActionSourceSchema,
  term: z.string(),
  segmentId: z.string().uuid(),
  dictionaryId: z.string().uuid().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const pendingReviewActionsResponseSchema = z.object({
  items: z.array(pendingReviewActionSchema),
});

export const batchReplaceRequestSchema = z.object({
  from: z.string().min(1),
  to: z.string(),
});

export const dictionarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  scope: dictionaryScopeSchema,
  kind: dictionaryKindSchema,
  projectId: z.string().uuid().nullable(),
  description: z.string().nullable(),
  enabled: z.boolean(),
  priority: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  entryCount: z.number().int().nonnegative().optional(),
});

export const dictEntrySchema = z.object({
  id: z.string().uuid(),
  dictId: z.string().uuid(),
  pattern: z.string(),
  replacement: z.string(),
  matchType: dictMatchTypeSchema,
  caseSensitive: z.boolean(),
  priority: z.number().int(),
  enabled: z.boolean(),
  note: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const errorCorrectionSchema = z.object({
  id: z.string().uuid(),
  segmentId: z.string().uuid(),
  jobId: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  mediaFileId: z.string().uuid().nullable(),
  projectName: z.string().nullable().optional(),
  mediaName: z.string().nullable().optional(),
  originalText: z.string(),
  editedText: z.string(),
  status: errorCorrectionStatusSchema,
  dictEntryId: z.string().uuid().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const errorCorrectionListResponseSchema = z.object({
  items: z.array(errorCorrectionSchema),
  total: z.number().int().nonnegative(),
});

export const errorReportSchema = z.object({
  id: z.string().uuid(),
  occurredAt: z.string(),
  source: z.enum(["web", "api"]),
  message: z.string(),
  stack: z.string().nullable(),
  context: z.unknown().nullable(),
  userAction: z.string().nullable(),
});

export const errorReportListResponseSchema = z.object({
  items: z.array(errorReportSchema),
});

export const dictEntryListResponseSchema = z.object({
  items: z.array(dictEntrySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  size: z.number().int().positive(),
});

export const createDictionaryRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  scope: dictionaryScopeSchema,
  kind: dictionaryKindSchema.optional(),
  projectId: z.string().uuid().nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().optional(),
});

export const createDictEntryRequestSchema = z.object({
  pattern: z.string().trim().min(1).max(500),
  replacement: z.string().trim().min(1).max(500),
  matchType: dictMatchTypeSchema.default("exact"),
  caseSensitive: z.boolean().optional(),
  priority: z.number().int().optional(),
  enabled: z.boolean().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});

export const addErrorCorrectionToDictRequestSchema = z.object({
  dictId: z.string().uuid(),
  word: z.string().trim().min(1).max(10),
});

export type Project = z.infer<typeof projectSchema>;
export type ProjectListItem = z.infer<typeof projectListItemSchema>;
export type CreateProjectRequest = z.infer<typeof createProjectRequestSchema>;
export type MediaStatus = z.infer<typeof mediaStatusSchema>;
export type TranscriptTransport = z.infer<typeof transcriptTransportSchema>;
export type FrequentTerm = z.infer<typeof frequentTermSchema>;
export type FrequentTermsResponse = z.infer<typeof frequentTermsResponseSchema>;
export type PendingReviewAction = z.infer<typeof pendingReviewActionSchema>;
export type PendingReviewActionsResponse = z.infer<typeof pendingReviewActionsResponseSchema>;
export type TranscriptJobStatus = z.infer<typeof transcriptJobStatusSchema>;
export type TranscriptChapter = z.infer<typeof transcriptChapterSchema>;
export type TranscriptJob = z.infer<typeof transcriptJobSchema>;
export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;
export type TranscriptRevisionScope = z.infer<typeof transcriptRevisionScopeSchema>;
export type TranscriptRevisionMode = z.infer<typeof transcriptRevisionModeSchema>;
export type TranscriptRevisionStatus = z.infer<typeof transcriptRevisionStatusSchema>;
export type TranscriptRevisionBatchStatus = z.infer<typeof transcriptRevisionBatchStatusSchema>;
export type RevisionErrorCategory = z.infer<typeof revisionErrorCategorySchema>;
export type LlmProviderKind = z.infer<typeof llmProviderKindSchema>;
export type ProjectAssetStatus = z.infer<typeof projectAssetStatusSchema>;
export type ProjectTermSource = z.infer<typeof projectTermSourceSchema>;
export type HotwordReviewStatus = z.infer<typeof hotwordReviewStatusSchema>;
export type HotwordSource = z.infer<typeof hotwordSourceSchema>;
export type HotwordSnapshot = z.infer<typeof hotwordSnapshotSchema>;
export type HotwordSnapshotItem = z.infer<typeof hotwordSnapshotItemSchema>;
export type HotwordPreviewGroup = z.infer<typeof hotwordPreviewGroupSchema>;
export type HotwordPreviewResponse = z.infer<typeof hotwordPreviewResponseSchema>;
export type TranscriptRevisionDiffItem = z.infer<typeof transcriptRevisionDiffItemSchema>;
export type TranscriptRevisionArticle = z.infer<typeof transcriptRevisionArticleSchema>;
export type TranscriptRevisionDiff = z.infer<typeof transcriptRevisionDiffSchema>;
export type TranscriptSummaryResult = z.infer<typeof transcriptSummaryResultSchema>;
export type HallucinationSegment = z.infer<typeof hallucinationSegmentSchema>;
export type TranscriptRevision = z.infer<typeof transcriptRevisionSchema>;
export type TranscriptRevisionBatch = z.infer<typeof transcriptRevisionBatchSchema>;
export type BatchJob = z.infer<typeof batchJobSchema>;
export type BackupRecord = z.infer<typeof backupRecordSchema>;
export type BackupsResponse = z.infer<typeof backupsResponseSchema>;
export type ObsidianSyncOptions = z.infer<typeof obsidianSyncOptionsSchema>;
export type ObsidianConfig = z.infer<typeof obsidianConfigSchema>;
export type RecentTranscriptJob = z.infer<typeof recentTranscriptJobSchema>;
export type RevisionEstimate = z.infer<typeof revisionEstimateSchema>;
export type PersonalMemory = z.infer<typeof personalMemorySchema>;
export type UpsertPersonalMemoryRequest = z.infer<typeof upsertPersonalMemoryRequestSchema>;
export type MediaFile = z.infer<typeof mediaFileSchema>;
export type ProjectDetail = z.infer<typeof projectDetailSchema>;
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type SettingsResponse = z.infer<typeof settingsResponseSchema>;
export type LlmProfile = z.infer<typeof llmProfileSchema>;
export type LlmProfileTestResponse = z.infer<typeof llmProfileTestResponseSchema>;
export type DictionaryScope = z.infer<typeof dictionaryScopeSchema>;
export type DictionaryKind = z.infer<typeof dictionaryKindSchema>;
export type DictMatchType = z.infer<typeof dictMatchTypeSchema>;
export type Dictionary = z.infer<typeof dictionarySchema>;
export type DictEntry = z.infer<typeof dictEntrySchema>;
export type ErrorCorrection = z.infer<typeof errorCorrectionSchema>;
export type ErrorCorrectionStatus = z.infer<typeof errorCorrectionStatusSchema>;
export type ErrorCorrectionListResponse = z.infer<typeof errorCorrectionListResponseSchema>;
export type ErrorReport = z.infer<typeof errorReportSchema>;
export type ErrorReportListResponse = z.infer<typeof errorReportListResponseSchema>;
export type DictEntryListResponse = z.infer<typeof dictEntryListResponseSchema>;
export type CreateDictionaryRequest = z.infer<typeof createDictionaryRequestSchema>;
export type CreateDictEntryRequest = z.infer<typeof createDictEntryRequestSchema>;
export type AddErrorCorrectionToDictRequest = z.infer<typeof addErrorCorrectionToDictRequestSchema>;
export type ProjectAsset = z.infer<typeof projectAssetSchema>;
export type PromptTemplate = z.infer<typeof promptTemplateSchema>;
export type UpsertPromptTemplateRequest = z.infer<typeof upsertPromptTemplateRequestSchema>;
export type ProjectTerm = z.infer<typeof projectTermSchema>;
export type ProjectTermListResponse = z.infer<typeof projectTermListResponseSchema>;
export type ReferenceMaterialFileType = z.infer<typeof referenceMaterialFileTypeSchema>;
export type ReferenceMaterialTermSource = z.infer<typeof referenceMaterialTermSourceSchema>;
export type ReferenceMaterialFile = z.infer<typeof referenceMaterialFileSchema>;
export type ReferenceMaterialTerm = z.infer<typeof referenceMaterialTermSchema>;
export type ReferenceMaterial = z.infer<typeof referenceMaterialSchema>;
export type CreateReferenceMaterialRequest = z.infer<typeof createReferenceMaterialRequestSchema>;
export type ProjectReferenceAssociationRequest = z.infer<typeof projectReferenceAssociationRequestSchema>;
export type CreateProjectTermsRequest = z.infer<typeof createProjectTermsRequestSchema>;
export type UpdateProjectTermRequest = z.infer<typeof updateProjectTermRequestSchema>;
export type BulkProjectTermsToDictRequest = z.infer<typeof bulkProjectTermsToDictRequestSchema>;

export interface LLMProvider {
  readonly name: string;
  generate(
    creds: Record<string, string>,
    options: {
      systemPrompt: string;
      userMessage: string;
      jsonMode?: boolean;
      temperature?: number;
      maxTokens?: number;
    }
  ): Promise<{ content: string; tokensUsed?: number; estimatedCost?: number }>;
}
