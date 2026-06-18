import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { dataDir, databasePath, migrationsDir } from "../config/paths.js";
import { createAutoBackupSync, shouldRunAutoBackupHooks } from "../services/auto-backup.js";
import {
  encryptedSettingKeys,
  encryptCredentialValue,
  isEncryptedCredentialValue,
} from "../services/credential-crypto.js";
import * as schema from "./schema.js";

mkdirSync(dataDir, { recursive: true });

const sqlite = new Database(databasePath);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
let databaseClosed = false;

export const db = drizzle(sqlite, { schema });

export function applyMigrations() {
  markSoftDeleteMigrationAppliedIfPartiallyPresent();
  markLlmProfilesMigrationAppliedIfPresent();
  markHotwordReviewMigrationAppliedIfPartiallyPresent();
  createAutoBackupBeforeMigrations();
  migrate(db, { migrationsFolder: migrationsDir });
  applyCompatMigrations();
}

function createAutoBackupBeforeMigrations() {
  if (!shouldRunAutoBackupHooks()) {
    return;
  }

  try {
    createAutoBackupSync({ skipIfTodayExists: true });
  } catch (error) {
    console.warn("Auto database backup before migrations failed:", error);
  }
}

function markSoftDeleteMigrationAppliedIfPartiallyPresent() {
  if (!tableExists("__drizzle_migrations")) {
    return;
  }

  const softDeleteColumns = [
    ["media_files", "deleted_at", "text"],
    ["projects", "deleted_at", "text"],
    ["transcript_jobs", "progress_percent", "integer"],
    ["transcript_jobs", "progress_message", "text"],
    ["transcript_jobs", "deleted_at", "text"],
  ] as const;

  const hasPartialMigration = softDeleteColumns.some(([tableName, columnName]) => columnExists(tableName, columnName));
  if (!hasPartialMigration) {
    return;
  }

  for (const [tableName, columnName, definition] of softDeleteColumns) {
    addColumnIfMissing(tableName, columnName, definition);
  }

  const hash = createHash("sha256")
    .update(readFileSync(join(migrationsDir, "0008_freezing_swordsman.sql"), "utf8"))
    .digest("hex");
  const applied = sqlite.prepare("SELECT 1 FROM __drizzle_migrations WHERE hash = ?").get(hash);
  if (!applied) {
    sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(hash, 1779883078073);
  }
}

function markLlmProfilesMigrationAppliedIfPresent() {
  if (!tableExists("__drizzle_migrations") || !tableExists("llm_profiles")) {
    return;
  }

  const expectedColumns = [
    "id",
    "name",
    "provider_kind",
    "creds_json",
    "is_default",
    "notes",
    "last_tested_at",
    "last_test_ok",
    "last_test_message",
    "created_at",
    "updated_at",
  ];

  const hasCompatTable = expectedColumns.every((columnName) => columnExists("llm_profiles", columnName));
  if (!hasCompatTable) {
    return;
  }

  const hash = createHash("sha256")
    .update(readFileSync(join(migrationsDir, "0012_llm_profiles.sql"), "utf8"))
    .digest("hex");
  const applied = sqlite.prepare("SELECT 1 FROM __drizzle_migrations WHERE hash = ?").get(hash);
  if (!applied) {
    sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(hash, 1780020000000);
  }
}

