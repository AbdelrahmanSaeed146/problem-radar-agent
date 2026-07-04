import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/storage/migrations.js';
import { Repository } from '../src/storage/repository.js';
import { parseEnv, type Env } from '../src/config/validateEnv.js';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';
import { getAllCollectors } from '../src/sources/registry.js';
import { MockRssClient } from '../src/sources/rss/rssClient.js';
import { MockGreenhouseClient } from '../src/sources/greenhouse/greenhouseClient.js';
import { MockLeverClient } from '../src/sources/lever/leverClient.js';
import { MockApifyClient } from '../src/sources/apify/apifyClient.js';
import { GreenhouseCollector } from '../src/sources/greenhouse/greenhouseCollector.js';
import { MockMatcher } from '../src/ai/MockMatcher.js';
import { MockTelegramClient } from '../src/reports/telegramClient.js';
import { runPipeline, type RunnerDeps } from '../src/pipeline/runner.js';
import { DashboardRepo } from '../src/storage/dashboardRepo.js';
import { DEFAULT_PREFERENCES } from '../src/profile/profileService.js';

function freshDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

function mockClients() {
  return {
    rssClient: new MockRssClient(),
    greenhouseClient: new MockGreenhouseClient(),
    leverClient: new MockLeverClient(),
    apifyClient: new MockApifyClient(),
  };
}

function deps(
  db: Database.Database,
  env: Env,
  mode: 'mock' | 'auto',
  withMockClients: boolean,
): RunnerDeps {
  resetConfigCache();
  const config = loadConfig();
  return {
    env,
    config,
    repo: new Repository(db),
    collectors: getAllCollectors(env, withMockClients ? mockClients() : {}),
    matcher: new MockMatcher(),
    telegram: new MockTelegramClient(),
    cvText: 'Senior Angular engineer.',
    preferences: DEFAULT_PREFERENCES,
    since: new Date(Date.now() - 48 * 3600 * 1000),
    mode,
  };
}

describe('GreenhouseCollector (mock)', () => {
  it('collects board jobs and keyword-filters the noise', async () => {
    resetConfigCache();
    const config = loadConfig();
    const collector = new GreenhouseCollector({ client: new MockGreenhouseClient(), enabled: true });
    const result = await collector.collect({
      since: new Date(Date.now() - 48 * 3600 * 1000),
      config,
      dryRun: false,
    });
    // 2 boards in config × 2 fixture jobs; only the Angular role per board survives,
    // deduped once more across boards by title+url hash (urls differ per slug).
    expect(result.collected).toBe(4);
    expect(result.candidates.every((c) => c.source === 'greenhouse')).toBe(true);
    expect(result.candidates.every((c) => c.title.includes('Angular'))).toBe(true);
  });
});

describe('runPipeline safety + source filtering', () => {
  it('daily run NEVER includes paid Apify sources, even when fully enabled', async () => {
    const db = freshDb();
    const env = parseEnv({
      ENABLE_APIFY: 'true',
      ENABLE_APIFY_LINKEDIN: 'true',
      APIFY_TOKEN: 'x',
    });
    const summary = await runPipeline(deps(db, env, 'mock', true), {});
    const names = summary.perSource.map((p) => p.source);
    expect(names).toContain('rss');
    expect(names).toContain('greenhouse');
    expect(names.some((n) => n.startsWith('apify_'))).toBe(false);
    expect(summary.matched).toBeGreaterThan(0);
    db.close();
  });

  it('a single-source mock run of an Apify actor uses the mock client (no real call)', async () => {
    const db = freshDb();
    const env = parseEnv({
      ENABLE_APIFY: 'true',
      ENABLE_APIFY_LINKEDIN: 'true',
      APIFY_TOKEN: 'x',
    });
    const summary = await runPipeline(deps(db, env, 'mock', true), {
      sourceNames: ['apify_linkedin'],
    });
    expect(summary.perSource).toHaveLength(1);
    expect(summary.perSource[0]?.source).toBe('apify_linkedin');
    expect(summary.perSource[0]?.collected).toBe(2);
    expect(summary.perSource[0]?.metadata?.runId).toBe('mock-run');
    db.close();
  });

  it('a real run of an unconfigured Apify source is refused (never runs the actor)', async () => {
    const db = freshDb();
    // Master + flag on but NO token → collector disabled; no mock client injected.
    const env = parseEnv({ ENABLE_APIFY: 'true', ENABLE_APIFY_LINKEDIN: 'true' });
    const summary = await runPipeline(deps(db, env, 'auto', false), {
      sourceNames: ['apify_linkedin'],
    });
    expect(summary.perSource).toHaveLength(1);
    expect(summary.perSource[0]?.status).toBe('error');
    expect(summary.perSource[0]?.collected).toBe(0);
    expect(summary.perSource[0]?.error).toBeTruthy();
    db.close();
  });

  it('deletes jobs (source item + match + finding)', async () => {
    const db = freshDb();
    const env = parseEnv({});
    await runPipeline(deps(db, env, 'mock', true), { sourceNames: ['rss'] });
    const dash = new DashboardRepo(db);
    const before = dash.listJobs({});
    expect(before.total).toBeGreaterThan(0);
    const id = before.items[0]?.sourceItemId as string;
    // give it a finding first (status), then delete
    dash.setFindingStatus(id, { status: 'saved' });
    const deleted = dash.deleteJobs([id]);
    expect(deleted).toBe(1);
    const after = dash.listJobs({});
    expect(after.total).toBe(before.total - 1);
    const orphanMatch = db
      .prepare('SELECT COUNT(*) AS n FROM job_matches WHERE source_item_id = ?')
      .get(id) as { n: number };
    const orphanFinding = db
      .prepare('SELECT COUNT(*) AS n FROM findings WHERE source_item_id = ?')
      .get(id) as { n: number };
    expect(orphanMatch.n).toBe(0);
    expect(orphanFinding.n).toBe(0);
    db.close();
  });

  it('records a per-source run row for the Sources page', async () => {
    const db = freshDb();
    const env = parseEnv({});
    await runPipeline(deps(db, env, 'mock', true), { sourceNames: ['rss'] });
    const row = db
      .prepare('SELECT source, status, collected_count FROM source_runs WHERE source = ?')
      .get('rss') as { source: string; status: string; collected_count: number } | undefined;
    expect(row?.source).toBe('rss');
    expect(row?.status).toBe('success');
    expect(row?.collected_count).toBeGreaterThan(0);
    db.close();
  });
});
