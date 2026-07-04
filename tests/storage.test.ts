import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/storage/migrations.js';
import { hasColumn } from '../src/storage/schema.js';
import { Repository } from '../src/storage/repository.js';
import type { JobMatch, JobPosting } from '../src/types.js';

function freshDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

function job(over: Partial<JobPosting> = {}): JobPosting {
  return {
    id: 'rss_aaa111',
    source: 'rss',
    sourceUrl: 'https://remoteok.com/jobs/aaa111',
    applyUrl: 'https://remoteok.com/jobs/aaa111/apply',
    sourceCreatedAt: '2026-06-30T00:00:00.000Z',
    firstSeenAt: '2026-07-01T00:00:00.000Z',
    title: 'Senior Angular Developer',
    company: 'RemoteCo',
    location: 'Worldwide',
    workModeRaw: 'remote',
    description: 'Angular + TypeScript role.',
    snippet: 'Angular + TypeScript role.',
    tags: ['angular', 'typescript'],
    salary: '$70k',
    language: 'en',
    contentHash: 'hash_a',
    ...over,
  };
}

function match(over: Partial<JobMatch> = {}): JobMatch {
  return {
    match_score: 85,
    geo_tier: 3,
    work_mode: 'remote',
    reasons: ['Strong Angular overlap'],
    red_flags: [],
    apply_url: 'https://remoteok.com/jobs/aaa111/apply',
    ...over,
  };
}

describe('migrations', () => {
  it('records versions and is idempotent', () => {
    const db = new Database(':memory:');
    const first = runMigrations(db);
    expect(first.applied).toContain(1);
    expect(first.currentVersion).toBe(1);

    const second = runMigrations(db);
    expect(second.applied).toHaveLength(0); // nothing new to apply
    expect(second.currentVersion).toBe(1);

    const rows = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all();
    expect(rows).toEqual([{ version: 1 }]);
    db.close();
  });

  it('creates the job-domain columns', () => {
    const db = freshDb();
    expect(hasColumn(db, 'source_items', 'company')).toBe(true);
    expect(hasColumn(db, 'source_items', 'apply_url')).toBe(true);
    expect(hasColumn(db, 'job_matches', 'geo_tier')).toBe(true);
    expect(hasColumn(db, 'job_matches', 'red_flags')).toBe(true);
    db.close();
  });
});

describe('Repository.insertJobs (dedup)', () => {
  it('inserts new jobs and skips duplicates on a second run', () => {
    const db = freshDb();
    const repo = new Repository(db);

    const first = repo.insertJobs([job(), job({ id: 'rss_b', contentHash: 'hash_b' })]);
    expect(first.inserted).toBe(2);
    expect(first.skipped).toBe(0);
    expect(repo.countSourceItems()).toBe(2);

    // Re-running the same collection must not duplicate.
    const second = repo.insertJobs([job(), job({ id: 'rss_b', contentHash: 'hash_b' })]);
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(2);
    expect(repo.countSourceItems()).toBe(2);
    db.close();
  });

  it('persists tags, apply url and salary', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertJobs([job()]);

    const row = db
      .prepare('SELECT tags, apply_url, salary FROM source_items WHERE id = ?')
      .get('rss_aaa111') as { tags: string | null; apply_url: string | null; salary: string | null };
    expect(JSON.parse(row.tags ?? '[]')).toEqual(['angular', 'typescript']);
    expect(row.apply_url).toContain('/apply');
    expect(row.salary).toBe('$70k');
    db.close();
  });
});

describe('Repository.findExistingByContentHash', () => {
  it('returns only known hashes', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertJobs([job()]);
    const existing = repo.findExistingByContentHash(['hash_a', 'hash_unknown']);
    expect(existing.has('hash_a')).toBe(true);
    expect(existing.has('hash_unknown')).toBe(false);
    expect(repo.findExistingByContentHash([]).size).toBe(0);
    db.close();
  });
});

describe('Repository.getUnmatchedJobs', () => {
  it('returns stored jobs with tags and work mode restored', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertJobs([job()]);

    const unmatched = repo.getUnmatchedJobs();
    expect(unmatched).toHaveLength(1);
    const j = unmatched[0];
    expect(j?.tags).toEqual(['angular', 'typescript']);
    expect(j?.workModeRaw).toBe('remote');
    expect(j?.company).toBe('RemoteCo');
    db.close();
  });

  it('excludes jobs that already have a match', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertJobs([job()]);
    repo.insertMatch({
      sourceItemId: 'rss_aaa111',
      match: match(),
      finalScore: 67.25,
      geoTier: 3,
      aiProvider: 'mock',
      aiModel: 'mock',
    });
    expect(repo.getUnmatchedJobs()).toHaveLength(0);
    db.close();
  });
});

describe('Repository.insertMatch', () => {
  it('persists reasons/red_flags as JSON with tier + final score', () => {
    const db = freshDb();
    const repo = new Repository(db);
    repo.insertJobs([job()]);
    const id = repo.insertMatch({
      sourceItemId: 'rss_aaa111',
      match: match({ red_flags: ['US-only timezone'] }),
      finalScore: 55.25,
      geoTier: 2,
      aiProvider: 'nararouter',
      aiModel: 'mimo',
    });
    const row = db
      .prepare('SELECT geo_tier, final_score, reasons, red_flags, ai_provider FROM job_matches WHERE id = ?')
      .get(id) as {
      geo_tier: number;
      final_score: number;
      reasons: string;
      red_flags: string;
      ai_provider: string;
    };
    expect(row.geo_tier).toBe(2);
    expect(row.final_score).toBe(55.25);
    expect(JSON.parse(row.reasons)).toEqual(['Strong Angular overlap']);
    expect(JSON.parse(row.red_flags)).toEqual(['US-only timezone']);
    expect(row.ai_provider).toBe('nararouter');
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
