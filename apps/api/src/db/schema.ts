import { relations, sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    projectType: text("project_type"),
    speaker: text("speaker"),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    deletedCreatedIdx: index("projects_deleted_created_idx").on(table.deletedAt, table.createdAt),
    deletedUpdatedIdx: index("projects_deleted_updated_idx").on(table.deletedAt, table.updatedAt),
  })
);

export const mediaFiles = sqliteTable(
  "media_files",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    originalName: text("original_name").notNull(),
    originalPath: text("original_path").notNull(),
    sourceUrl: text("source_url"),
    audioPath: text("audio_path"),
    audioSizeBytes: integer("audio_size_bytes"),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationSec: real("duration_sec"),
    summaryJson: text("summary_json"),
    chaptersJson: text("chapters_json"),
    speakerSegmentsJson: text("speaker_segments_json"),
    status: text("status", { enum: ["uploaded", "converting", "converted", "failed"] }).notNull(),
    errorMessage: text("error_message"),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    projectDeletedCreatedIdx: index("media_files_project_deleted_created_idx").on(table.projectId, table.deletedAt, table.createdAt),
    projectDeletedUpdatedIdx: index("media_files_project_deleted_updated_idx").on(table.projectId, table.deletedAt, table.updatedAt),
    projectSourceUrlIdx: index("media_files_project_source_url_idx").on(table.projectId, table.sourceUrl),
  })
);

export const projectAssets = sqliteTable(
  "project_assets",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    originalName: text("original_name").notNull(),
    originalPath: text("original_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    extractedText: text("extracted_text"),
    aiSummary: text("ai_summary"),
    recommendedKeywordsJson: text("recommended_keywords_json"),
    status: text("status", { enum: ["uploaded", "parsing", "parsed", "failed"] }).notNull(),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    projectIdx: index("project_assets_project_id_idx").on(table.projectId),
  })
);