function markHotwordReviewMigrationAppliedIfPartiallyPresent() {
  if (!tableExists("__drizzle_migrations")) {
    return;
  }

  const hotwordColumns = [
    ["project_terms", "confidence", "real NOT NULL DEFAULT 1"],
    ["project_terms", "review_status", "text NOT NULL DEFAULT 'confirmed'"],
    ["project_terms", "evidence_json", "text"],
    ["reference_material_terms", "confidence", "real NOT NULL DEFAULT 1"],
    ["reference_material_terms", "review_status", "text NOT NULL DEFAULT 'confirmed'"],
    ["reference_material_terms", "evidence_json", "text"],
    ["transcript_jobs", "hotword_snapshot_json", "text"],
  ] as const;

  const hasPartialMigration = hotwordColumns.some(([tableName, columnName]) => columnExists(tableName, columnName));
  if (!hasPartialMigration) {
    return;
  }

  for (const [tableName, columnName, definition] of hotwordColumns) {
    addColumnIfMissing(tableName, columnName, definition);
  }

  const hash = createHash("sha256")
    .update(readFileSync(join(migrationsDir, "0017_hotword_review_snapshot.sql"), "utf8"))
    .digest("hex");
  const applied = sqlite.prepare("SELECT 1 FROM __drizzle_migrations WHERE hash = ?").get(hash);
  if (!applied) {
    sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(hash, 1780190000000);
  }
}

