/**
 * `npm run test:ai`
 *
 * Sends ONE sample post through the classifier and prints the result.
 *
 * Provider selection:
 *   - `--mock`  : force the offline MockClassifier (no API key needed).
 *   - `--real`  : force NaraRouter (requires AI_API_KEY).
 *   - default   : NaraRouter if AI_API_KEY is set, otherwise Mock.
 *
 * Invalid JSON from the model does NOT crash the process (safeClassify).
 */
import { createHash } from 'node:crypto';
import { getEnv, requireEnv } from '../config/validateEnv.js';
import { logger } from '../util/logger.js';
import { MockClassifier } from '../ai/MockClassifier.js';
import { NaraRouterClassifier } from '../ai/NaraRouterClassifier.js';
import { safeClassify, type AiClassifier } from '../ai/AiClassifier.js';
import type { ProblemCandidate, ProblemClassification } from '../types.js';

const SAMPLE_TITLE = 'How do small clinics reduce no-shows without paying for expensive software?';
const SAMPLE_BODY = `My friend runs a small clinic and most bookings happen on WhatsApp.
Patients forget, cancel late, or simply do not show up.
She uses a notebook and manual calls, but it wastes hours every week.
Is there a simple way to manage this?`;

function buildSampleCandidate(): ProblemCandidate {
  const contentHash = createHash('sha256').update(`reddit|${SAMPLE_TITLE}`).digest('hex');
  return {
    id: 'sample-clinic-no-shows',
    source: 'reddit',
    sourceUrl: 'https://example.com/sample',
    firstSeenAt: '2026-07-01T00:00:00.000Z',
    title: SAMPLE_TITLE,
    body: SAMPLE_BODY,
    subreddit: 'smallbusiness',
    language: 'en',
    contentHash,
  };
}

function pickClassifier(): AiClassifier {
  const args = process.argv.slice(2);
  const env = getEnv();
  const forceMock = args.includes('--mock');
  const forceReal = args.includes('--real');

  if (forceMock) {
    logger.info('Using MockClassifier (--mock).');
    return new MockClassifier();
  }
  if (forceReal || env.AI_API_KEY.trim() !== '') {
    requireEnv(env, ['AI_API_KEY']);
    logger.info('Using NaraRouterClassifier.', { baseURL: env.AI_BASE_URL, model: env.AI_MODEL });
    return new NaraRouterClassifier(
      {
        apiKey: env.AI_API_KEY,
        baseURL: env.AI_BASE_URL,
        model: env.AI_MODEL,
        retryOnBadJson: env.AI_RETRY_ON_BAD_JSON,
      },
      env.AI_PROVIDER,
    );
  }

  logger.warn(
    'No AI_API_KEY set — falling back to MockClassifier. Use --real to force NaraRouter.',
  );
  return new MockClassifier();
}

/** A loose "is this quote grounded in the source text?" check for the demo. */
function isGrounded(quote: string, source: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/…$/, '').trim();
  return norm(source).includes(norm(quote).slice(0, 40));
}

function printChecklist(c: ProblemClassification, sourceText: string): void {
  const checks: Array<[string, boolean]> = [
    ['is_problem === true', c.is_problem === true],
    ['pain_score >= 7', c.pain_score >= 7],
    ['money_signal_score >= 6', c.money_signal_score >= 6],
    ['solo_feasibility_score >= 7', c.solo_feasibility_score >= 7],
    ['possible_offer is not null', c.possible_offer !== null],
    ['manual_mvp is not null', c.manual_mvp !== null],
    ['evidence_quote is not null', c.evidence_quote !== null],
    [
      'evidence_quote is grounded in text',
      c.evidence_quote !== null && isGrounded(c.evidence_quote, sourceText),
    ],
  ];
  logger.info('Sample expectation checklist:');
  for (const [label, pass] of checks) {
    console.log(`  ${pass ? '✅' : '❌'} ${label}`);
  }
}

async function main(): Promise<void> {
  const candidate = buildSampleCandidate();
  const classifier = pickClassifier();
  const sourceText = [candidate.title, candidate.body ?? ''].join('\n');

  const result = await safeClassify(classifier, candidate);

  if (!result.ok) {
    logger.error('Classification failed (handled safely, no crash).', { error: result.error });
    process.exitCode = 1;
    return;
  }

  logger.info(`Classification from provider="${classifier.provider}" model="${classifier.model}":`);
  console.log(JSON.stringify(result.classification, null, 2));
  printChecklist(result.classification, sourceText);
}

main().catch((err) => {
  logger.error('Unexpected error in test:ai', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exitCode = 1;
});
