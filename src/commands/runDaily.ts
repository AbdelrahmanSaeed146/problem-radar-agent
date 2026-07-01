/**
 * `npm run run:daily`
 *
 * Runs the full daily pipeline locally.
 *
 * Modes:
 *   --mock      : force all offline (mock Reddit, mock classifier, mock Telegram).
 *   --real      : force all live services (requires every credential).
 *   --hours=N   : collection look-back window (default 48).
 *   default     : use a live service where its credentials exist, otherwise mock
 *                 that service (so the pipeline always runs end-to-end locally).
 */
import { getEnv } from '../config/validateEnv.js';
import { loadConfig } from '../config/loadConfig.js';
import { logger } from '../util/logger.js';
import { openDb } from '../storage/db.js';
import { runMigrations } from '../storage/migrations.js';
import { Repository } from '../storage/repository.js';
import { getEnabledCollectors } from '../sources/registry.js';
import { buildClassifier, buildRedditClient, buildTelegram } from '../pipeline/clients.js';
import { runDailyPipeline } from '../pipeline/dailyPipeline.js';

function parseHours(): number {
  const arg = process.argv.find((a) => a.startsWith('--hours='));
  if (!arg) return 48;
  const raw = arg.split('=')[1] ?? '';
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 48;
}

async function main(): Promise<void> {
  const env = getEnv();
  const config = loadConfig();
  const args = process.argv.slice(2);
  const mode = { mock: args.includes('--mock'), real: args.includes('--real') };
  const hours = parseHours();

  const classifier = buildClassifier(env, mode);
  const redditClient = buildRedditClient(env, mode);
  const telegram = buildTelegram(env, mode);

  const db = openDb(env.DATABASE_URL);
  runMigrations(db);
  const repo = new Repository(db);
  const collectors = getEnabledCollectors(env, { redditClient });
  const since = new Date(Date.now() - hours * 3600 * 1000);

  logger.info('Starting daily run', {
    sinceHours: hours,
    collectors: collectors.map((c) => c.name),
    classifier: `${classifier.provider}:${classifier.model}`,
  });

  try {
    const summary = await runDailyPipeline({
      env,
      config,
      repo,
      collectors,
      classifier,
      telegram,
      since,
    });
    logger.info('Daily run complete', summary);
  } finally {
    db.close();
  }
}

main().catch((err) => {
  logger.error('run:daily failed', { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
