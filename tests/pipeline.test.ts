import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/storage/migrations.js';
import { Repository } from '../src/storage/repository.js';
import { parseEnv } from '../src/config/validateEnv.js';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';
import { getEnabledCollectors } from '../src/sources/registry.js';
import { MockRedditClient } from '../src/sources/reddit/redditClient.js';
import { MockClassifier } from '../src/ai/MockClassifier.js';
import { MockTelegramClient, type TelegramClient } from '../src/reports/telegramClient.js';
import { runDailyPipeline, type DailyPipelineDeps } from '../src/pipeline/dailyPipeline.js';
import type { AiClassifier } from '../src/ai/AiClassifier.js';
import type { ProblemCandidate, ProblemClassification } from '../src/types.js';

function freshDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

function strong(quote: string): ProblemClassification {
  return {
    is_problem: true,
    pain_score: 9,
    money_signal_score: 9,
    urgency_score: 8,
    frequency_signal_score: 7,
    solo_feasibility_score: 9,
    egypt_fit_score: 6,
    target_user: 'small businesses',
    problem_summary: 'A real, monetizable problem.',
    current_bad_solution: 'spreadsheet',
    possible_offer: 'a simple tool',
    product_type: ['service'],
    manual_mvp: 'Sheet + WhatsApp',
    next_action: 'Interview 5',
    reject_reason: null,
    evidence_quote: quote,
  };
}

function baseDeps(db: Database.Database, over: Partial<DailyPipelineDeps> = {}): DailyPipelineDeps {
  const env = parseEnv({});
  resetConfigCache();
  const config = loadConfig();
  return {
    env,
    config,
    repo: new Repository(db),
    collectors: getEnabledCollectors(env, { redditClient: new MockRedditClient() }),
    classifier: new MockClassifier(),
    telegram: new MockTelegramClient(),
    since: new Date(Date.now() - 48 * 3600 * 1000),
    ...over,
  };
}

describe('runDailyPipeline (end-to-end, mocks)', () => {
  it('collects, persists, classifies, reports Top N and sends Telegram', async () => {
    const db = freshDb();
    const telegram = new MockTelegramClient();
    const deps = baseDeps(db, { telegram });

    const summary = await runDailyPipeline(deps);

    expect(summary.collected).toBe(7);
    expect(summary.kept).toBe(2);
    expect(summary.inserted).toBe(2);
    expect(summary.classified).toBe(2);
    expect(summary.reported).toBeGreaterThanOrEqual(1);
    expect(summary.telegramSent).toBe(true);

    // classifications persisted with evidence_quote
    const rows = db
      .prepare('SELECT is_problem, evidence_quote FROM classifications')
      .all() as Array<{ is_problem: number; evidence_quote: string | null }>;
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.is_problem === 1 && r.evidence_quote)).toBe(true);

    // report saved and marked sent
    const report = db
      .prepare('SELECT body, sent_to_telegram FROM reports WHERE id = ?')
      .get(summary.reportId) as { body: string; sent_to_telegram: number };
    expect(report.sent_to_telegram).toBe(1);
    expect(report.body).toContain('Problem Radar');
    expect(report.body).toContain('Score:');
    expect(report.body).toContain('Evidence:');
    expect(report.body).toContain('Source:');
    expect(telegram.sent.length).toBeGreaterThanOrEqual(1);

    // run marked success
    const run = db.prepare('SELECT status FROM runs WHERE id = ?').get(summary.runId) as {
      status: string;
    };
    expect(run.status).toBe('success');
    db.close();
  });

  it('does not reprocess on a second run and sends "No strong findings" message', async () => {
    const db = freshDb();
    await runDailyPipeline(baseDeps(db));

    const telegram = new MockTelegramClient();
    const second = await runDailyPipeline(baseDeps(db, { telegram }));

    expect(second.inserted).toBe(0); // dedup at storage
    expect(second.classified).toBe(0); // nothing left unclassified
    expect(second.reported).toBe(0);
    expect(second.telegramSent).toBe(true);
    expect(telegram.sent[0]).toContain('No strong findings today');

    const count = db.prepare('SELECT COUNT(*) AS n FROM source_items').get() as { n: number };
    expect(count.n).toBe(2);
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

  it('downgrades accepted problems whose evidence_quote is not grounded', async () => {
    const db = freshDb();
    const ungrounded: AiClassifier = {
      provider: 'stub',
      model: 'stub',
      classifyProblem: () =>
        Promise.resolve(strong('A QUOTE THAT APPEARS IN NO POST WHATSOEVER 0xZZ')),
    };
    const summary = await runDailyPipeline(baseDeps(db, { classifier: ungrounded }));

    expect(summary.classified).toBe(2);
    expect(summary.reported).toBe(0); // all downgraded -> none qualify
    const rows = db
      .prepare('SELECT is_problem FROM classifications')
      .all() as Array<{ is_problem: number }>;
    expect(rows.every((r) => r.is_problem === 0)).toBe(true);
    db.close();
  });

  it('one failing candidate does not crash the run', async () => {
    const db = freshDb();
    const flaky: AiClassifier = {
      provider: 'stub',
      model: 'stub',
      classifyProblem: (input: ProblemCandidate) =>
        input.id.includes('eee555')
          ? Promise.reject(new Error('boom'))
          : Promise.resolve(strong('manual process in a spreadsheet')),
    };
    const summary = await runDailyPipeline(baseDeps(db, { classifier: flaky }));

    expect(summary.classifyErrors).toBe(1);
    expect(summary.classified).toBe(1); // the other candidate still classified
    expect(summary.reported).toBeGreaterThanOrEqual(1);
    db.close();
  });
});
