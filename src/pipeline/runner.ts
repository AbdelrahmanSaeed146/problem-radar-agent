/**
 * Unified pipeline runner used by the dashboard.
 *
 * Handles both a full daily scan and single-source runs, records per-source
 * results in `source_runs` (for the Sources page), then matches + scores the
 * newly collected postings and — for a daily run — builds/sends the report.
 *
 * Safety:
 *   - Only runs collectors that are `enabled` (a disabled/mis-configured source
 *     is reported with a clear reason and is never collected — so a paid Apify
 *     actor cannot run by accident).
 *   - Daily "run all" excludes PAID collectors (Apify) unless includePaid is set;
 *     Apify runs only via an explicit single-source run.
 *   - One failing source never aborts the run; Telegram failure is non-fatal.
 */
import type { AppConfig } from '../config/loadConfig.js';
import type { Env } from '../config/validateEnv.js';
import type { JobMatcher } from '../ai/JobMatcher.js';
import { logger } from '../util/logger.js';
import type { Repository, RunStatus } from '../storage/repository.js';
import type { SourceCollector } from '../sources/SourceCollector.js';
import type { ProfilePreferences } from '../profile/profileService.js';
import { matchJobs } from './match.js';
import {
  dailyTitle,
  formatDailyReport,
  type DailyFinding,
} from '../reports/formatTelegramMessage.js';
import { sendReport, type TelegramClient } from '../reports/telegramClient.js';
import type { JobPosting, RunType } from '../types.js';

export type RunnerDeps = {
  env: Env;
  config: AppConfig;
  repo: Repository;
  /** ALL known collectors (enabled or not). */
  collectors: SourceCollector[];
  matcher: JobMatcher;
  telegram: TelegramClient;
  cvText: string;
  preferences: ProfilePreferences;
  since: Date;
  mode: 'mock' | 'auto';
};

export type RunnerOptions = {
  /** Run exactly these collector names; omit for a full (all enabled) run. */
  sourceNames?: string[];
  runType?: RunType;
  withReport?: boolean;
  /** Allow PAID collectors (Apify) in a broad run. Default false. */
  includePaid?: boolean;
};

export type PerSourceResult = {
  source: string;
  status: RunStatus;
  collected: number;
  kept: number;
  classified: number;
  error: string | null;
  metadata: Record<string, unknown> | null;
};

export type RunnerSummary = {
  runId: string;
  perSource: PerSourceResult[];
  collected: number;
  kept: number;
  inserted: number;
  skippedDuplicates: number;
  matched: number;
  matchErrors: number;
  reported: number;
  telegramSent: boolean;
  reportId: string | null;
};

