/**
 * Database schema (SQLite).
 *
 * Tables mirror the project plan (section 7). A few indexes are added on top of
 * the plan for dedup and query performance:
 *   - UNIQUE(content_hash) on source_items enforces deduplication at the DB layer
 *     so `INSERT OR IGNORE` is safe even across concurrent/repeated runs.
 *
 * Everything uses `IF NOT EXISTS`, so applying the schema is idempotent.
 */
import type { Db } from './db.js';

export const SCHEMA_SQL = `
-- Raw normalized candidates from sources.
CREATE TABLE IF NOT EXISTS source_items (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_created_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  title TEXT,
  body TEXT,
  snippet TEXT,
  author_hash TEXT,
  subreddit TEXT,
  language TEXT,
  raw_json TEXT,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_source_items_content_hash ON source_items(content_hash);
CREATE INDEX IF NOT EXISTS idx_source_items_status ON source_items(status);
CREATE INDEX IF NOT EXISTS idx_source_items_source ON source_items(source);

-- AI output per source item.
CREATE TABLE IF NOT EXISTS classifications (
  id TEXT PRIMARY KEY,
  source_item_id TEXT NOT NULL,
  classified_at TEXT NOT NULL,

  is_problem INTEGER NOT NULL,
  pain_score INTEGER NOT NULL,
  money_signal_score INTEGER NOT NULL,
  urgency_score INTEGER NOT NULL,
  frequency_signal_score INTEGER NOT NULL,
  solo_feasibility_score INTEGER NOT NULL,
  egypt_fit_score INTEGER NOT NULL,
  final_score REAL NOT NULL,

  target_user TEXT,
  problem_summary TEXT,
  current_bad_solution TEXT,
  possible_offer TEXT,
  product_type TEXT,
  manual_mvp TEXT,
  next_action TEXT,
  reject_reason TEXT,

  ai_provider TEXT NOT NULL,
  ai_model TEXT NOT NULL,
  ai_raw_json TEXT,

  FOREIGN KEY(source_item_id) REFERENCES source_items(id)
);
CREATE INDEX IF NOT EXISTS idx_classifications_source_item ON classifications(source_item_id);
CREATE INDEX IF NOT EXISTS idx_classifications_final_score ON classifications(final_score);
CREATE INDEX IF NOT EXISTS idx_classifications_classified_at ON classifications(classified_at);

-- Human review layer.
CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY,
  source_item_id TEXT NOT NULL,
  classification_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  notes TEXT,
  tags TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,

  FOREIGN KEY(source_item_id) REFERENCES source_items(id),
  FOREIGN KEY(classification_id) REFERENCES classifications(id)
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
`;

/** List of tables the schema is expected to create (used by tests/diagnostics). */
export const EXPECTED_TABLES = [
  'source_items',
  'classifications',
  'findings',
  'runs',
  'reports',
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
