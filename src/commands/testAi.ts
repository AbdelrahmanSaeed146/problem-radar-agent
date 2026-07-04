/**
 * `npm run test:ai`
 *
 * Sends ONE sample job posting through the matcher and prints the result.
 *
 * Provider selection:
 *   - `--mock`  : force the offline MockMatcher (no API key needed).
 *   - `--real`  : force NaraRouter (requires AI_API_KEY).
 *   - default   : NaraRouter if AI_API_KEY is set, otherwise Mock.
 *
 * Invalid JSON from the model does NOT crash the process (safeMatch).
 */
import { createHash } from 'node:crypto';
import { getEnv, requireEnv } from '../config/validateEnv.js';
import { logger } from '../util/logger.js';
import { MockMatcher } from '../ai/MockMatcher.js';
import { NaraRouterMatcher } from '../ai/NaraRouterMatcher.js';
import { safeMatch, type JobMatcher } from '../ai/JobMatcher.js';
import { ProfileService } from '../profile/profileService.js';
import type { JobMatch, JobPosting } from '../types.js';

const SAMPLE_TITLE = 'Senior Frontend Engineer (Angular)';
const SAMPLE_DESCRIPTION = `We are a Dubai-based fintech looking for a senior Angular engineer.
Stack: Angular 17, TypeScript, RxJS, NgRx. Hybrid (3 days onsite in Dubai) or fully remote for
exceptional candidates. Visa sponsorship available for MENA candidates.`;

function buildSampleJob(): JobPosting {
  const contentHash = createHash('sha256').update(`manual|${SAMPLE_TITLE}`).digest('hex');
  return {
    id: 'sample-angular-dubai',
    source: 'manual',
    sourceUrl: 'https://example.com/sample-job',
    firstSeenAt: '2026-07-01T00:00:00.000Z',
    title: SAMPLE_TITLE,
    company: 'Gulf Fintech',
    location: 'Dubai, UAE',
    description: SAMPLE_DESCRIPTION,
    language: 'en',
    contentHash,
  };
}

function pickMatcher(): JobMatcher {
  const args = process.argv.slice(2);
  const env = getEnv();
  const forceMock = args.includes('--mock');
  const forceReal = args.includes('--real');

  if (forceMock) {
    logger.info('Using MockMatcher (--mock).');
    return new MockMatcher();
  }
  if (forceReal || env.AI_API_KEY.trim() !== '') {
    requireEnv(env, ['AI_API_KEY']);
    logger.info('Using NaraRouterMatcher.', { baseURL: env.AI_BASE_URL, model: env.AI_MODEL });
    return new NaraRouterMatcher(
      {
        apiKey: env.AI_API_KEY,
        baseURL: env.AI_BASE_URL,
        model: env.AI_MODEL,
        retryOnBadJson: env.AI_RETRY_ON_BAD_JSON,
      },
      env.AI_PROVIDER,
    );
  }

  logger.warn('No AI_API_KEY set — falling back to MockMatcher. Use --real to force NaraRouter.');
  return new MockMatcher();
}

function printChecklist(m: JobMatch): void {
  const checks: Array<[string, boolean]> = [
    ['match_score in 0–100', m.match_score >= 0 && m.match_score <= 100],
    ['geo_tier is 1|2|3', [1, 2, 3].includes(m.geo_tier)],
    ['work_mode is valid', ['remote', 'onsite', 'hybrid', 'unknown'].includes(m.work_mode)],
    ['at least one reason', m.reasons.length > 0],
    ['apply_url present', m.apply_url !== null],
  ];
  logger.info('Sample expectation checklist:');
  for (const [label, pass] of checks) {
    console.log(`  ${pass ? '✅' : '❌'} ${label}`);
  }
}

async function main(): Promise<void> {
  const job = buildSampleJob();
  const matcher = pickMatcher();
  const profile = new ProfileService();

  const result = await safeMatch(matcher, {
    cvText: profile.getCvText() || 'Senior Angular engineer, 5+ years, Cairo, Egypt.',
    preferences: profile.getPreferences(),
    job,
  });

  if (!result.ok) {
    logger.error('Match failed (handled safely, no crash).', { error: result.error });
    process.exitCode = 1;
    return;
  }

  logger.info(`Match from provider="${matcher.provider}" model="${matcher.model}":`);
  console.log(JSON.stringify(result.match, null, 2));
  printChecklist(result.match);
}

main().catch((err) => {
  logger.error('Unexpected error in test:ai', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exitCode = 1;
});
