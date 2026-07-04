import { describe, it, expect } from 'vitest';
import { computeFinalScore, effectiveGeoTier, passesReportThreshold } from '../src/pipeline/score.js';
import { boostFor, resolveGeoTier, tierWeight } from '../src/pipeline/geo.js';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';
import type { JobMatch, JobPosting } from '../src/types.js';

function job(over: Partial<JobPosting> = {}): JobPosting {
  return {
    id: 'j1',
    source: 'rss',
    sourceUrl: 'https://example.com/j1',
    firstSeenAt: '2026-07-01T00:00:00.000Z',
    title: 'Frontend Developer',
    description: 'A plain frontend role.',
    contentHash: 'h1',
    ...over,
  };
}

function match(over: Partial<JobMatch> = {}): JobMatch {
  return {
    match_score: 80,
    geo_tier: 3,
    work_mode: 'remote',
    reasons: ['fits'],
    red_flags: [],
    apply_url: null,
    ...over,
  };
}

function scoring() {
  resetConfigCache();
  return loadConfig().scoring;
}

describe('resolveGeoTier (config ladder)', () => {
  it('maps Egypt locations to tier 1', () => {
    const s = scoring();
    expect(resolveGeoTier('Cairo, Egypt', s)).toBe(1);
    expect(resolveGeoTier('Giza', s)).toBe(1);
    expect(resolveGeoTier('القاهرة', s)).toBe(1);
  });

  it('maps Gulf/MENA locations to tier 2', () => {
    const s = scoring();
    expect(resolveGeoTier('Riyadh, Saudi Arabia', s)).toBe(2);
    expect(resolveGeoTier('Dubai, UAE', s)).toBe(2);
    expect(resolveGeoTier('Doha, Qatar', s)).toBe(2);
    expect(resolveGeoTier('Amman, Jordan', s)).toBe(2);
  });

  it('defaults everything else (and empty) to tier 3', () => {
    const s = scoring();
    expect(resolveGeoTier('Berlin, Germany', s)).toBe(3);
    expect(resolveGeoTier('Worldwide', s)).toBe(3);
    expect(resolveGeoTier(undefined, s)).toBe(3);
  });
});

describe('effectiveGeoTier', () => {
  it('location wins over the AI tier', () => {
    const s = scoring();
    const t = effectiveGeoTier(job({ location: 'Cairo, Egypt' }), match({ geo_tier: 3 }), s);
    expect(t).toBe(1);
  });

  it('falls back to a plausible AI tier when the location does not resolve', () => {
    const s = scoring();
    expect(effectiveGeoTier(job({ location: 'MENA region' }), match({ geo_tier: 2 }), s)).toBe(2);
    expect(effectiveGeoTier(job({ location: 'Anywhere' }), match({ geo_tier: 9 as never }), s)).toBe(3);
  });
});

describe('computeFinalScore (tier-weighted rank)', () => {
  it('weights the same match_score by tier: Egypt > Gulf > international', () => {
    const s = scoring();
    const eg = computeFinalScore(job({ location: 'Cairo, Egypt' }), match(), s);
    const gulf = computeFinalScore(job({ location: 'Dubai, UAE' }), match(), s);
    const intl = computeFinalScore(job({ location: 'Berlin' }), match(), s);
    expect(eg.geoTier).toBe(1);
    expect(gulf.geoTier).toBe(2);
    expect(intl.geoTier).toBe(3);
    expect(eg.finalScore).toBeGreaterThan(gulf.finalScore);
    expect(gulf.finalScore).toBeGreaterThan(intl.finalScore);
  });

  it('applies the tier weights from config exactly (no boost keywords in text)', () => {
    const s = scoring();
    const bare = job({ title: 'Backend Accountant', description: 'ledger work', location: 'Berlin' });
    const { finalScore } = computeFinalScore(bare, match({ match_score: 80 }), s);
    expect(finalScore).toBeCloseTo(80 * tierWeight(3, s), 5);
  });

  it('adds a bounded keyword boost and caps the total at 100', () => {
    const s = scoring();
    const boosted = job({
      location: 'Cairo, Egypt',
      title: 'Senior Angular Frontend Engineer',
      description: 'angular typescript rxjs ngrx remote arabic mena cairo egypt frontend',
    });
    expect(boostFor(boosted, s)).toBe(s.maxBoost);
    const { finalScore } = computeFinalScore(boosted, match({ match_score: 100 }), s);
    expect(finalScore).toBeLessThanOrEqual(100);
    const mid = computeFinalScore(boosted, match({ match_score: 70 }), s);
    expect(mid.finalScore).toBeCloseTo(70 * tierWeight(1, s) + s.maxBoost, 5);
  });
});

describe('passesReportThreshold', () => {
  it('gates on minMatchScoreForReport', () => {
    const s = scoring();
    expect(passesReportThreshold(s.minMatchScoreForReport, s)).toBe(true);
    expect(passesReportThreshold(s.minMatchScoreForReport - 0.5, s)).toBe(false);
  });
});
