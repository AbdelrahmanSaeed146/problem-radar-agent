/**
 * Classify a batch of already-persisted candidates.
 *
 * Extracted from the daily pipeline so the same logic backs both the scheduled
 * run and dashboard-driven flows (manual import, re-runs). For each candidate it:
 *   1. classifies (one bad candidate never crashes the batch — safeClassify),
 *   2. downgrades ungrounded "accepted" problems (never trusts an unfounded quote),
 *   3. computes the weighted final score,
 *   4. persists the classification,
 *   5. collects the ones that pass the report threshold as findings.
 */
import type { AppConfig } from '../config/loadConfig.js';
import { safeClassify, type AiClassifier } from '../ai/AiClassifier.js';
import { logger } from '../util/logger.js';
import { isQuoteGrounded } from '../util/text.js';
import type { Repository } from '../storage/repository.js';
import { computeFinalScore, passesReportThreshold } from './score.js';
import type { DailyFinding } from '../reports/formatTelegramMessage.js';
import type { ProblemCandidate, ProblemClassification } from '../types.js';

export type ClassifyDeps = {
  repo: Repository;
  classifier: AiClassifier;
  config: AppConfig;
};

export type ClassifyResult = {
  classified: number;
  classifyErrors: number;
  /** Candidates that passed the report threshold, unsorted. */
  findings: DailyFinding[];
};

/** Downgrade an accepted problem whose quote is missing or not grounded in text. */
export function groundOrDowngrade(
  candidate: ProblemCandidate,
  c: ProblemClassification,
): ProblemClassification {
  if (!c.is_problem) return c;
  const sourceText = [
    candidate.title,
    candidate.body ?? '',
    ...(candidate.commentsSample ?? []),
  ].join('\n');
  if (c.evidence_quote && isQuoteGrounded(c.evidence_quote, sourceText)) {
    return c;
  }
  return {
    ...c,
    is_problem: false,
    reject_reason:
      c.reject_reason ?? 'Downgraded: evidence_quote missing or not grounded in the source text.',
  };
}

export async function classifyCandidates(
  candidates: ProblemCandidate[],
  deps: ClassifyDeps,
): Promise<ClassifyResult> {
  const { repo, classifier, config } = deps;
  const findings: DailyFinding[] = [];
  let classified = 0;
  let classifyErrors = 0;

  for (const candidate of candidates) {
    const result = await safeClassify(classifier, candidate);
    if (!result.ok) {
      classifyErrors += 1;
      logger.warn('Classification failed for candidate (skipped)', {
        id: candidate.id,
        error: result.error,
      });
      continue;
    }
    const grounded = groundOrDowngrade(candidate, result.classification);
    const finalScore = computeFinalScore(grounded, config.scoring.weights);

    try {
      repo.insertClassification({
        sourceItemId: candidate.id,
        classification: grounded,
        finalScore,
        aiProvider: classifier.provider,
        aiModel: classifier.model,
      });
      classified += 1;
    } catch (err) {
      classifyErrors += 1;
      logger.warn('Failed to persist classification (skipped)', {
        id: candidate.id,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    if (passesReportThreshold(grounded, finalScore, config.scoring)) {
      findings.push({ candidate, classification: grounded, finalScore });
    }
  }

  return { classified, classifyErrors, findings };
}
