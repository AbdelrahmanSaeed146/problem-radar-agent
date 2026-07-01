/**
 * SQLite connection helpers (better-sqlite3).
 *
 * The DB is local-first and lives at the path encoded in DATABASE_URL, e.g.
 * `file:./data/problem-radar.db`. The parent directory is created on demand.
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Convert a `DATABASE_URL` into a filesystem path. */
export function resolveDbPath(databaseUrl: string): string {
  const raw = databaseUrl.startsWith('file:') ? databaseUrl.slice('file:'.length) : databaseUrl;
  return resolve(process.cwd(), raw);
}

export type Db = Database.Database;

/**
 * Open (and create if needed) the SQLite database. Enables WAL journaling and
 * foreign-key enforcement, which are off by default in SQLite.
 */
export function openDb(databaseUrl: string): Db {
  const path = resolveDbPath(databaseUrl);
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}
