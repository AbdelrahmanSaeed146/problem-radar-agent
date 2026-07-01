import { describe, it, expect } from 'vitest';
import { MockClassifier } from '../src/ai/MockClassifier.js';
import {
  extractJsonObject,
  parseClassification,
  normalize,
  enforceGrounding,
  RawClassificationSchema,
} from '../src/ai/schema.js';
import type { ProblemCandidate, ProblemClassification } from '../src/types.js';

const SAMPLE: ProblemCandidate = {
  id: 's1',
  source: 'reddit',
  sourceUrl: 'https://example.com/s1',
  firstSeenAt: '2026-07-01T00:00:00.000Z',
  title: 'How do small clinics reduce no-shows without paying for expensive software?',
  body: `My friend runs a small clinic and most bookings happen on WhatsApp.
Patients forget, cancel late, or simply do not show up.
She uses a notebook and manual calls, but it wastes hours every week.
Is there a simple way to manage this?`,
  subreddit: 'smallbusiness',
  language: 'en',
  contentHash: 'hash1',
};

describe('MockClassifier', () => {
  it('classifies the clinic sample as a real problem meeting the expected thresholds', async () => {
    const c = await new MockClassifier().classifyProblem(SAMPLE);
    expect(c.is_problem).toBe(true);
    expect(c.pain_score).toBeGreaterThanOrEqual(7);
    expect(c.money_signal_score).toBeGreaterThanOrEqual(6);
    expect(c.solo_feasibility_score).toBeGreaterThanOrEqual(7);
    expect(c.possible_offer).not.toBeNull();
    expect(c.manual_mvp).not.toBeNull();
    expect(c.evidence_quote).not.toBeNull();
  });

  it('grounds evidence_quote in the actual source text (never fabricated)', async () => {
    const c = await new MockClassifier().classifyProblem(SAMPLE);
    const source = `${SAMPLE.title}\n${SAMPLE.body}`.toLowerCase();
    const quote = (c.evidence_quote ?? '').toLowerCase().replace(/…$/, '');
    expect(quote.length).toBeGreaterThan(0);
    expect(source).toContain(quote);
  });

  it('rejects empty/noise text', async () => {
    const c = await new MockClassifier().classifyProblem({
      ...SAMPLE,
      title: 'check out my cat photo',
      body: '',
    });
    expect(c.is_problem).toBe(false);
    expect(c.evidence_quote).toBeNull();
    expect(c.reject_reason).not.toBeNull();
  });
});

describe('extractJsonObject', () => {
  it('parses a bare JSON object', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
  });

  it('strips markdown code fences', () => {
    expect(extractJsonObject('```json\n{"a":2}\n```')).toEqual({ a: 2 });
  });

  it('ignores surrounding prose', () => {
    expect(extractJsonObject('Here you go:\n{"a":3}\nThanks!')).toEqual({ a: 3 });
  });

  it('throws when there is no JSON object', () => {
    expect(() => extractJsonObject('no json here')).toThrow();
    expect(() => extractJsonObject('')).toThrow();
  });
});

describe('parseClassification', () => {
  const validJson = JSON.stringify({
    is_problem: 'true', // string boolean — should be coerced
    pain_score: '8', // string number — should be coerced
    money_signal_score: 7,
    urgency_score: 6,
    frequency_signal_score: 5,
    solo_feasibility_score: 8,
    egypt_fit_score: 5,
    target_user: 'Small clinics',
    problem_summary: 'No-shows waste time',
    current_bad_solution: 'Notebook + WhatsApp',
    possible_offer: 'Reminder setup',
    product_type: ['service', 'software', 'not_a_real_type'], // unknown filtered out
    manual_mvp: 'Sheet + WhatsApp',
    next_action: 'Interview 5',
    reject_reason: null,
    evidence_quote: 'it wastes hours every week',
  });

  it('coerces, normalizes, and filters product_type', () => {
    const c = parseClassification(validJson);
    expect(c.is_problem).toBe(true);
    expect(c.pain_score).toBe(8);
    expect(c.product_type).toEqual(['service', 'software']);
    expect(c.evidence_quote).toBe('it wastes hours every week');
  });

  it('throws on non-JSON text', () => {
    expect(() => parseClassification('totally not json')).toThrow();
  });
});

describe('enforceGrounding', () => {
  it('downgrades an accepted problem that has no evidence_quote', () => {
    const base = normalize(
      RawClassificationSchema.parse({
        is_problem: true,
        pain_score: 9,
        money_signal_score: 9,
        urgency_score: 9,
        frequency_signal_score: 9,
        solo_feasibility_score: 9,
        egypt_fit_score: 9,
        evidence_quote: null,
      }),
    );
    expect(base.is_problem).toBe(true);
    const grounded: ProblemClassification = enforceGrounding(base);
    expect(grounded.is_problem).toBe(false);
    expect(grounded.reject_reason).not.toBeNull();
  });
});
