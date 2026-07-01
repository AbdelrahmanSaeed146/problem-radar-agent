/**
 * `npm run test:reddit`
 *
 * Collects recent Reddit posts and prints normalized candidates. No AI.
 *
 * Modes:
 *   --mock          : force offline fixtures (no credentials needed).
 *   --real          : force the live Reddit API (requires credentials).
 *   --hours=N       : look-back window in hours (default 48).
 *   --save          : persist collected candidates to SQLite (dedup + run tracking).
 *   default         : live API if credentials are set, otherwise mock fallback.
 */
import { getEnv, requireEnv } from '../config/validateEnv.js';
import { loadConfig } from '../config/loadConfig.js';
import { logger } from '../util/logger.js';
import {
  MockRedditClient,
  RedditHttpClient,
  type RedditClient,
} from '../sources/reddit/redditClient.js';
import { makeRedditCollector } from '../sources/reddit/redditCollector.js';
import { openDb } from '../storage/db.js';
import { runMigrations } from '../storage/migrations.js';
import { Repository } from '../storage/repository.js';
import type { Env } from '../config/validateEnv.js';

function parseHours(): number {
  const arg = process.argv.find((a) => a.startsWith('--hours='));
  if (!arg) return 48;
  const raw = arg.split('=')[1] ?? '';
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 48;
}

function pickClient(env: Env): { client: RedditClient; mode: string } {
  const args = process.argv.slice(2);
  if (args.includes('--mock')) {
    return { client: new MockRedditClient(), mode: 'mock' };
  }
  const hasCreds = env.REDDIT_CLIENT_ID.trim() !== '' && env.REDDIT_CLIENT_SECRET.trim() !== '';
  if (args.includes('--real') || hasCreds) {
    requireEnv(env, ['REDDIT_CLIENT_ID', 'REDDIT_CLIENT_SECRET']);
    return {
      client: new RedditHttpClient({
        clientId: env.REDDIT_CLIENT_ID,
        clientSecret: env.REDDIT_CLIENT_SECRET,
        userAgent: env.REDDIT_USER_AGENT,
      }),
      mode: 'real',
    };
  }
  logger.warn('No Reddit credentials set — using offline fixtures. Use --real to force the API.');
  return { client: new MockRedditClient(), mode: 'mock-fallback' };
}

async function main(): Promise<void> {
  const env = getEnv();
  const config = loadConfig();
  const hours = parseHours();
  const save = process.argv.includes('--save');
  const { client, mode } = pickClient(env);

  const collector = makeRedditCollector(env, client);
  const since = new Date(Date.now() - hours * 3600 * 1000);

  logger.info('Collecting Reddit candidates', {
    mode,
    sinceHours: hours,
    save,
    subreddits: config.sources.reddit.subreddits.length,
  });

  // Optional persistence (Phase 3): open DB, ensure migrations, track the run.
  const db = save ? openDb(env.DATABASE_URL) : null;
  const repo = db ? new Repository(db) : null;
  if (db && repo) {
    runMigrations(db);
  }
  const runId = repo ? repo.createRun('manual') : null;

  try {
    const result = await collector.collect({ since, config, dryRun: false });

    logger.info('Collection summary', {
      collected: result.collected,
      kept: result.kept,
      errors: result.errors.length,
      costNote: result.costNote,
    });
    if (result.errors.length > 0) {
      for (const e of result.errors.slice(0, 10)) logger.warn(`  error: ${e}`);
    }

    const preview = result.candidates.slice(0, 10);
    for (const c of preview) {
      console.log('—'.repeat(60));
      console.log(`[${c.language}] ${c.title}`);
      console.log(
        `  score=${c.engagement?.score ?? '?'} comments=${c.engagement?.numComments ?? '?'} ` +
          `r/${c.subreddit ?? '?'} sampled=${c.commentsSample?.length ?? 0}`,
      );
      console.log(`  ${c.sourceUrl}`);
      if (c.snippet) console.log(`  ${c.snippet}`);
    }

    if (repo && runId) {
      const { inserted, skipped } = repo.insertSourceItems(result.candidates);
      repo.finishRun(runId, {
        status: 'success',
        collected: result.collected,
        filtered: result.kept,
      });
      logger.info('Saved to SQLite', {
        inserted,
        skippedDuplicates: skipped,
        totalSourceItems: repo.countSourceItems(),
        unclassified: repo.getUnclassifiedCandidates().length,
      });
    }

    // Clear failure if nothing could be collected AND there were errors (e.g. bad creds).
    if (result.collected === 0 && result.errors.length > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    if (repo && runId) {
      repo.finishRun(runId, {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
    throw err;
  } finally {
    if (db) db.close();
  }
}

main().catch((err) => {
  logger.error('test:reddit failed', { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
