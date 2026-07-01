/**
 * `npm run run:weekly`
 *
 * Generates the weekly insights memo from data already in the local DB and
 * stores it as a `weekly` report. Needs NO AI key (the memo is built
 * deterministically). Telegram is optional: if enabled + configured (or --real),
 * the memo is also sent; otherwise it's just stored and printed.
 *
 * Flags:
 *   --days=N : only include problems classified in the last N days (default: all).
 *   --mock / --real : force Telegram mock / live.
 */
import { getEnv } from '../config/validateEnv.js';
import { logger } from '../util/logger.js';
import { openDb } from '../storage/db.js';
import { runMigrations } from '../storage/migrations.js';
import { Repository } from '../storage/repository.js';
import { DashboardRepo } from '../storage/dashboardRepo.js';
import { generateWeeklyMemo } from '../reports/weeklyMemo.js';
import { buildTelegram } from '../pipeline/clients.js';
import { sendReport } from '../reports/telegramClient.js';

function parseDays(): number | undefined {
  const arg = process.argv.find((a) => a.startsWith('--days='));
  if (!arg) return undefined;
  const n = Number.parseInt(arg.split('=')[1] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

async function main(): Promise<void> {
  const env = getEnv();
  const args = process.argv.slice(2);
  const mode = { mock: args.includes('--mock'), real: args.includes('--real') };
  const days = parseDays();
  const sinceIso = days ? new Date(Date.now() - days * 86_400_000).toISOString() : undefined;

  const db = openDb(env.DATABASE_URL);
  runMigrations(db);
  try {
    const repo = new Repository(db);
    const dash = new DashboardRepo(db);
    const { reportId, memo } = generateWeeklyMemo({ dash, repo, tz: env.TZ, sinceIso });
    logger.info('Weekly memo generated', {
      reportId,
      themes: memo.themeCount,
      problems: memo.problemCount,
    });
    console.log(`\n${memo.body}\n`);

    const telegram = buildTelegram(env, mode);
    try {
      await sendReport(telegram, memo.body);
      repo.markReportSent(reportId);
      logger.info('Weekly memo sent to Telegram');
    } catch (err) {
      logger.warn('Weekly memo not sent (Telegram optional)', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  logger.error('run:weekly failed', { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
