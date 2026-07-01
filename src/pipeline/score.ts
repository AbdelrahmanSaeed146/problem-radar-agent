/**
 * Final scoring + report gating — done in CODE, not by the AI (per the plan).
 */
import type { Scoring } from '../config/loadConfig.js';
import type { ProblemClassification } from '../types.js';

/** Weighted final score from the AI sub-scores. */
export function computeFinalScore(c: ProblemClassification, weights: Scoring['weights']): number {
  const raw =
    c.pain_score * weights.pain_score +
    c.money_signal_score * weights.money_signal_score +
    c.urgency_score * weights.urgency_score +
    c.frequency_signal_score * weights.frequency_signal_score +
    c.solo_feasibility_score * weights.solo_feasibility_score +
    c.egypt_fit_score * weights.egypt_fit_score;
  // Round to 2 decimals to avoid float noise in storage/sorting.
  return Math.round(raw * 100) / 100;
}

/** Whether a classification qualifies for the Telegram report. */
export function passesReportThreshold(
  c: ProblemClassification,
  finalScore: number,
  scoring: Scoring,
): boolean {
  return (
    c.is_problem &&
    finalScore >= scoring.minFinalScoreForReport &&
    c.pain_score >= scoring.minPainScore &&
    c.money_signal_score >= scoring.minMoneySignalScore
  );
}
