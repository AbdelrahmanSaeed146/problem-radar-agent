/**
 * Match a batch of already-persisted job postings against the CV + preferences.
 *
 * Extracted from the daily pipeline so the same logic backs both the scheduled
 * run and dashboard-driven flows (manual import, re-runs). For each posting it:
 *   1. matches (one bad posting never crashes the batch — safeMatch),
 *   2. computes the geo-weighted final score,
 *   3. persists the match,
 *   4. collects the ones that pass the report threshold as findings.
 */
import type { AppConfig } from '../config/loadConfig.js';
import { safeMatch, type JobMatcher } from '../ai/JobMatcher.js';
import { logger } from '../util/logger.js';
import type { Repository } from '../storage/repository.js';
import { computeFinalScore, passesReportThreshold } from './score.js';
import type { DailyFinding } from '../reports/formatTelegramMessage.js';
import type { ProfilePreferences } from '../profile/profileService.js';
import type { JobPosting } from '../types.js';

export type MatchDeps = {
  repo: Repository;
  matcher: JobMatcher;
  config: AppConfig;
  cvText: string;
  preferences: ProfilePreferences;
};

export type MatchResult = {
  matched: number;
  matchErrors: number;
  /** Postings that passed the report threshold, unsorted. */
  findings: DailyFinding[];
};

export async function matchJobs(jobs: JobPosting[], deps: MatchDeps): Promise<MatchResult> {
  const { repo, matcher, config, cvText, preferences } = deps;
  const findings: DailyFinding[] = [];
  let matched = 0;
  let matchErrors = 0;

  for (const job of jobs) {
    const result = await safeMatch(matcher, { cvText, preferences, job });
    if (!result.ok) {
      matchErrors += 1;
      logger.warn('Match failed for posting (skipped)', { id: job.id, error: result.error });
      continue;
    }
    const { match } = result;
    const { finalScore, geoTier } = computeFinalScore(job, match, config.scoring);

    try {
      repo.insertMatch({
        sourceItemId: job.id,
        match,
        finalScore,
        geoTier,
        aiProvider: matcher.provider,
        aiModel: matcher.model,
      });
      matched += 1;
    } catch (err) {
      matchErrors += 1;
      logger.warn('Failed to persist match (skipped)', {
        id: job.id,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    if (passesReportThreshold(finalScore, config.scoring)) {
      findings.push({ job, match, finalScore, geoTier });
    }
  }

  return { matched, matchErrors, findings };
}
