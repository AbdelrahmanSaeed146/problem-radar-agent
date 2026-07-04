import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/storage/migrations.js';
import { Repository } from '../src/storage/repository.js';
import { parseEnv } from '../src/config/validateEnv.js';
import { loadConfig, resetConfigCache, type AppConfig } from '../src/config/loadConfig.js';
import { getAllCollectors } from '../src/sources/registry.js';
import { MockRssClient } from '../src/sources/rss/rssClient.js';
import { MockGreenhouseClient } from '../src/sources/greenhouse/greenhouseClient.js';
import { MockLeverClient } from '../src/sources/lever/leverClient.js';
import { MockMatcher } from '../src/ai/MockMatcher.js';
import { MockTelegramClient, type TelegramClient } from '../src/reports/telegramClient.js';
import { runDailyPipeline, type DailyPipelineDeps } from '../src/pipeline/dailyPipeline.js';
import { DEFAULT_PREFERENCES } from '../src/profile/profileService.js';
import type { JobMatcher } from '../src/ai/JobMatcher.js';
import type { JobMatch } from '../src/types.js';

function freshDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

/** Deterministic config: 1 json + 1 rss feed, 1 greenhouse board, 1 lever board. */
function testConfig(): AppConfig {
  resetConfigCache();
  const base = loadConfig();
  return {
    ...base,
    sources: {
      ...base.sources,
      rss: {
        enabled: true,
        feeds: [
          { name: 'remoteok', type: 'json', url: 'https://remoteok.com/api', tags: ['remote'] },
          { name: 'wwr', type: 'rss', url: 'https://example.com/feed.rss', tags: [] },
        ],
      },
      greenhouse: { enabled: true, boards: ['careem'] },
      lever: { enabled: true, boards: ['toptal'] },
    },
  };
}

const CV = 'Senior Angular engineer, TypeScript, RxJS. Cairo, Egypt.';

function strongMatch(): JobMatch {
  return {
    match_score: 90,
    geo_tier: 1,
    work_mode: 'remote',
    reasons: ['Perfect Angular fit'],
    red_flags: [],
    apply_url: 'https://example.com/apply',
  };
}

function baseDeps(db: Database.Database, over: Partial<DailyPipelineDeps> = {}): DailyPipelineDeps {
  const env = parseEnv({ ENABLE_LEVER: 'true' });
  const config = testConfig();
  return {
    env,
    config,
    repo: new Repository(db),
    collectors: getAllCollectors(env, {
      rssClient: new MockRssClient(),
      greenhouseClient: new MockGreenhouseClient(),
      leverClient: new MockLeverClient(),
    }).filter((c) => c.enabled),
    matcher: new MockMatcher(),
    telegram: new MockTelegramClient(),
    cvText: CV,
    preferences: DEFAULT_PREFERENCES,
    since: new Date(Date.now() - 48 * 3600 * 1000),
    ...over,
  };
}

