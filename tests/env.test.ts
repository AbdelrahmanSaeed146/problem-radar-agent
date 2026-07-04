import { describe, it, expect } from 'vitest';
import { parseEnv, requireEnv } from '../src/config/validateEnv.js';

describe('parseEnv', () => {
  it('applies defaults when optional vars are absent', () => {
    const env = parseEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.AI_PROVIDER).toBe('nararouter');
    expect(env.AI_BASE_URL).toBe('https://router.bynara.id/v1');
    expect(env.DATABASE_URL).toBe('file:./data/job-hunter.db');
    expect(env.DAILY_TOP_N).toBe(10);
    expect(env.AI_MAX_CANDIDATES_PER_RUN).toBe(80);
    expect(env.ENABLE_RSS).toBe(true);
    expect(env.ENABLE_GREENHOUSE).toBe(true);
    expect(env.ENABLE_LEVER).toBe(true);
    expect(env.ENABLE_APIFY).toBe(false);
    expect(env.AI_API_KEY).toBe('');
  });

  it('coerces numeric strings', () => {
    const env = parseEnv({ AI_MAX_CANDIDATES_PER_RUN: '12', DAILY_TOP_N: '3' });
    expect(env.AI_MAX_CANDIDATES_PER_RUN).toBe(12);
    expect(env.DAILY_TOP_N).toBe(3);
  });

  it('parses loose booleans', () => {
    expect(parseEnv({ ENABLE_LEVER: 'false' }).ENABLE_LEVER).toBe(false);
    expect(parseEnv({ ENABLE_LEVER: '0' }).ENABLE_LEVER).toBe(false);
    expect(parseEnv({ ENABLE_APIFY: 'yes' }).ENABLE_APIFY).toBe(true);
    expect(parseEnv({ ENABLE_RSS: 'false' }).ENABLE_RSS).toBe(false);
    expect(parseEnv({ ENABLE_RSS: 'off' }).ENABLE_RSS).toBe(false);
  });

  it('rejects invalid values', () => {
    expect(() => parseEnv({ DAILY_TOP_N: 'abc' })).toThrow();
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
