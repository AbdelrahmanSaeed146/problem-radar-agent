/**
 * Versioned, idempotent migration runner.
 *
 * Run with: `npm run migrate`
 *
 * Each migration has a monotonically increasing `version`. Applied versions are
 * recorded in `schema_migrations`, so re-running only applies what's pending.
 * Migrations work on both fresh databases and a DB created before versioning
 * existed (the Phase 0 DB): v1 re-applies the base schema with CREATE IF NOT
 * EXISTS (a no-op when tables already exist), and later versions add columns
 * with guarded ALTERs.
 */
import { fileURLToPath } from 'node:url';
import { getEnv } from '../config/validateEnv.js';
import { logger } from '../util/logger.js';
import { openDb, resolveDbPath, type Db } from './db.js';
import { addColumnIfMissing, applySchema, EXPECTED_TABLES } from './schema.js';

type Migration = {
  version: number;
  name: string;
  up: (db: Db) => void;
};

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db) => applySchema(db),
  },
  {
    version: 2,
    name: 'add_engagement_and_evidence_quote',
    up: (db) => {
      // Engagement signals captured from sources (Reddit upvotes/comments, etc.), JSON.
      addColumnIfMissing(db, 'source_items', 'engagement', 'TEXT');
      // Grounding quote produced by the classifier (Phase 1 contract).
      addColumnIfMissing(db, 'classifications', 'evidence_quote', 'TEXT');
    },
  },
  {
    version: 3,
    name: 'add_source_runs',
    up: (db) => {
      // Per-source run tracking (drives the Sources page + per-source run buttons).
      // `metadata` holds source-specific extras as JSON (e.g. Apify actor/run/dataset ids).
      db.exec(`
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
        CREATE INDEX IF NOT EXISTS idx_source_runs_source_started
          ON source_runs(source, started_at);
      `);
    },
  },
  {
    version: 4,
    name: 'add_theme_key',
    up: (db) => {
      // Lightweight clustering key derived from target_user + problem_summary.
      addColumnIfMissing(db, 'classifications', 'theme_key', 'TEXT');
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_classifications_theme_key ON classifications(theme_key);',
      );
    },
  },
];

function ensureMigrationsTable(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
}

export type MigrationResult = { applied: number[]; currentVersion: number };

/** Apply all pending migrations in order. Returns which versions were applied. */
export function runMigrations(db: Db): MigrationResult {
  ensureMigrationsTable(db);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{
    version: number;
  }>;
  const appliedSet = new Set(appliedRows.map((r) => r.version));
  const record = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );

  const applied: number[] = [];
  for (const migration of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
    if (appliedSet.has(migration.version)) continue;
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      migration.up(db);
      record.run(migration.version, migration.name, now);
    });
    tx();
    applied.push(migration.version);
    logger.info('Applied migration', { version: migration.version, name: migration.name });
  }

  const currentVersion = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
  return { applied, currentVersion };
}

export function migrate(databaseUrl?: string): void {
  const url = databaseUrl ?? getEnv().DATABASE_URL;
  const path = resolveDbPath(url);
  logger.info('Running migration', { database: path });

  const db = openDb(url);
  try {
    const { applied, currentVersion } = runMigrations(db);

    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>;
    const tables = rows.map((r) => r.name).filter((n) => !n.startsWith('sqlite_'));

    const missing = EXPECTED_TABLES.filter((t) => !tables.includes(t));
    if (missing.length > 0) {
      throw new Error(`Migration finished but expected tables are missing: ${missing.join(', ')}`);
    }

    logger.info('Migration complete', {
      currentVersion,
      appliedThisRun: applied,
      tables,
    });
  } finally {
    db.close();
  }
}

// Run when invoked directly (e.g. `tsx src/storage/migrations.ts`).
const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    migrate();
  } catch (err) {
    logger.error('Migration failed', { error: err instanceof Error ? err.message : String(err) });
    process.exitCode = 1;
  }
}