describe('runDailyPipeline (end-to-end, mocks)', () => {
  // Mock fixtures: rss 3 collected / 2 kept; greenhouse 2 / 1; lever 1 / 1.
  it('collects, persists, matches, reports Top N and sends Telegram', async () => {
    const db = freshDb();
    const telegram = new MockTelegramClient();
    const deps = baseDeps(db, { telegram });

    const summary = await runDailyPipeline(deps);

    expect(summary.collected).toBe(6);
    expect(summary.kept).toBe(4);
    expect(summary.inserted).toBe(4);
    expect(summary.matched).toBe(4);
    expect(summary.reported).toBeGreaterThanOrEqual(1);
    expect(summary.telegramSent).toBe(true);

    // matches persisted with reasons + tier
    const rows = db
      .prepare('SELECT match_score, geo_tier, reasons FROM job_matches')
      .all() as Array<{ match_score: number; geo_tier: number; reasons: string }>;
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => [1, 2, 3].includes(r.geo_tier))).toBe(true);
    expect(rows.some((r) => (JSON.parse(r.reasons) as string[]).length > 0)).toBe(true);

    // report saved and marked sent
    const report = db
      .prepare('SELECT body, sent_to_telegram FROM reports WHERE id = ?')
      .get(summary.reportId) as { body: string; sent_to_telegram: number };
    expect(report.sent_to_telegram).toBe(1);
    expect(report.body).toContain('Job Matches');
    expect(report.body).toContain('Apply:');
    expect(report.body).toMatch(/\[T[123]/); // tier badge
    expect(telegram.sent.length).toBeGreaterThanOrEqual(1);

    // run marked success
    const run = db.prepare('SELECT status FROM runs WHERE id = ?').get(summary.runId) as {
      status: string;
    };
    expect(run.status).toBe('success');
    db.close();
  });

  it('does not reprocess on a second run and sends "No strong job matches" message', async () => {
    const db = freshDb();
    await runDailyPipeline(baseDeps(db));

    const telegram = new MockTelegramClient();
    const second = await runDailyPipeline(baseDeps(db, { telegram }));

    expect(second.inserted).toBe(0); // dedup at storage
    expect(second.matched).toBe(0); // nothing left unmatched
    expect(second.reported).toBe(0);
    expect(second.telegramSent).toBe(true);
    expect(telegram.sent[0]).toContain('No strong job matches');

    const count = db.prepare('SELECT COUNT(*) AS n FROM source_items').get() as { n: number };
    expect(count.n).toBe(4);
    db.close();
  });

  it('keeps the report unsent when Telegram fails (non-fatal)', async () => {
    const db = freshDb();
    const failing: TelegramClient = {
      sendMessage: () => Promise.reject(new Error('telegram down')),
    };
    const summary = await runDailyPipeline(baseDeps(db, { telegram: failing }));

    expect(summary.telegramSent).toBe(false);
    const report = db
      .prepare('SELECT sent_to_telegram FROM reports WHERE id = ?')
      .get(summary.reportId) as { sent_to_telegram: number };
    expect(report.sent_to_telegram).toBe(0);

    // run still completed successfully
    const run = db.prepare('SELECT status FROM runs WHERE id = ?').get(summary.runId) as {
      status: string;
    };
    expect(run.status).toBe('success');
    db.close();
  });

  it('one failing posting does not crash the run', async () => {
    const db = freshDb();
    let calls = 0;
    const flaky: JobMatcher = {
      provider: 'stub',
      model: 'stub',
      matchJob: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('boom'))
          : Promise.resolve(strongMatch());
      },
    };
    const summary = await runDailyPipeline(baseDeps(db, { matcher: flaky }));

    expect(summary.matchErrors).toBe(1);
    expect(summary.matched).toBe(3); // the other postings still matched
    expect(summary.reported).toBeGreaterThanOrEqual(1);
    db.close();
  });

  it('ranks Egypt-located jobs above equal international matches (geo ladder)', async () => {
    const db = freshDb();
    const flat: JobMatcher = {
      provider: 'stub',
      model: 'stub',
      matchJob: ({ job }) =>
        Promise.resolve({ ...strongMatch(), geo_tier: 3, apply_url: job.sourceUrl }),
    };
    await runDailyPipeline(baseDeps(db, { matcher: flat }));

    const rows = db
      .prepare(
        `SELECT s.location, m.geo_tier, m.final_score
         FROM job_matches m JOIN source_items s ON s.id = m.source_item_id
         ORDER BY m.final_score DESC`,
      )
      .all() as Array<{ location: string | null; geo_tier: number; final_score: number }>;
    const egypt = rows.filter((r) => (r.location ?? '').includes('Egypt'));
    const intl = rows.filter((r) => (r.location ?? '').toLowerCase().includes('worldwide'));
    expect(egypt.length).toBeGreaterThan(0);
    expect(intl.length).toBeGreaterThan(0);
    expect(egypt.every((r) => r.geo_tier === 1)).toBe(true);
    expect(Math.min(...egypt.map((r) => r.final_score))).toBeGreaterThan(
      Math.max(...intl.map((r) => r.final_score)),
    );
    db.close();
  });
});
