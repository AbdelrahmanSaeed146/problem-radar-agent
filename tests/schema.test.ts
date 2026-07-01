import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { applySchema, EXPECTED_TABLES } from '../src/storage/schema.js';
import { resolveDbPath } from '../src/storage/db.js';

describe('applySchema', () => {
  it('creates all expected tables', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tables = rows.map((r) => r.name);
    for (const t of EXPECTED_TABLES) {
      expect(tables).toContain(t);
    }
    db.close();
  });

  it('is idempotent (safe to apply twice)', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(() => applySchema(db)).not.toThrow();
    db.close();
  });

  it('enforces UNIQUE(content_hash) on source_items', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const insert = db.prepare(
      `INSERT INTO source_items (id, source, source_url, first_seen_at, last_seen_at, content_hash)
       VALUES (?, 'reddit', 'http://example.com', '2026-07-01', '2026-07-01', 'HASH1')`,
    );
    insert.run('a');
    expect(() => insert.run('b')).toThrow();
    db.close();
  });
});

describe('resolveDbPath', () => {
  it('strips the file: prefix and returns an absolute path', () => {
    const p = resolveDbPath('file:./data/x.db');
    expect(p).not.toContain('file:');
    expect(p.endsWith('x.db') || p.endsWith('x.db'.replace('/', '\\'))).toBe(true);
  });
});
