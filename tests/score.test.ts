import { describe, it, expect } from 'vitest';
import { computeFinalScore, passesReportThreshold } from '../src/pipeline/score.js';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';
import type { ProblemClassification } from '../src/types.js';

function classification(over: Partial<ProblemClassification> = {}): ProblemClassification {
  return {
    is_problem: true,
    pain_score: 8,
    money_signal_score: 7,
    urgency_score: 6,
    frequency_signal_score: 5,
    solo_feasibility_score: 8,
    egypt_fit_score: 5,
    target_user: 'x',
    problem_summary: 'x',
    current_bad_solution: 'x',
    possible_offer: 'x',
    product_type: ['service'],
    manual_mvp: 'x',
    next_action: 'x',
    reject_reason: null,
    evidence_quote: 'x',
    ...over,
  };
}

function scoring() {
  resetConfigCache();
  return loadConfig().scoring;
}

describe('computeFinalScore', () => {
  it('returns 10 when all sub-scores are 10 (weights sum to 1)', () => {
    const s = scoring();
    const all10 = classification({
      pain_score: 10,
      money_signal_score: 10,
      urgency_score: 10,
      frequency_signal_score: 10,
      solo_feasibility_score: 10,
      egypt_fit_score: 10,
    });
    expect(computeFinalScore(all10, s.weights)).toBeCloseTo(10, 5);
  });

  it('weights pain and money most heavily', () => {
    const s = scoring();
    const highPainMoney = computeFinalScore(
      classification({ pain_score: 10, money_signal_score: 10, urgency_score: 0, frequency_signal_score: 0, solo_feasibility_score: 0, egypt_fit_score: 0 }),
      s.weights,
    );
    expect(highPainMoney).toBeCloseTo(5, 5); // 0.25 + 0.25 weighted = 0.5 * 10
  });
});

describe('passesReportThreshold', () => {
  it('passes a strong, grounded problem', () => {
    const s = scoring();
    expect(passesReportThreshold(classification(), 8, s)).toBe(true);
  });

  it('fails when not a problem', () => {
    const s = scoring();
    expect(passesReportThreshold(classification({ is_problem: false }), 9, s)).toBe(false);
  });

  it('fails when below the final-score floor', () => {
    const s = scoring();
    expect(passesReportThreshold(classification(), s.minFinalScoreForReport - 0.5, s)).toBe(false);
  });

  it('fails when pain or money is below the minimum', () => {
    const s = scoring();
    expect(passesReportThreshold(classification({ pain_score: s.minPainScore - 1 }), 9, s)).toBe(false);
    expect(
      passesReportThreshold(classification({ money_signal_score: s.minMoneySignalScore - 1 }), 9, s),
    ).toBe(false);
  });
});
