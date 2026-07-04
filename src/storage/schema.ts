/**
 * Database schema (SQLite) — job-hunter domain.
 *
 * Dedup is enforced at the DB layer: UNIQUE(content_hash) on source_items so
 * `INSERT OR IGNORE` is safe across repeated/concurrent runs (dedup on job
 * URL + title). Everything uses `IF NOT EXISTS`, so applying the schema is
 * idempotent.
 */
import type { Db } from './db.js';

export const SCHEMA_SQL = `
-- Normalized job postings collected from sources.
CREATE TABLE IF NOT EXISTS source_items (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  apply_url TEXT,
  source_created_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  title TEXT,
  company TEXT,
  location TEXT,
  work_mode TEXT,
  description TEXT,
  snippet TEXT,
  tags TEXT,
  salary TEXT,
  language TEXT,
  raw_json TEXT,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_source_items_content_hash ON source_items(content_hash);
CREATE INDEX IF NOT EXISTS idx_source_items_status ON source_items(status);
CREATE INDEX IF NOT EXISTS idx_source_items_source ON source_items(source);

-- AI matcher output per job posting.
CREATE TABLE IF NOT EXISTS job_matches (
  id TEXT PRIMARY KEY,
  source_item_id TEXT NOT NULL,
  matched_at TEXT NOT NULL,

  match_score INTEGER NOT NULL,
  geo_tier INTEGER NOT NULL,
  work_mode TEXT NOT NULL,
  final_score REAL NOT NULL,

  reasons TEXT,
  red_flags TEXT,
  apply_url TEXT,

  ai_provider TEXT NOT NULL,
  ai_model TEXT NOT NULL,
  ai_raw_json TEXT,

  FOREIGN KEY(source_item_id) REFERENCES source_items(id)
);
CREATE INDEX IF NOT EXISTS idx_job_matches_source_item ON job_matches(source_item_id);
CREATE INDEX IF NOT EXISTS idx_job_matches_final_score ON job_matches(final_score);
CREATE INDEX IF NOT EXISTS idx_job_matches_matched_at ON job_matches(matched_at);

-- Human review layer.
CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY,
  source_item_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  notes TEXT,
  tags TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,

  FOREIGN KEY(source_item_id) REFERENCES source_items(id),
  FOREIGN KEY(match_id) REFERENCES job_matches(id)
);
CREATE INDEX IF NOT EXISTS idx_findings_status ON findings(status);

-- Each scheduled/manual run.
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  run_type TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  collected_count INTEGER DEFAULT 0,
  filtered_count INTEGER DEFAULT 0,
  classified_count INTEGER DEFAULT 0,
  reported_count INTEGER DEFAULT 0,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_started_at ON runs(started_at);

-- Telegram reports and weekly memos.
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL,
  run_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_to_telegram INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_type_created ON reports(report_type, created_at);

-- Per-source run tracking (drives the Sources page + per-source run buttons).
-- \`metadata\` holds source-specific extras as JSON (e.g. Apify actor/run/dataset ids).
CREATE TABLE IF NOT EXISTS source_runs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  run_id TEXT,
  mode TEXT NOT NULL DEFAULT 'auto',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  collected_count INTEGER DEFAULT 0,
  kept_count INTEGER DEFAULT 0,
  classified_count INTEGER DEFAULT 0,
  error_message TEXT,
  metadata TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_runs_source_started ON source_runs(source, started_at);
`;

/** List of tables the schema is expected to create (used by tests/diagnostics). */
export const EXPECTED_TABLES = [
  'source_items',
  'job_matches',
  'findings',
  'runs',
  'reports',
  'source_runs',
] as const;

/** Apply the base schema to an open database. Idempotent. */
export function applySchema(db: Db): void {
  db.exec(SCHEMA_SQL);
}

/** True if `column` exists on `table`. (table/column come from code constants.) */
export function hasColumn(db: Db, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

/** Add a column if it does not already exist (SQLite has no ADD COLUMN IF NOT EXISTS). */
export function addColumnIfMissing(db: Db, table: string, column: string, type: string): void {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}
