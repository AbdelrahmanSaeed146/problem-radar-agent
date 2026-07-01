import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/storage/migrations.js';
import { Repository } from '../src/storage/repository.js';
import { parseEnv, type Env } from '../src/config/validateEnv.js';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';
import { getAllCollectors } from '../src/sources/registry.js';
import { MockRedditClient } from '../src/sources/reddit/redditClient.js';
import { MockHnClient } from '../src/sources/hn/hnClient.js';
import { MockApifyClient } from '../src/sources/apify/apifyClient.js';
import { HnCollector } from '../src/sources/hn/hnCollector.js';
import { MockClassifier } from '../src/ai/MockClassifier.js';
import { MockTelegramClient } from '../src/reports/telegramClient.js';
import { runPipeline, type RunnerDeps } from '../src/pipeline/runner.js';
import { DashboardRepo } from '../src/storage/dashboardRepo.js';

function freshDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

function mockClients() {
  return {
    redditClient: new MockRedditClient(),
    hnClient: new MockHnClient(),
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
    classifier: new MockClassifier(),
    telegram: new MockTelegramClient(),
    since: new Date(Date.now() - 48 * 3600 * 1000),
    mode,
  };
}

describe('HnCollector (mock)', () => {
  it('collects and normalizes HN hits within the date window', async () => {
    resetConfigCache();
    const config = loadConfig();
    const collector = new HnCollector({ client: new MockHnClient(), enabled: true, perQuery: 20 });
    const result = await collector.collect({
      since: new Date(Date.now() - 48 * 3600 * 1000),
      config,
      dryRun: false,
    });
    expect(result.candidates.length).toBe(3); // deduped across queries
    expect(result.candidates.every((c) => c.source === 'hackernews')).toBe(true);
    // A comment-only hit still gets a title.
    expect(result.candidates.every((c) => c.title.trim() !== '')).toBe(true);
  });
});

describe('runPipeline safety + source filtering', () => {
  it('daily run NEVER includes paid Apify sources, even when fully enabled', async () => {
    const db = freshDb();
    const env = parseEnv({
      ENABLE_APIFY: 'true',
      ENABLE_APIFY_GOOGLE_MAPS: 'true',
      APIFY_TOKEN: 'x',
    });
    const summary = await runPipeline(deps(db, env, 'mock', true), {});
    const names = summary.perSource.map((p) => p.source);
    expect(names).toContain('reddit');
    expect(names.some((n) => n.startsWith('apify_'))).toBe(false);
    expect(summary.classified).toBeGreaterThan(0);
    db.close();
  });

  it('a single-source mock run of an Apify actor uses the mock client (no real call)', async () => {
    const db = freshDb();
    const env = parseEnv({
      ENABLE_APIFY: 'true',
      ENABLE_APIFY_GOOGLE_MAPS: 'true',
      APIFY_TOKEN: 'x',
    });
    const summary = await runPipeline(deps(db, env, 'mock', true), {
      sourceNames: ['apify_google_maps'],
    });
    expect(summary.perSource).toHaveLength(1);
    expect(summary.perSource[0]?.source).toBe('apify_google_maps');
    expect(summary.perSource[0]?.collected).toBe(2);
    expect(summary.perSource[0]?.metadata?.runId).toBe('mock-run');
    db.close();
  });

  it('a real run of an unconfigured Apify source is refused (never runs the actor)', async () => {
    const db = freshDb();
    // Master + flag on but NO token → collector disabled; no mock client injected.
    const env = parseEnv({ ENABLE_APIFY: 'true', ENABLE_APIFY_GOOGLE_MAPS: 'true' });
    const summary = await runPipeline(deps(db, env, 'auto', false), {
      sourceNames: ['apify_google_maps'],
    });
    expect(summary.perSource).toHaveLength(1);
    expect(summary.perSource[0]?.status).toBe('error');
    expect(summary.perSource[0]?.collected).toBe(0);
    expect(summary.perSource[0]?.error).toBeTruthy();
    db.close();
  });

  it('deletes problems (source item + classification + finding)', async () => {
    const db = freshDb();
    const env = parseEnv({});
    await runPipeline(deps(db, env, 'mock', true), { sourceNames: ['reddit'] });
    const dash = new DashboardRepo(db);
    const before = dash.listProblems({});
    expect(before.total).toBeGreaterThan(0);
    const id = before.items[0]?.sourceItemId as string;
    // give it a finding first (status), then delete
    dash.setFindingStatus(id, { status: 'saved' });
    const deleted = dash.deleteProblems([id]);
    expect(deleted).toBe(1);
    const after = dash.listProblems({});
    expect(after.total).toBe(before.total - 1);
    const orphanClass = db
      .prepare('SELECT COUNT(*) AS n FROM classifications WHERE source_item_id = ?')
      .get(id) as { n: number };
    const orphanFinding = db
      .prepare('SELECT COUNT(*) AS n FROM findings WHERE source_item_id = ?')
      .get(id) as { n: number };
    expect(orphanClass.n).toBe(0);
    expect(orphanFinding.n).toBe(0);
    db.close();
  });

  it('records a per-source run row for the Sources page', async () => {
    const db = freshDb();
    const env = parseEnv({});
    await runPipeline(deps(db, env, 'mock', true), { sourceNames: ['reddit'] });
    const row = db
      .prepare('SELECT source, status, collected_count FROM source_runs WHERE source = ?')
      .get('reddit') as { source: string; status: string; collected_count: number } | undefined;
    expect(row?.source).toBe('reddit');
    expect(row?.status).toBe('success');
    expect(row?.collected_count).toBeGreaterThan(0);
    db.close();
  });
});
