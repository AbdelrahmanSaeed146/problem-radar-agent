/**
 * The daily pipeline (CLI entry).
 *
 * Flow:
 *   start run → collect (per enabled collector) → persist (dedup) →
 *   match unmatched against CV + preferences → geo-tier score →
 *   persist matches → select Top N above threshold → save report →
 *   send Telegram → mark report sent → finish run.
 *
 * Safety:
 *   - One bad posting never crashes the run (safeMatch + per-item try).
 *   - Telegram failure never crashes the run; the report is kept unsent.
 */
import type { AppConfig } from '../config/loadConfig.js';
import type { Env } from '../config/validateEnv.js';
import type { JobMatcher } from '../ai/JobMatcher.js';
import { logger } from '../util/logger.js';
import type { Repository } from '../storage/repository.js';
import type { SourceCollector } from '../sources/SourceCollector.js';
import type { ProfilePreferences } from '../profile/profileService.js';
import { matchJobs } from './match.js';
import { dailyTitle, formatDailyReport } from '../reports/formatTelegramMessage.js';
import { sendReport, type TelegramClient } from '../reports/telegramClient.js';
import type { JobPosting } from '../types.js';

export type DailyPipelineDeps = {
  env: Env;
  config: AppConfig;
  repo: Repository;
  collectors: SourceCollector[];
  matcher: JobMatcher;
  telegram: TelegramClient;
  cvText: string;
  preferences: ProfilePreferences;
  /** Look-back window start for collection. */
  since: Date;
};

export type DailySummary = {
  runId: string;
  collected: number;
  kept: number;
  inserted: number;
  skippedDuplicates: number;
  matched: number;
  matchErrors: number;
  reported: number;
  telegramSent: boolean;
  reportId: string;
};

export async function runDailyPipeline(deps: DailyPipelineDeps): Promise<DailySummary> {
  const { env, config, repo, collectors, matcher, telegram, cvText, preferences, since } = deps;
  const runId = repo.createRun('daily');

  try {
    // 1) Collect from every enabled source (isolated per collector).
    let collected = 0;
    let kept = 0;
    const jobs: JobPosting[] = [];
    for (const collector of collectors) {
      try {
        const result = await collector.collect({ since, config, dryRun: false });
        collected += result.collected;
        kept += result.kept;
        jobs.push(...result.candidates);
        for (const e of result.errors.slice(0, 10)) logger.warn(`collect[${collector.name}]: ${e}`);
      } catch (err) {
        logger.error(`Collector ${collector.name} failed`, { error: message(err) });
      }
    }
    logger.info('Collection complete', { collectors: collectors.length, collected, kept });

    // 2) Persist (dedup by content_hash = source + title + URL).
    const { inserted, skipped } = repo.insertJobs(jobs);
    logger.info('Persisted job postings', { inserted, skippedDuplicates: skipped });

    // 3) Match unmatched postings (bounded by AI budget).
    const toMatch = repo.getUnmatchedJobs(env.AI_MAX_CANDIDATES_PER_RUN);
    logger.info('Matching postings', { count: toMatch.length });

    const { matched, matchErrors, findings } = await matchJobs(toMatch, {
      repo,
      matcher,
      config,
      cvText,
      preferences,
    });

    // 4) Select Top N.
    findings.sort((a, b) => b.finalScore - a.finalScore);
    const top = findings.slice(0, config.scoring.maxDailyFindings);
    logger.info('Selected findings', { qualifying: findings.length, reporting: top.length });

    // 5) Build + save the report BEFORE sending.
    const title = dailyTitle(env.TZ);
    const body = formatDailyReport(title, top);
    const reportId = repo.createReport({ reportType: 'daily', runId, title, body });

    // 6) Send Telegram; mark sent only on success. Failure is non-fatal.
    let telegramSent = false;
    try {
      await sendReport(telegram, body);
      repo.markReportSent(reportId);
      telegramSent = true;
      logger.info('Telegram report sent', { reportId, findings: top.length });
    } catch (err) {
      logger.error('Telegram send failed — report kept in DB as unsent', {
        reportId,
        error: message(err),
      });
    }

    repo.finishRun(runId, {
      status: 'success',
      collected,
      filtered: kept,
      classified: matched,
      reported: top.length,
    });

    return {
      runId,
      collected,
      kept,
      inserted,
      skippedDuplicates: skipped,
      matched,
      matchErrors,
      reported: top.length,
      telegramSent,
      reportId,
    };
  } catch (err) {
    repo.finishRun(runId, { status: 'error', error: message(err) });
    throw err;
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
