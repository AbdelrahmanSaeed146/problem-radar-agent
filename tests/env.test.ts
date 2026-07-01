import { describe, it, expect } from 'vitest';
import { parseEnv, requireEnv } from '../src/config/validateEnv.js';

describe('parseEnv', () => {
  it('applies defaults when optional vars are absent', () => {
    const env = parseEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.AI_PROVIDER).toBe('nararouter');
    expect(env.AI_BASE_URL).toBe('https://router.bynara.id/v1');
    expect(env.DATABASE_URL).toBe('file:./data/problem-radar.db');
    expect(env.DAILY_TOP_N).toBe(5);
    expect(env.AI_MAX_CANDIDATES_PER_RUN).toBe(80);
    expect(env.ENABLE_REDDIT).toBe(true);
    expect(env.ENABLE_HN).toBe(false);
    expect(env.AI_API_KEY).toBe('');
  });

  it('coerces numeric strings', () => {
    const env = parseEnv({ MAX_POSTS_PER_SUBREDDIT: '12', DAILY_TOP_N: '3' });
    expect(env.MAX_POSTS_PER_SUBREDDIT).toBe(12);
    expect(env.DAILY_TOP_N).toBe(3);
  });

  it('parses loose booleans', () => {
    expect(parseEnv({ ENABLE_HN: 'true' }).ENABLE_HN).toBe(true);
    expect(parseEnv({ ENABLE_HN: '1' }).ENABLE_HN).toBe(true);
    expect(parseEnv({ ENABLE_HN: 'yes' }).ENABLE_HN).toBe(true);
    expect(parseEnv({ ENABLE_REDDIT: 'false' }).ENABLE_REDDIT).toBe(false);
    expect(parseEnv({ ENABLE_REDDIT: 'off' }).ENABLE_REDDIT).toBe(false);
  });

  it('rejects invalid values', () => {
    expect(() => parseEnv({ MAX_POSTS_PER_SUBREDDIT: 'abc' })).toThrow();
    expect(() => parseEnv({ AI_BASE_URL: 'not-a-url' })).toThrow();
    expect(() => parseEnv({ NODE_ENV: 'staging' })).toThrow();
  });
});

describe('requireEnv', () => {
  it('throws when a required key is empty', () => {
    const env = parseEnv({});
    expect(() => requireEnv(env, ['AI_API_KEY'])).toThrow(/AI_API_KEY/);
  });

  it('passes when required keys are present', () => {
    const env = parseEnv({ AI_API_KEY: 'sk-test', TELEGRAM_BOT_TOKEN: 'abc' });
    expect(() => requireEnv(env, ['AI_API_KEY', 'TELEGRAM_BOT_TOKEN'])).not.toThrow();
  });
});