function msg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runPipeline(
  deps: RunnerDeps,
  opts: RunnerOptions = {},
): Promise<RunnerSummary> {
  const { env, config, repo, collectors, matcher, telegram, cvText, preferences, since, mode } =
    deps;
  const runType: RunType = opts.runType ?? (opts.sourceNames ? 'manual' : 'daily');
  const withReport = opts.withReport ?? runType === 'daily';
  const runId = repo.createRun(runType);

  const perSource: PerSourceResult[] = [];
  const allFindings: DailyFinding[] = [];
  let totalCollected = 0;
  let totalKept = 0;
  let totalInserted = 0;
  let totalSkipped = 0;
  let totalMatched = 0;
  let totalMatchErrors = 0;
  let budget = env.AI_MAX_CANDIDATES_PER_RUN;

  try {
    // Decide which collectors run. Mock runs are offline/safe, so they bypass the
    // enabled gate (a mock run is always available for any source).
    const targets = selectTargets(collectors, opts, mode === 'mock');

    for (const item of targets) {
      const startedAt = new Date().toISOString();
      if (!item.run) {
        // Requested but not enabled → clear, non-running result.
        perSource.push({
          source: item.collector.name,
          status: 'error',
          collected: 0,
          kept: 0,
          classified: 0,
          error: item.reason ?? 'Source is not enabled or is missing credentials.',
          metadata: null,
        });
        repo.recordSourceRun({
          source: item.collector.name,
          runId,
          mode,
          status: 'error',
          startedAt,
          finishedAt: new Date().toISOString(),
          error: item.reason ?? 'Source not enabled.',
        });
        continue;
      }

      let collected = 0;
      let kept = 0;
      let matched = 0;
      let status: RunStatus = 'success';
      let error: string | null = null;
      let metadata: Record<string, unknown> | null = null;

      try {
        const result = await item.collector.collect({ since, config, dryRun: false });
        collected = result.collected;
        kept = result.kept;
        metadata = result.metadata ?? null;
        totalCollected += collected;
        totalKept += kept;
        if (result.errors.length > 0) {
          error = result.errors.slice(0, 5).join(' | ');
          for (const e of result.errors.slice(0, 10))
            logger.warn(`collect[${item.collector.name}]: ${e}`);
        }

        const { inserted, skipped } = repo.insertJobs(result.candidates);
        totalInserted += inserted;
        totalSkipped += skipped;

        // Match this source's newly-inserted postings, within the shared AI budget.
        if (budget > 0 && result.candidates.length > 0) {
          const newIds = new Set(result.candidates.map((j: JobPosting) => j.id));
          const pending = repo
            .getUnmatchedJobs()
            .filter((j) => newIds.has(j.id))
            .slice(0, budget);
          const outcome = await matchJobs(pending, { repo, matcher, config, cvText, preferences });
          matched = outcome.matched;
          totalMatched += outcome.matched;
          totalMatchErrors += outcome.matchErrors;
          allFindings.push(...outcome.findings);
          budget -= pending.length;
        }
        if (error && collected === 0 && kept === 0) status = 'error';
      } catch (err) {
        status = 'error';
        error = msg(err);
        logger.error(`Collector ${item.collector.name} failed`, { error });
      }

      perSource.push({
        source: item.collector.name,
        status,
        collected,
        kept,
        classified: matched,
        error,
        metadata,
      });
      repo.recordSourceRun({
        source: item.collector.name,
        runId,
        mode,
        status,
        startedAt,
        finishedAt: new Date().toISOString(),
        collected,
        kept,
        classified: matched,
        error,
        metadata,
      });
    }

    // Build + save + send the report (daily run only).
    let reportId: string | null = null;
    let telegramSent = false;
    let reported = 0;
    if (withReport) {
      allFindings.sort((a, b) => b.finalScore - a.finalScore);
      const top = allFindings.slice(0, config.scoring.maxDailyFindings);
      reported = top.length;
      const title = dailyTitle(env.TZ);
      const body = formatDailyReport(title, top);
      reportId = repo.createReport({ reportType: 'daily', runId, title, body });
      try {
        await sendReport(telegram, body);
        repo.markReportSent(reportId);
        telegramSent = true;
      } catch (err) {
        logger.error('Telegram send failed — report kept unsent', { error: msg(err) });
      }
    }

    repo.finishRun(runId, {
      status: 'success',
      collected: totalCollected,
      filtered: totalKept,
      classified: totalMatched,
      reported,
    });

    return {
      runId,
      perSource,
      collected: totalCollected,
      kept: totalKept,
      inserted: totalInserted,
      skippedDuplicates: totalSkipped,
      matched: totalMatched,
      matchErrors: totalMatchErrors,
      reported,
      telegramSent,
      reportId,
    };
  } catch (err) {
    repo.finishRun(runId, { status: 'error', error: msg(err) });
    throw err;
  }
}

type Target = { collector: SourceCollector; run: boolean; reason?: string };

function selectTargets(
  collectors: SourceCollector[],
  opts: RunnerOptions,
  force: boolean,
): Target[] {
  if (opts.sourceNames && opts.sourceNames.length > 0) {
    const wanted = new Set(opts.sourceNames);
    return collectors
      .filter((c) => wanted.has(c.name))
      .map((c) => ({
        collector: c,
        run: force || c.enabled,
        reason: force || c.enabled ? undefined : reasonFor(c),
      }));
  }
  // Broad run: enabled collectors, excluding PAID unless explicitly included.
  return collectors
    .filter((c) => (force || c.enabled) && (opts.includePaid || c.costClass !== 'paid'))
    .map((c) => ({ collector: c, run: true }));
}

function reasonFor(c: SourceCollector): string {
  if (c.costClass === 'paid') {
    return 'Apify source is off or missing token/actor flag. Enable it in Settings and configure the actor.';
  }
  return 'Source is disabled or missing credentials. Check Settings.';
}
