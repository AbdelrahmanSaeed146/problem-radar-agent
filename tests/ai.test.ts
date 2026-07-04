import { describe, it, expect } from 'vitest';
import { MockMatcher } from '../src/ai/MockMatcher.js';
import { extractJsonObject, parseJobMatch, normalize, RawJobMatchSchema } from '../src/ai/schema.js';
import { DEFAULT_PREFERENCES } from '../src/profile/profileService.js';
import type { JobPosting } from '../src/types.js';

const SAMPLE: JobPosting = {
  id: 'j1',
  source: 'rss',
  sourceUrl: 'https://example.com/j1',
  applyUrl: 'https://example.com/j1/apply',
  firstSeenAt: '2026-07-01T00:00:00.000Z',
  title: 'Senior Angular Developer',
  company: 'RemoteCo',
  location: 'Cairo, Egypt',
  description: 'Senior frontend engineer role using Angular, TypeScript and RxJS. Remote friendly.',
  language: 'en',
  contentHash: 'hash1',
};

const CV = 'Senior Angular engineer, 5 years, TypeScript, RxJS, NgRx. Based in Cairo, Egypt.';

describe('MockMatcher', () => {
  it('scores a strong Angular match highly with reasons and an apply url', async () => {
    const m = await new MockMatcher().matchJob({
      cvText: CV,
      preferences: DEFAULT_PREFERENCES,
      job: SAMPLE,
    });
    expect(m.match_score).toBeGreaterThanOrEqual(55);
    expect(m.geo_tier).toBe(1); // Cairo → Egypt
    expect(m.reasons.length).toBeGreaterThan(0);
    expect(m.apply_url).toBe('https://example.com/j1/apply');
  });

  it('flags an off-target posting with a low score and red flags', async () => {
    const m = await new MockMatcher().matchJob({
      cvText: CV,
      preferences: DEFAULT_PREFERENCES,
      job: {
        ...SAMPLE,
        title: 'Chief Accountant',
        description: 'Bookkeeping and payroll in a factory.',
        location: 'Mumbai, India',
      },
    });
    expect(m.match_score).toBeLessThan(55);
    expect(m.geo_tier).toBe(3);
    expect(m.red_flags.length).toBeGreaterThan(0);
  });

  it('detects work mode from the posting text', async () => {
    const m = await new MockMatcher().matchJob({
      cvText: CV,
      preferences: DEFAULT_PREFERENCES,
      job: { ...SAMPLE, workModeRaw: undefined, description: 'Hybrid role, 3 days in office.' },
    });
    expect(m.work_mode).toBe('hybrid');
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

describe('parseJobMatch (schema validation)', () => {
  const validJson = JSON.stringify({
    match_score: '82', // string number — should be coerced
    geo_tier: 2,
    work_mode: 'On-site', // loose casing/hyphen — should normalize
    reasons: ['Angular match', 'Gulf salary band fits'],
    red_flags: 'No visa info', // single string — should become a list
    apply_url: 'https://example.com/apply',
  });

  it('coerces, normalizes and clamps the raw model output', () => {
    const m = parseJobMatch(validJson);
    expect(m.match_score).toBe(82);
    expect(m.geo_tier).toBe(2);
    expect(m.work_mode).toBe('onsite');
    expect(m.reasons).toHaveLength(2);
    expect(m.red_flags).toEqual(['No visa info']);
    expect(m.apply_url).toBe('https://example.com/apply');
  });

  it('clamps out-of-range scores and defaults bad tiers/modes', () => {
    const m = normalize(
      RawJobMatchSchema.parse({
        match_score: 250,
        geo_tier: 9,
        work_mode: 'teleport',
        reasons: null,
        red_flags: null,
        apply_url: '  ',
      }),
    );
    expect(m.match_score).toBe(100);
    expect(m.geo_tier).toBe(3);
    expect(m.work_mode).toBe('unknown');
    expect(m.reasons).toEqual([]);
    expect(m.apply_url).toBeNull();
  });

  it('throws on non-JSON text and on schema mismatch', () => {
    expect(() => parseJobMatch('totally not json')).toThrow();
    expect(() => parseJobMatch('{"geo_tier": 1}')).toThrow(); // match_score missing
  });
});
