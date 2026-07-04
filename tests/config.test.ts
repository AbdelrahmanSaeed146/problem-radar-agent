import { describe, it, expect } from 'vitest';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';

describe('loadConfig', () => {
  it('loads and validates all config files', () => {
    resetConfigCache();
    const cfg = loadConfig();

    expect(cfg.keywords.include.en).toContain('angular');
    expect(cfg.keywords.include.ar.length).toBeGreaterThan(0);

    expect(cfg.exclude.exclude).toContain('commission only');

    // Config-driven sources: seeded feeds + boards exist without code changes.
    expect(cfg.sources.rss?.enabled).toBe(true);
    expect(cfg.sources.rss?.feeds.map((f) => f.name)).toContain('remoteok');
    expect(cfg.sources.rss?.feeds.map((f) => f.name)).toContain('weworkremotely');
    expect(cfg.sources.greenhouse?.boards).toContain('careem');
    expect(cfg.sources.lever?.boards).toContain('toptal');

    expect(cfg.scoring.maxDailyFindings).toBeGreaterThan(0);
  });

  it('defines the three-tier geo ladder with descending weights', () => {
    resetConfigCache();
    const s = loadConfig().scoring;
    expect(s.tiers.tier1.countries).toContain('egypt');
    expect(s.tiers.tier2.countries).toContain('saudi');
    expect(s.tiers.tier1.weight).toBeGreaterThan(s.tiers.tier2.weight);
    expect(s.tiers.tier2.weight).toBeGreaterThan(s.tiers.tier3.weight);
    expect(s.boostKeywords).toContain('angular');
    expect(s.minMatchScoreForReport).toBeGreaterThan(0);
  });
});
