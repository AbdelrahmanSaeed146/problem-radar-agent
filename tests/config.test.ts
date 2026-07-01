import { describe, it, expect } from 'vitest';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';

describe('loadConfig', () => {
  it('loads and validates all config files', () => {
    resetConfigCache();
    const cfg = loadConfig();

    expect(cfg.keywords.include.en.length).toBeGreaterThan(0);
    expect(cfg.keywords.include.ar.length).toBeGreaterThan(0);

    expect(cfg.exclude.exclude).toContain('politics');

    expect(cfg.sources.reddit.enabled).toBe(true);
    expect(cfg.sources.reddit.subreddits).toContain('Egypt');

    expect(cfg.scoring.maxDailyFindings).toBe(5);
  });

  it('has scoring weights that sum to ~1', () => {
    resetConfigCache();
    const w = loadConfig().scoring.weights;
    const sum =
      w.pain_score +
      w.money_signal_score +
      w.urgency_score +
      w.frequency_signal_score +
      w.solo_feasibility_score +
      w.egypt_fit_score;
    expect(sum).toBeCloseTo(1, 5);
  });
});