export const promptTemplates = sqliteTable("prompt_templates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  content: text("content").notNull(),
  isBuiltIn: integer("is_built_in", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const projectTerms = sqliteTable(
  "project_terms",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assetId: text("asset_id").references(() => projectAssets.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    frequency: integer("frequency").notNull().default(1),
    source: text("source", { enum: ["extracted", "manual"] }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    confidence: real("confidence").notNull().default(1),
    reviewStatus: text("review_status", { enum: ["confirmed", "suggested", "rejected"] }).notNull().default("confirmed"),
    evidenceJson: text("evidence_json"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    projectTermUnique: uniqueIndex("project_terms_project_term_unique").on(table.projectId, table.term),
    projectIdx: index("project_terms_project_id_idx").on(table.projectId),
    assetIdx: index("project_terms_asset_id_idx").on(table.assetId),
  })
);

export const referenceMaterials = sqliteTable("reference_materials", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const referenceMaterialFiles = sqliteTable(
  "reference_material_files",
  {
    id: text("id").primaryKey(),
    referenceId: text("reference_id")
      .notNull()
      .references(() => referenceMaterials.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["text", "document", "image"] }).notNull(),
    filePath: text("file_path"),
    originalName: text("original_name").notNull(),
    extractedText: text("extracted_text"),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    referenceIdx: index("reference_material_files_reference_id_idx").on(table.referenceId),
  })
);

export const referenceMaterialTerms = sqliteTable(
  "reference_material_terms",
  {
    id: text("id").primaryKey(),
    referenceId: text("reference_id")
      .notNull()
      .references(() => referenceMaterials.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    source: text("source", { enum: ["ai", "manual"] }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    confidence: real("confidence").notNull().default(1),
    reviewStatus: text("review_status", { enum: ["confirmed", "suggested", "rejected"] }).notNull().default("confirmed"),
    evidenceJson: text("evidence_json"),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    referenceTermUnique: uniqueIndex("reference_material_terms_reference_term_unique").on(table.referenceId, table.term),
    referenceIdx: index("reference_material_terms_reference_id_idx").on(table.referenceId),
  })
);

export const projectReferenceAssociations = sqliteTable(
  "project_reference_associations",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => referenceMaterials.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    uniqueAssociation: uniqueIndex("project_reference_associations_unique").on(table.projectId, table.referenceId),
    projectIdx: index("project_reference_associations_project_id_idx").on(table.projectId),
    referenceIdx: index("project_reference_associations_reference_id_idx").on(table.referenceId),
  })
);

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const oauthCredentials = sqliteTable("oauth_credentials", {
  provider: text("provider").primaryKey(),
  accountId: text("account_id").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  expiresAt: text("expires_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const personalMemories = sqliteTable("personal_memories", {
  id: text("id").primaryKey().default("singleton"),
  content: text("content").notNull().default(""),
  identity: text("identity").notNull().default(""),
  terminology: text("terminology").notNull().default(""),
  styleGuide: text("style_guide").notNull().default(""),
  legacyBackup: text("legacy_backup"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const llmProfiles = sqliteTable(
  "llm_profiles",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    providerKind: text("provider_kind").notNull(),
    credsJson: text("creds_json").notNull(),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    notes: text("notes"),
    lastTestedAt: text("last_tested_at"),
    lastTestOk: integer("last_test_ok", { mode: "boolean" }),
    lastTestMessage: text("last_test_message"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    defaultUnique: uniqueIndex("llm_profiles_default_unique").on(table.isDefault).where(sql`${table.isDefault} = 1`),
  })
);

export const transcriptJobs = sqliteTable(
  "transcript_jobs",
  {
    id: text("id").primaryKey(),
    mediaFileId: text("media_file_id")
      .notNull()
      .references(() => mediaFiles.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerTaskId: text("provider_task_id"),
    transport: text("transport", { enum: ["flash", "standard"] }).notNull().default("standard"),
    status: text("status", { enum: ["pending", "running", "succeeded", "failed"] }).notNull(),
    errorMessage: text("error_message"),
    progressPercent: integer("progress_percent"),
    progressMessage: text("progress_message"),
    deletedAt: text("deleted_at"),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
    rawResultJson: text("raw_result_json"),
    hotwordSnapshotJson: text("hotword_snapshot_json"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    mediaDeletedCreatedIdx: index("transcript_jobs_media_deleted_created_idx").on(table.mediaFileId, table.deletedAt, table.createdAt),
    deletedUpdatedIdx: index("transcript_jobs_deleted_updated_idx").on(table.deletedAt, table.updatedAt),
    pollerIdx: index("transcript_jobs_poller_idx").on(table.transport, table.status, table.deletedAt),
  })
);

export const transcriptSegments = sqliteTable(
  "transcript_segments",
  {
    id: text("id").primaryKey(),
    transcriptJobId: text("transcript_job_id")
      .notNull()
      .references(() => transcriptJobs.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    speakerId: text("speaker_id"),
    originalText: text("original_text").notNull(),
    editedText: text("edited_text"),
    edited: integer("edited", { mode: "boolean" }).notNull().default(false),
    isMarked: integer("is_marked", { mode: "boolean" }).notNull().default(false),
    reviewerNote: text("reviewer_note"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    jobIdxIdx: index("transcript_segments_job_idx_idx").on(table.transcriptJobId, table.idx),
    jobMarkedIdx: index("transcript_segments_job_marked_idx").on(table.transcriptJobId, table.isMarked, table.idx),
  })
);

export const frequentTermClassifications = sqliteTable(
  "frequent_term_classifications",
  {
    jobId: text("job_id")
      .notNull()
      .references(() => transcriptJobs.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    sourceHash: text("source_hash").notNull(),
    category: text("category", { enum: ["proper_noun", "domain_term", "common_word", "uncertain"] }).notNull(),
    reason: text("reason"),
    model: text("model").notNull(),
    classifiedAt: text("classified_at").notNull(),
  },
  (table) => ({
    uniqueClassification: uniqueIndex("frequent_term_classifications_unique").on(
      table.jobId,
      table.term,
      table.model,
      table.sourceHash
    ),
    jobIdx: index("frequent_term_classifications_job_id_idx").on(table.jobId),
  })
);

export const transcriptRevisions = sqliteTable(
  "transcript_revisions",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => transcriptJobs.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["full", "segment"] }).notNull(),
    mode: text("mode", { enum: ["verbatim", "polished", "summary", "doubts"] }).notNull().default("polished"),
    targetSegmentId: text("target_segment_id").references(() => transcriptSegments.id, { onDelete: "set null" }),
    status: text("status", { enum: ["pending", "running", "succeeded", "partial_failure", "failed", "cancelled"] }).notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    llmProfileId: text("llm_profile_id"),
    llmProfileLabel: text("llm_profile_label"),
    diff: text("diff"),
    contentJson: text("content_json"),
    resultJson: text("result_json"),
    hallucinationSegmentsJson: text("hallucination_segments_json"),
    progressPercent: integer("progress_percent").notNull().default(0),
    progressStep: text("progress_step"),
    progressDetail: text("progress_detail"),
    estimatedRemainingSeconds: integer("estimated_remaining_seconds"),
    partialFailureCount: integer("partial_failure_count").notNull().default(0),
    cancelledAt: text("cancelled_at"),
    tokensUsed: integer("tokens_used"),
    estimatedCost: real("estimated_cost"),
    finalCost: real("final_cost"),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (table) => ({
    jobCreatedIdx: index("transcript_revisions_job_created_idx").on(table.jobId, table.createdAt),
    jobStatusCreatedIdx: index("transcript_revisions_job_status_created_idx").on(table.jobId, table.status, table.createdAt),
    modeStatusFinishedIdx: index("transcript_revisions_mode_status_finished_idx").on(table.mode, table.status, table.finishedAt),
  })
);

export const transcriptRevisionBatches = sqliteTable(
  "transcript_revision_batches",
  {
    id: text("id").primaryKey(),
    revisionId: text("revision_id")
      .notNull()
      .references(() => transcriptRevisions.id, { onDelete: "cascade" }),
    batchIndex: integer("batch_index").notNull(),
    segmentStartId: text("segment_start_id").notNull(),
    segmentEndId: text("segment_end_id").notNull(),
    status: text("status", { enum: ["pending", "running", "succeeded", "failed", "cancelled"] })
      .notNull()
      .default("pending"),
    resultDiffJson: text("result_diff_json"),
    partialContent: text("partial_content"),
    tokensUsed: integer("tokens_used"),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
    errorMessage: text("error_message"),
    errorCode: text("error_code"),
    errorCategory: text("error_category", {
      enum: ["rate_limit", "timeout", "json_parse", "context_length", "network", "unknown", "model_refusal"],
    }),
    httpStatus: integer("http_status"),
    retryCount: integer("retry_count").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    revisionBatchUnique: uniqueIndex("idx_revision_batches_unique").on(table.revisionId, table.batchIndex),
    statusIdx: index("idx_revision_batches_status").on(table.status),
    revisionIdx: index("idx_revision_batches_revision").on(table.revisionId),
  })
);

export const batchJobs = sqliteTable("batch_jobs", {
  id: text("id").primaryKey(),
  type: text("type", { enum: ["upload", "transcribe", "export", "delete"] }).notNull(),
  total: integer("total").notNull(),
  done: integer("done").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  status: text("status", { enum: ["pending", "running", "succeeded", "failed", "cancelled"] }).notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const obsidianConfig = sqliteTable("obsidian_config", {
  id: text("id").primaryKey().default("singleton"),
  vaultPath: text("vault_path").notNull().default(""),
  subfolder: text("subfolder").notNull().default("听课记/"),
  autoSyncEnabled: integer("auto_sync_enabled", { mode: "boolean" }).notNull().default(false),
  syncOptionsJson: text("sync_options_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const dictionaries = sqliteTable(
  "dictionaries",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    scope: text("scope", { enum: ["global", "project"] }).notNull(),
    kind: text("kind", { enum: ["common", "professional"] }).notNull().default("common"),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    description: text("description"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    priority: integer("priority").notNull().default(100),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    nameUnique: uniqueIndex("dictionaries_name_unique").on(table.name),
  })
);

export const projectDictionaryAssociations = sqliteTable(
  "project_dictionary_associations",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    dictionaryId: text("dictionary_id")
      .notNull()
      .references(() => dictionaries.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    uniqueAssociation: uniqueIndex("project_dictionary_associations_unique").on(table.projectId, table.dictionaryId),
    projectIdx: index("project_dictionary_associations_project_id_idx").on(table.projectId),
    dictionaryIdx: index("project_dictionary_associations_dictionary_id_idx").on(table.dictionaryId),
  })
);

export const dictEntries = sqliteTable(
  "dict_entries",
  {
    id: text("id").primaryKey(),
    dictId: text("dict_id")
      .notNull()
      .references(() => dictionaries.id, { onDelete: "cascade" }),
    pattern: text("pattern").notNull(),
    replacement: text("replacement").notNull(),
    matchType: text("match_type", { enum: ["exact", "contains"] }).notNull(),
    caseSensitive: integer("case_sensitive", { mode: "boolean" }).notNull().default(true),
    priority: integer("priority").notNull().default(100),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    note: text("note"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    dictPatternMatchUnique: uniqueIndex("dict_entries_dict_pattern_match_unique").on(
      table.dictId,
      table.pattern,
      table.matchType
    ),
  })
);

export const jobPendingActions = sqliteTable(
  "job_pending_actions",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => transcriptJobs.id, { onDelete: "cascade" }),
    action: text("action", { enum: ["add_to_dictionary", "ignore"] }).notNull(),
    source: text("source", { enum: ["frequent_term", "doubt"] }).notNull(),
    term: text("term").notNull(),
    segmentId: text("segment_id")
      .notNull()
      .references(() => transcriptSegments.id, { onDelete: "cascade" }),
    dictionaryId: text("dictionary_id").references(() => dictionaries.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    uniquePendingAction: uniqueIndex("job_pending_actions_unique").on(table.jobId, table.source, table.term, table.segmentId),
    jobIdx: index("job_pending_actions_job_id_idx").on(table.jobId),
    segmentIdx: index("job_pending_actions_segment_id_idx").on(table.segmentId),
  })
);

export const errorCorrections = sqliteTable(
  "error_corrections",
  {
    id: text("id").primaryKey(),
    segmentId: text("segment_id")
      .notNull()
      .references(() => transcriptSegments.id, { onDelete: "cascade" }),
    jobId: text("job_id")
      .notNull()
      .references(() => transcriptJobs.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    mediaFileId: text("media_file_id").references(() => mediaFiles.id, { onDelete: "cascade" }),
    originalText: text("original_text").notNull(),
    editedText: text("edited_text").notNull(),
    status: text("status", { enum: ["pending", "ignored", "added"] }).notNull().default("pending"),
    dictEntryId: text("dict_entry_id").references(() => dictEntries.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    segmentIdx: index("error_corrections_segment_id_idx").on(table.segmentId),
    statusIdx: index("error_corrections_status_idx").on(table.status),
    projectIdx: index("error_corrections_project_id_idx").on(table.projectId),
    uniqueCorrection: uniqueIndex("error_corrections_segment_text_unique").on(
      table.segmentId,
      table.originalText,
      table.editedText
    ),
  })
);

export const errorReports = sqliteTable(
  "error_reports",
  {
    id: text("id").primaryKey(),
    occurredAt: text("occurred_at").notNull(),
    source: text("source", { enum: ["web", "api"] }).notNull(),
    message: text("message").notNull(),
    stack: text("stack"),
    contextJson: text("context_json"),
    userAction: text("user_action"),
  },
  (table) => ({
    occurredAtIdx: index("error_reports_occurred_at_idx").on(table.occurredAt),
    sourceIdx: index("error_reports_source_idx").on(table.source),
  })
);

export const projectsRelations = relations(projects, ({ many }) => ({
  mediaFiles: many(mediaFiles),
  projectAssets: many(projectAssets),
  projectTerms: many(projectTerms),
  dictionaryAssociations: many(projectDictionaryAssociations),
  referenceAssociations: many(projectReferenceAssociations),
}));

export const mediaFilesRelations = relations(mediaFiles, ({ one, many }) => ({
  project: one(projects, {
    fields: [mediaFiles.projectId],
    references: [projects.id],
  }),
  transcriptJobs: many(transcriptJobs),
}));

export const projectAssetsRelations = relations(projectAssets, ({ one, many }) => ({
  project: one(projects, {
    fields: [projectAssets.projectId],
    references: [projects.id],
  }),
  terms: many(projectTerms),
}));

export const projectTermsRelations = relations(projectTerms, ({ one }) => ({
  project: one(projects, {
    fields: [projectTerms.projectId],
    references: [projects.id],
  }),
  asset: one(projectAssets, {
    fields: [projectTerms.assetId],
    references: [projectAssets.id],
  }),
}));

export const referenceMaterialsRelations = relations(referenceMaterials, ({ many }) => ({
  files: many(referenceMaterialFiles),
  terms: many(referenceMaterialTerms),
  projectAssociations: many(projectReferenceAssociations),
}));

export const referenceMaterialFilesRelations = relations(referenceMaterialFiles, ({ one }) => ({
  reference: one(referenceMaterials, {
    fields: [referenceMaterialFiles.referenceId],
    references: [referenceMaterials.id],
  }),
}));

export const referenceMaterialTermsRelations = relations(referenceMaterialTerms, ({ one }) => ({
  reference: one(referenceMaterials, {
    fields: [referenceMaterialTerms.referenceId],
    references: [referenceMaterials.id],
  }),
}));

export const projectReferenceAssociationsRelations = relations(projectReferenceAssociations, ({ one }) => ({
  project: one(projects, {
    fields: [projectReferenceAssociations.projectId],
    references: [projects.id],
  }),
  reference: one(referenceMaterials, {
    fields: [projectReferenceAssociations.referenceId],
    references: [referenceMaterials.id],
  }),
}));

export const transcriptJobsRelations = relations(transcriptJobs, ({ one, many }) => ({
  mediaFile: one(mediaFiles, {
    fields: [transcriptJobs.mediaFileId],
    references: [mediaFiles.id],
  }),
  segments: many(transcriptSegments),
}));

export const transcriptSegmentsRelations = relations(transcriptSegments, ({ one }) => ({
  transcriptJob: one(transcriptJobs, {
    fields: [transcriptSegments.transcriptJobId],
    references: [transcriptJobs.id],
  }),
}));

export const transcriptRevisionsRelations = relations(transcriptRevisions, ({ one, many }) => ({
  transcriptJob: one(transcriptJobs, {
    fields: [transcriptRevisions.jobId],
    references: [transcriptJobs.id],
  }),
  targetSegment: one(transcriptSegments, {
    fields: [transcriptRevisions.targetSegmentId],
    references: [transcriptSegments.id],
  }),
  batches: many(transcriptRevisionBatches),
}));

export const transcriptRevisionBatchesRelations = relations(transcriptRevisionBatches, ({ one }) => ({
  revision: one(transcriptRevisions, {
    fields: [transcriptRevisionBatches.revisionId],
    references: [transcriptRevisions.id],
  }),
}));

export const dictionariesRelations = relations(dictionaries, ({ one, many }) => ({
  project: one(projects, {
    fields: [dictionaries.projectId],
    references: [projects.id],
  }),
  entries: many(dictEntries),
  projectAssociations: many(projectDictionaryAssociations),
}));

export const projectDictionaryAssociationsRelations = relations(projectDictionaryAssociations, ({ one }) => ({
  project: one(projects, {
    fields: [projectDictionaryAssociations.projectId],
    references: [projects.id],
  }),
  dictionary: one(dictionaries, {
    fields: [projectDictionaryAssociations.dictionaryId],
    references: [dictionaries.id],
  }),
}));

export const dictEntriesRelations = relations(dictEntries, ({ one }) => ({
  dictionary: one(dictionaries, {
    fields: [dictEntries.dictId],
    references: [dictionaries.id],
  }),
}));

export const jobPendingActionsRelations = relations(jobPendingActions, ({ one }) => ({
  transcriptJob: one(transcriptJobs, {
    fields: [jobPendingActions.jobId],
    references: [transcriptJobs.id],
  }),
  segment: one(transcriptSegments, {
    fields: [jobPendingActions.segmentId],
    references: [transcriptSegments.id],
  }),
  dictionary: one(dictionaries, {
    fields: [jobPendingActions.dictionaryId],
    references: [dictionaries.id],
  }),
}));

export const errorCorrectionsRelations = relations(errorCorrections, ({ one }) => ({
  segment: one(transcriptSegments, {
    fields: [errorCorrections.segmentId],
    references: [transcriptSegments.id],
  }),
  job: one(transcriptJobs, {
    fields: [errorCorrections.jobId],
    references: [transcriptJobs.id],
  }),
  project: one(projects, {
    fields: [errorCorrections.projectId],
    references: [projects.id],
  }),
  mediaFile: one(mediaFiles, {
    fields: [errorCorrections.mediaFileId],
    references: [mediaFiles.id],
  }),
  dictEntry: one(dictEntries, {
    fields: [errorCorrections.dictEntryId],
    references: [dictEntries.id],
  }),
}));

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().default("local"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    entityName: text("entity_name"),
    changes: text("changes"),
    ip: text("ip"),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    idx: index("audit_logs_created_at_idx").on(table.createdAt),
    entityIdx: index("audit_logs_entity_idx").on(table.entityType, table.entityId),
  })
);

export type AuditLogRow = typeof auditLogs.$inferSelect;

export type ProjectRow = typeof projects.$inferSelect;
export type MediaFileRow = typeof mediaFiles.$inferSelect;
export type ProjectAssetRow = typeof projectAssets.$inferSelect;
export type ProjectTermRow = typeof projectTerms.$inferSelect;
export type ReferenceMaterialRow = typeof referenceMaterials.$inferSelect;
export type ReferenceMaterialFileRow = typeof referenceMaterialFiles.$inferSelect;
export type ReferenceMaterialTermRow = typeof referenceMaterialTerms.$inferSelect;
export type ProjectReferenceAssociationRow = typeof projectReferenceAssociations.$inferSelect;
export type TranscriptJobRow = typeof transcriptJobs.$inferSelect;
export type TranscriptSegmentRow = typeof transcriptSegments.$inferSelect;
export type FrequentTermClassificationRow = typeof frequentTermClassifications.$inferSelect;
export type JobPendingActionRow = typeof jobPendingActions.$inferSelect;
export type TranscriptRevisionRow = typeof transcriptRevisions.$inferSelect;
export type TranscriptRevisionBatchRow = typeof transcriptRevisionBatches.$inferSelect;
export type PersonalMemoryRow = typeof personalMemories.$inferSelect;
export type DictionaryRow = typeof dictionaries.$inferSelect;
export type ProjectDictionaryAssociationRow = typeof projectDictionaryAssociations.$inferSelect;
export type DictEntryRow = typeof dictEntries.$inferSelect;
export type ErrorCorrectionRow = typeof errorCorrections.$inferSelect;
export type ErrorReportRow = typeof errorReports.$inferSelect;
export type OAuthCredentialRow = typeof oauthCredentials.$inferSelect;
