/**
 * The daily pipeline.
 *
 * Flow:
 *   start run → collect (per enabled collector) → persist (dedup) →
 *   classify unclassified → ground & score → persist classifications →
 *   select Top N above thresholds → save report → send Telegram →
 *   mark report sent → finish run.
 *
 * Safety:
 *   - One bad candidate never crashes the run (safeClassify + per-item try).
 *   - Telegram failure never crashes the run; the report is kept unsent.
 *   - Ungrounded accepted problems are downgraded before persist/report.
 */
import type { AppConfig } from '../config/loadConfig.js';
import type { Env } from '../config/validateEnv.js';
import type { AiClassifier } from '../ai/AiClassifier.js';
import { logger } from '../util/logger.js';
import type { Repository } from '../storage/repository.js';
import type { SourceCollector } from '../sources/SourceCollector.js';
import { classifyCandidates } from './classify.js';
import { dailyTitle, formatDailyReport } from '../reports/formatTelegramMessage.js';
import { sendReport, type TelegramClient } from '../reports/telegramClient.js';
import type { ProblemCandidate } from '../types.js';

export type DailyPipelineDeps = {
  env: Env;
  config: AppConfig;
  repo: Repository;
  collectors: SourceCollector[];
  classifier: AiClassifier;
  telegram: TelegramClient;
  /** Look-back window start for collection. */
  since: Date;
};

export type DailySummary = {
  runId: string;
  collected: number;
  kept: number;
  inserted: number;
  skippedDuplicates: number;
  classified: number;
  classifyErrors: number;
  reported: number;
  telegramSent: boolean;
  reportId: string;
};

export async function runDailyPipeline(deps: DailyPipelineDeps): Promise<DailySummary> {
  const { env, config, repo, collectors, classifier, telegram, since } = deps;
  const runId = repo.createRun('daily');

  try {
    // 1) Collect from every enabled source (isolated per collector).
    let collected = 0;
    let kept = 0;
    const candidates: ProblemCandidate[] = [];
    for (const collector of collectors) {
      try {
        const result = await collector.collect({ since, config, dryRun: false });
        collected += result.collected;
        kept += result.kept;
        candidates.push(...result.candidates);
        for (const e of result.errors.slice(0, 10)) logger.warn(`collect[${collector.name}]: ${e}`);
      } catch (err) {
        logger.error(`Collector ${collector.name} failed`, { error: message(err) });
      }
    }
    logger.info('Collection complete', { collectors: collectors.length, collected, kept });

    // 2) Persist (dedup by content_hash).
    const { inserted, skipped } = repo.insertSourceItems(candidates);
    logger.info('Persisted source items', { inserted, skippedDuplicates: skipped });

    // 3) Classify unclassified candidates (bounded by AI budget).
    const toClassify = repo.getUnclassifiedCandidates(env.AI_MAX_CANDIDATES_PER_RUN);
    logger.info('Classifying candidates', { count: toClassify.length });

    const { classified, classifyErrors, findings } = await classifyCandidates(toClassify, {
      repo,
      classifier,
      config,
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
      classified,
      reported: top.length,
    });

    return {
      runId,
      collected,
      kept,
      inserted,
      skippedDuplicates: skipped,
      classified,
      classifyErrors,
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
