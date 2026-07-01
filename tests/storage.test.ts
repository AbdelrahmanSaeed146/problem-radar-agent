import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/storage/migrations.js';
import { hasColumn } from '../src/storage/schema.js';
import { Repository } from '../src/storage/repository.js';
import type { ProblemCandidate } from '../src/types.js';

function freshDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

function candidate(over: Partial<ProblemCandidate> = {}): ProblemCandidate {
  return {
    id: 'reddit_aaa111',
    source: 'reddit',
    sourceUrl: 'https://www.reddit.com/r/smallbusiness/comments/aaa111/x/',
    sourceCreatedAt: '2026-06-30T00:00:00.000Z',
    firstSeenAt: '2026-07-01T00:00:00.000Z',
    title: 'Struggling to manage payments',
    body: 'manual process in a spreadsheet',
    snippet: 'manual process in a spreadsheet',
    commentsSample: ['same problem here', 'I use WhatsApp'],
    subreddit: 'smallbusiness',
    language: 'en',
    engagement: { score: 120, numComments: 30, upvoteRatio: 0.97 },
    contentHash: 'hash_a',
    ...over,
  };
}

describe('migrations', () => {
  it('records versions and is idempotent', () => {
    const db = new Database(':memory:');
    const first = runMigrations(db);
    expect(first.applied).toContain(1);
    expect(first.applied).toContain(2);
    expect(first.applied).toContain(3);
    expect(first.applied).toContain(4);
    expect(first.currentVersion).toBe(4);

    const second = runMigrations(db);
    expect(second.applied).toHaveLength(0); // nothing new to apply
    expect(second.currentVersion).toBe(4);

    const rows = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all();
    expect(rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }]);
    db.close();
  });

  it('adds the engagement and evidence_quote columns', () => {
    const db = freshDb();
    expect(hasColumn(db, 'source_items', 'engagement')).toBe(true);
    expect(hasColumn(db, 'classifications', 'evidence_quote')).toBe(true);
    db.close();
  });
});

describe('Repository.insertSourceItems (dedup)', () => {
  it('inserts new items and skips duplicates on a second run', () => {
    const db = freshDb();
    const repo = new Repository(db);

    const first = repo.insertSourceItems([candidate(), candidate({ id: 'reddit_b', contentHash: 'hash_b' })]);
    expect(first.inserted).toBe(2);
    expect(first.skipped).toBe(0);
    expect(repo.countSourceItems()).toBe(2);

    // Re-running the same collection must not duplicate.
    const second = repo.insertSourceItems([candidate(), candidate({ id: 'reddit_b', contentHash: 'hash_b' })]);
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(2);
    expect(repo.countSourceItems()).toBe(2);
    db.close();
  });

  it('persists engagement and comment sample', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertSourceItems([candidate()]);

    const row = db
      .prepare('SELECT engagement, raw_json FROM source_items WHERE id = ?')
      .get('reddit_aaa111') as { engagement: string | null; raw_json: string | null };
    expect(JSON.parse(row.engagement ?? '{}')).toMatchObject({ score: 120, numComments: 30 });
    expect(JSON.parse(row.raw_json ?? '{}').commentsSample).toHaveLength(2);
    db.close();
  });
});

describe('Repository.findExistingByContentHash', () => {
  it('returns only known hashes', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertSourceItems([candidate()]);
    const existing = repo.findExistingByContentHash(['hash_a', 'hash_unknown']);
    expect(existing.has('hash_a')).toBe(true);
    expect(existing.has('hash_unknown')).toBe(false);
    expect(repo.findExistingByContentHash([]).size).toBe(0);
    db.close();
  });
});

describe('Repository.getUnclassifiedCandidates', () => {
  it('returns stored candidates with engagement and comments restored', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertSourceItems([candidate()]);

    const unclassified = repo.getUnclassifiedCandidates();
    expect(unclassified).toHaveLength(1);
    const c = unclassified[0];
    expect(c?.engagement?.score).toBe(120);
    expect(c?.commentsSample).toHaveLength(2);
    expect(c?.language).toBe('en');
  });

  it('excludes items that already have a classification', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertSourceItems([candidate()]);

    // Simulate a classification row for the item.
    db.prepare(
      `INSERT INTO classifications
        (id, source_item_id, classified_at, is_problem, pain_score, money_signal_score,
         urgency_score, frequency_signal_score, solo_feasibility_score, egypt_fit_score,
         final_score, ai_provider, ai_model)
       VALUES ('c1', 'reddit_aaa111', '2026-07-01', 1, 8, 7, 6, 5, 8, 5, 7.0, 'mock', 'mock')`,
    ).run();

    expect(repo.getUnclassifiedCandidates()).toHaveLength(0);
    db.close();
  });
});

describe('Repository run tracking', () => {
  it('creates a running run then finishes it with counts', () => {
    const db = freshDb();
    const repo = new Repository(db);

    const id = repo.createRun('daily');
    const running = db.prepare('SELECT status FROM runs WHERE id = ?').get(id) as { status: string };
    expect(running.status).toBe('running');

    repo.finishRun(id, { status: 'success', collected: 10, filtered: 3, classified: 3, reported: 2 });
    const done = db
      .prepare('SELECT status, finished_at, collected_count, reported_count FROM runs WHERE id = ?')
      .get(id) as {
      status: string;
      finished_at: string | null;
      collected_count: number;
      reported_count: number;
    };
    expect(done.status).toBe('success');
    expect(done.finished_at).not.toBeNull();
    expect(done.collected_count).toBe(10);
    expect(done.reported_count).toBe(2);
    db.close();
  });
});