function applyCompatMigrations() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key text PRIMARY KEY NOT NULL,
      value text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_credentials (
      provider text PRIMARY KEY NOT NULL,
      account_id text NOT NULL,
      access_token text NOT NULL,
      refresh_token text,
      id_token text,
      expires_at text,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
  `);
  encryptPlaintextAppSettings();

  addColumnIfMissing("projects", "project_type", "text");
  addColumnIfMissing("projects", "speaker", "text");
  addColumnIfMissing("projects", "deleted_at", "text");
  addColumnIfMissing("media_files", "audio_size_bytes", "integer");
  addColumnIfMissing("media_files", "summary_json", "text");
  addColumnIfMissing("media_files", "deleted_at", "text");
  addColumnIfMissing("transcript_segments", "is_marked", "integer NOT NULL DEFAULT 0");
  addColumnIfMissing("transcript_segments", "reviewer_note", "text");
  addColumnIfMissing("transcript_jobs", "transport", "text NOT NULL DEFAULT 'standard'");
  addColumnIfMissing("transcript_jobs", "created_at", "text NOT NULL DEFAULT ''");
  addColumnIfMissing("transcript_jobs", "updated_at", "text NOT NULL DEFAULT ''");
  addColumnIfMissing("transcript_jobs", "deleted_at", "text");
  addColumnIfMissing("transcript_jobs", "progress_percent", "integer");
  addColumnIfMissing("transcript_jobs", "progress_message", "text");
  addColumnIfMissing("transcript_jobs", "hotword_snapshot_json", "text");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS dictionaries (
      id text PRIMARY KEY NOT NULL,
      name text NOT NULL,
      scope text NOT NULL,
      project_id text REFERENCES projects(id) ON DELETE CASCADE,
      description text,
      enabled integer NOT NULL DEFAULT 1,
      priority integer NOT NULL DEFAULT 100,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS dictionaries_name_unique
      ON dictionaries(name);

    CREATE TABLE IF NOT EXISTS dict_entries (
      id text PRIMARY KEY NOT NULL,
      dict_id text NOT NULL REFERENCES dictionaries(id) ON DELETE CASCADE,
      pattern text NOT NULL,
      replacement text NOT NULL,
      match_type text NOT NULL,
      case_sensitive integer NOT NULL DEFAULT 1,
      priority integer NOT NULL DEFAULT 100,
      enabled integer NOT NULL DEFAULT 1,
      note text,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS dict_entries_dict_pattern_match_unique
      ON dict_entries(dict_id, pattern, match_type);

    CREATE TABLE IF NOT EXISTS error_corrections (
      id text PRIMARY KEY NOT NULL,
      segment_id text NOT NULL REFERENCES transcript_segments(id) ON DELETE CASCADE,
      job_id text NOT NULL REFERENCES transcript_jobs(id) ON DELETE CASCADE,
      project_id text REFERENCES projects(id) ON DELETE CASCADE,
      media_file_id text REFERENCES media_files(id) ON DELETE CASCADE,
      original_text text NOT NULL,
      edited_text text NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      dict_entry_id text REFERENCES dict_entries(id) ON DELETE SET NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE INDEX IF NOT EXISTS error_corrections_segment_id_idx
      ON error_corrections(segment_id);

    CREATE INDEX IF NOT EXISTS error_corrections_status_idx
      ON error_corrections(status);

    CREATE INDEX IF NOT EXISTS error_corrections_project_id_idx
      ON error_corrections(project_id);

    CREATE UNIQUE INDEX IF NOT EXISTS error_corrections_segment_text_unique
      ON error_corrections(segment_id, original_text, edited_text);

    CREATE TABLE IF NOT EXISTS error_reports (
      id text PRIMARY KEY NOT NULL,
      occurred_at text NOT NULL,
      source text NOT NULL,
      message text NOT NULL,
      stack text,
      context_json text,
      user_action text
    );

    CREATE INDEX IF NOT EXISTS error_reports_occurred_at_idx
      ON error_reports(occurred_at);

    CREATE INDEX IF NOT EXISTS error_reports_source_idx
      ON error_reports(source);

    CREATE TABLE IF NOT EXISTS transcript_revisions (
      id text PRIMARY KEY NOT NULL,
      job_id text NOT NULL REFERENCES transcript_jobs(id) ON DELETE CASCADE,
      scope text NOT NULL,
      mode text NOT NULL DEFAULT 'polished',
      target_segment_id text REFERENCES transcript_segments(id) ON DELETE SET NULL,
      status text NOT NULL,
      provider text NOT NULL,
      model text NOT NULL,
      llm_profile_id text,
      llm_profile_label text,
      diff text,
      content_json text,
      result_json text,
      tokens_used integer,
      estimated_cost real,
      final_cost real,
      progress_percent integer NOT NULL DEFAULT 0,
      progress_step text,
      progress_detail text,
      estimated_remaining_seconds integer,
      partial_failure_count integer NOT NULL DEFAULT 0,
      cancelled_at text,
      error_message text,
      created_at text NOT NULL,
      finished_at text
    );

    CREATE TABLE IF NOT EXISTS personal_memories (
      id text PRIMARY KEY NOT NULL DEFAULT 'singleton',
      content text NOT NULL DEFAULT '',
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS llm_profiles (
      id text PRIMARY KEY NOT NULL,
      name text NOT NULL,
      provider_kind text NOT NULL,
      creds_json text NOT NULL,
      is_default integer NOT NULL DEFAULT 0,
      notes text,
      last_tested_at text,
      last_test_ok integer,
      last_test_message text,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS llm_profiles_default_unique
      ON llm_profiles(is_default) WHERE is_default = 1;

    CREATE TABLE IF NOT EXISTS project_assets (
      id text PRIMARY KEY NOT NULL,
      project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      original_name text NOT NULL,
      original_path text NOT NULL,
      mime_type text NOT NULL,
      size_bytes integer NOT NULL,
      extracted_text text,
      status text NOT NULL,
      error_message text,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE INDEX IF NOT EXISTS project_assets_project_id_idx
      ON project_assets(project_id);

    CREATE TABLE IF NOT EXISTS project_terms (
      id text PRIMARY KEY NOT NULL,
      project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      asset_id text REFERENCES project_assets(id) ON DELETE CASCADE,
      term text NOT NULL,
      frequency integer NOT NULL DEFAULT 1,
      source text NOT NULL,
      enabled integer NOT NULL DEFAULT 1,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS project_terms_project_term_unique
      ON project_terms(project_id, term);

    CREATE INDEX IF NOT EXISTS project_terms_project_id_idx
      ON project_terms(project_id);

    CREATE INDEX IF NOT EXISTS project_terms_asset_id_idx
      ON project_terms(asset_id);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id text PRIMARY KEY NOT NULL,
      user_id text NOT NULL DEFAULT 'local',
      action text NOT NULL,
      entity_type text NOT NULL,
      entity_id text NOT NULL,
      entity_name text,
      changes text,
      ip text,
      created_at text NOT NULL
    );

    CREATE INDEX IF NOT EXISTS audit_logs_created_at_idx
      ON audit_logs(created_at);

    CREATE INDEX IF NOT EXISTS audit_logs_entity_idx
      ON audit_logs(entity_type, entity_id);
  `);

  addColumnIfMissing("transcript_revisions", "mode", "text NOT NULL DEFAULT 'polished'");
  normalizeTranscriptRevisionModes();
  addColumnIfMissing("transcript_revisions", "content_json", "text");
  addColumnIfMissing("transcript_revisions", "result_json", "text");
  addColumnIfMissing("transcript_revisions", "hallucination_segments_json", "text");
  addColumnIfMissing("transcript_revisions", "final_cost", "real");
  addColumnIfMissing("transcript_revisions", "progress_percent", "integer NOT NULL DEFAULT 0");
  addColumnIfMissing("transcript_revisions", "progress_step", "text");
  addColumnIfMissing("transcript_revisions", "progress_detail", "text");
  addColumnIfMissing("transcript_revisions", "estimated_remaining_seconds", "integer");
  addColumnIfMissing("transcript_revisions", "partial_failure_count", "integer NOT NULL DEFAULT 0");
  addColumnIfMissing("transcript_revisions", "cancelled_at", "text");
  addColumnIfMissing("transcript_revisions", "llm_profile_id", "text");
  addColumnIfMissing("transcript_revisions", "llm_profile_label", "text");
  addColumnIfMissing("project_terms", "confidence", "real NOT NULL DEFAULT 1");
  addColumnIfMissing("project_terms", "review_status", "text NOT NULL DEFAULT 'confirmed'");
  addColumnIfMissing("project_terms", "evidence_json", "text");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS transcript_revision_batches (
      id text PRIMARY KEY NOT NULL,
      revision_id text NOT NULL REFERENCES transcript_revisions(id) ON DELETE CASCADE,
      batch_index integer NOT NULL,
      segment_start_id text NOT NULL,
      segment_end_id text NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      result_diff_json text,
      partial_content text,
      tokens_used integer,
      prompt_tokens integer,
      completion_tokens integer,
      started_at text,
      finished_at text,
      error_message text,
      error_code text,
      error_category text,
      http_status integer,
      retry_count integer NOT NULL DEFAULT 0,
      created_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_revision_batches_unique
      ON transcript_revision_batches(revision_id, batch_index);

    CREATE INDEX IF NOT EXISTS idx_revision_batches_status
      ON transcript_revision_batches(status);

    CREATE INDEX IF NOT EXISTS idx_revision_batches_revision
      ON transcript_revision_batches(revision_id);

    CREATE TABLE IF NOT EXISTS batch_jobs (
      id text PRIMARY KEY NOT NULL,
      type text NOT NULL,
      total integer NOT NULL,
      done integer NOT NULL DEFAULT 0,
      failed integer NOT NULL DEFAULT 0,
      status text NOT NULL,
      payload_json text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS obsidian_config (
      id text PRIMARY KEY NOT NULL DEFAULT 'singleton',
      vault_path text NOT NULL DEFAULT '',
      subfolder text NOT NULL DEFAULT '听课记/',
      auto_sync_enabled integer NOT NULL DEFAULT 0,
      sync_options_json text NOT NULL DEFAULT '{}',
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reference_materials (
      id text PRIMARY KEY NOT NULL,
      name text NOT NULL,
      description text,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reference_material_files (
      id text PRIMARY KEY NOT NULL,
      reference_id text NOT NULL REFERENCES reference_materials(id) ON DELETE CASCADE,
      type text NOT NULL,
      file_path text,
      original_name text NOT NULL,
      extracted_text text,
      created_at text NOT NULL
    );

    CREATE INDEX IF NOT EXISTS reference_material_files_reference_id_idx
      ON reference_material_files(reference_id);

    CREATE TABLE IF NOT EXISTS reference_material_terms (
      id text PRIMARY KEY NOT NULL,
      reference_id text NOT NULL REFERENCES reference_materials(id) ON DELETE CASCADE,
      term text NOT NULL,
      source text NOT NULL,
      enabled integer NOT NULL DEFAULT 1,
      created_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS reference_material_terms_reference_term_unique
      ON reference_material_terms(reference_id, term);

    CREATE INDEX IF NOT EXISTS reference_material_terms_reference_id_idx
      ON reference_material_terms(reference_id);

    CREATE TABLE IF NOT EXISTS project_reference_associations (
      project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      reference_id text NOT NULL REFERENCES reference_materials(id) ON DELETE CASCADE,
      created_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS project_reference_associations_unique
      ON project_reference_associations(project_id, reference_id);

    CREATE INDEX IF NOT EXISTS project_reference_associations_project_id_idx
      ON project_reference_associations(project_id);

    CREATE INDEX IF NOT EXISTS project_reference_associations_reference_id_idx
      ON project_reference_associations(reference_id);

    CREATE TABLE IF NOT EXISTS frequent_term_classifications (
      job_id text NOT NULL REFERENCES transcript_jobs(id) ON DELETE CASCADE,
      term text NOT NULL,
      source_hash text NOT NULL,
      category text NOT NULL,
      reason text,
      model text NOT NULL,
      classified_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS frequent_term_classifications_unique
      ON frequent_term_classifications(job_id, term, model, source_hash);

    CREATE INDEX IF NOT EXISTS frequent_term_classifications_job_id_idx
      ON frequent_term_classifications(job_id);

    CREATE TABLE IF NOT EXISTS job_pending_actions (
      id text PRIMARY KEY NOT NULL,
      job_id text NOT NULL REFERENCES transcript_jobs(id) ON DELETE CASCADE,
      action text NOT NULL,
      source text NOT NULL,
      term text NOT NULL,
      segment_id text NOT NULL REFERENCES transcript_segments(id) ON DELETE CASCADE,
      dictionary_id text REFERENCES dictionaries(id) ON DELETE SET NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS job_pending_actions_unique
      ON job_pending_actions(job_id, source, term, segment_id);

    CREATE INDEX IF NOT EXISTS job_pending_actions_job_id_idx
      ON job_pending_actions(job_id);

    CREATE INDEX IF NOT EXISTS job_pending_actions_segment_id_idx
      ON job_pending_actions(segment_id);
  `);

  addColumnIfMissing("transcript_revision_batches", "error_code", "text");
  addColumnIfMissing("transcript_revision_batches", "error_category", "text");
  addColumnIfMissing("transcript_revision_batches", "http_status", "integer");
  addColumnIfMissing("reference_material_terms", "confidence", "real NOT NULL DEFAULT 1");
  addColumnIfMissing("reference_material_terms", "review_status", "text NOT NULL DEFAULT 'confirmed'");
  addColumnIfMissing("reference_material_terms", "evidence_json", "text");
  ensureCoreQueryIndexes();
}

function ensureCoreQueryIndexes() {
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS projects_deleted_created_idx
      ON projects(deleted_at, created_at);

    CREATE INDEX IF NOT EXISTS projects_deleted_updated_idx
      ON projects(deleted_at, updated_at);

    CREATE INDEX IF NOT EXISTS media_files_project_deleted_created_idx
      ON media_files(project_id, deleted_at, created_at);

    CREATE INDEX IF NOT EXISTS media_files_project_deleted_updated_idx
      ON media_files(project_id, deleted_at, updated_at);

    CREATE INDEX IF NOT EXISTS media_files_project_source_url_idx
      ON media_files(project_id, source_url);

    CREATE INDEX IF NOT EXISTS transcript_jobs_media_deleted_created_idx
      ON transcript_jobs(media_file_id, deleted_at, created_at);

    CREATE INDEX IF NOT EXISTS transcript_jobs_deleted_updated_idx
      ON transcript_jobs(deleted_at, updated_at);

    CREATE INDEX IF NOT EXISTS transcript_jobs_poller_idx
      ON transcript_jobs(transport, status, deleted_at);

    CREATE INDEX IF NOT EXISTS transcript_segments_job_idx_idx
      ON transcript_segments(transcript_job_id, idx);

    CREATE INDEX IF NOT EXISTS transcript_segments_job_marked_idx
      ON transcript_segments(transcript_job_id, is_marked, idx);

    CREATE INDEX IF NOT EXISTS transcript_revisions_job_created_idx
      ON transcript_revisions(job_id, created_at);

    CREATE INDEX IF NOT EXISTS transcript_revisions_job_status_created_idx
      ON transcript_revisions(job_id, status, created_at);

    CREATE INDEX IF NOT EXISTS transcript_revisions_mode_status_finished_idx
      ON transcript_revisions(mode, status, finished_at);
  `);
}

function addColumnIfMissing(tableName: string, columnName: string, definition: string) {
  if (columnExists(tableName, columnName)) {
    return;
  }

  sqlite.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

function normalizeTranscriptRevisionModes() {
  if (!tableExists("transcript_revisions") || !columnExists("transcript_revisions", "mode")) {
    return;
  }

  sqlite.exec(`
    UPDATE transcript_revisions SET mode = 'verbatim' WHERE mode IN ('sentence', '逐句', 'transcribe_verbatim');
    UPDATE transcript_revisions SET mode = 'polished' WHERE mode IN ('fluent', 'smooth', '通顺', 'polish_fluent');
    UPDATE transcript_revisions SET mode = 'summary' WHERE mode IN ('outline', '总结', 'summary_outline');
    UPDATE transcript_revisions SET mode = 'doubts' WHERE mode IN ('suspicious', 'mark_doubts');
  `);
}

function encryptPlaintextAppSettings() {
  const select = sqlite.prepare("SELECT key, value FROM app_settings WHERE key = ?");
  const update = sqlite.prepare("UPDATE app_settings SET value = ?, updated_at = ? WHERE key = ?");
  const timestamp = new Date().toISOString();

  for (const key of encryptedSettingKeys) {
    const row = select.get(key) as { key: string; value: string } | undefined;
    if (!row?.value || isEncryptedCredentialValue(row.value)) {
      continue;
    }
    update.run(encryptCredentialValue(row.value), timestamp, key);
  }
}

function tableExists(tableName: string) {
  const row = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
  return Boolean(row);
}

function columnExists(tableName: string, columnName: string) {
  const rows = sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === columnName);
}

// 定期执行 WAL checkpoint，防止文件膨胀
const checkpointIntervalMs = 5 * 60 * 1000; // 5 分钟
const shouldRunDatabaseTimers = process.env.NODE_ENV !== "test" && process.env.VITEST !== "true";

function runWALCheckpoint() {
  try {
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
  } catch (error) {
    console.error("WAL checkpoint failed:", error);
  }
}

// 启动后先执行一次，然后定期执行。测试环境禁用，避免 Windows 临时库文件清理时被计时器占用。
const initialCheckpointTimer = shouldRunDatabaseTimers ? setTimeout(() => runWALCheckpoint(), 1000) : null;
initialCheckpointTimer?.unref();

const checkpointTimer = shouldRunDatabaseTimers ? setInterval(() => runWALCheckpoint(), checkpointIntervalMs) : null;
checkpointTimer?.unref();

export function closeDatabaseTimers() {
  if (initialCheckpointTimer) {
    clearTimeout(initialCheckpointTimer);
  }
  if (checkpointTimer) {
    clearInterval(checkpointTimer);
  }
}

export function closeDatabase() {
  closeDatabaseTimers();
  if (!databaseClosed) {
    sqlite.close();
    databaseClosed = true;
  }
}
