/**
 * `npm run run:daily`
 *
 * Runs the full daily job-hunt pipeline locally.
 *
 * Modes:
 *   --mock      : force all offline (mock feeds, mock matcher, mock Telegram).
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
import { buildMatcher, buildTelegram } from '../pipeline/clients.js';
import { runDailyPipeline } from '../pipeline/dailyPipeline.js';
import { ProfileService } from '../profile/profileService.js';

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

  const matcher = buildMatcher(env, mode);
  const telegram = buildTelegram(env, mode);
  const profile = new ProfileService();

  const db = openDb(env.DATABASE_URL);
  runMigrations(db);
  const repo = new Repository(db);
  const collectors = getEnabledCollectors(env);
  const since = new Date(Date.now() - hours * 3600 * 1000);

  logger.info('Starting daily run', {
    sinceHours: hours,
    collectors: collectors.map((c) => c.name),
    matcher: `${matcher.provider}:${matcher.model}`,
    cvChars: profile.getCvText().length,
  });

  try {
    const summary = await runDailyPipeline({
      env,
      config,
      repo,
      collectors,
      matcher,
      telegram,
      cvText: profile.getCvText(),
      preferences: profile.getPreferences(),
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
