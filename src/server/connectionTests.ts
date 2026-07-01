/**
 * User-triggered connection tests for the Settings page.
 *
 * Rules (per the project constraints):
 *   - NEVER run automatically (only when the user clicks a test button).
 *   - If credentials are missing / a feature is disabled, return a clear
 *     "stubbed" result instead of attempting a network call.
 *   - Keep every check minimal: a token/identity probe or a single tiny request.
 *     Apify validates the TOKEN only (GET /users/me) — it never runs an actor, so
 *     it never spends credits.
 *   - Never log secret values.
 */
import type { Env } from '../config/validateEnv.js';
import { NaraRouterClassifier } from '../ai/NaraRouterClassifier.js';
import { RedditHttpClient } from '../sources/reddit/redditClient.js';
import type { ProblemCandidate } from '../types.js';

export type TestService = 'ai' | 'reddit' | 'telegram' | 'apify';

export type TestResult = {
  service: TestService;
  ok: boolean;
  /** True when skipped because credentials are missing / feature disabled. */
  stub?: boolean;
  reason?: string;
  detail?: string;
};

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function testAi(env: Env): Promise<TestResult> {
  if (env.AI_API_KEY.trim() === '') {
    return { service: 'ai', ok: false, stub: true, reason: 'No AI API key configured.' };
  }
  try {
    const classifier = new NaraRouterClassifier(
      {
        apiKey: env.AI_API_KEY,
        baseURL: env.AI_BASE_URL,
        model: env.AI_MODEL,
        retryOnBadJson: false,
        timeoutMs: 30_000,
      },
      env.AI_PROVIDER,
    );
    const probe: ProblemCandidate = {
      id: 'connection-test',
      source: 'manual',
      sourceUrl: 'manual:test',
      firstSeenAt: '1970-01-01T00:00:00.000Z',
      title: 'Connection test',
      body: 'I waste hours every week doing this manually in a spreadsheet and would pay for a fix.',
      contentHash: 'connection-test',
    };
    await classifier.classifyProblem(probe);
    return { service: 'ai', ok: true, detail: `${env.AI_PROVIDER}:${env.AI_MODEL} responded.` };
  } catch (err) {
    return { service: 'ai', ok: false, reason: errMessage(err) };
  }
}

async function testReddit(env: Env): Promise<TestResult> {
  if (env.REDDIT_CLIENT_ID.trim() === '' || env.REDDIT_CLIENT_SECRET.trim() === '') {
    return {
      service: 'reddit',
      ok: false,
      stub: true,
      reason: 'No Reddit client id/secret configured.',
    };
  }
  try {
    const client = new RedditHttpClient({
      clientId: env.REDDIT_CLIENT_ID,
      clientSecret: env.REDDIT_CLIENT_SECRET,
      userAgent: env.REDDIT_USER_AGENT,
    });
    const { posts } = await client.getNewPosts('test', 1);
    return { service: 'reddit', ok: true, detail: `OAuth ok; fetched ${posts.length} post(s).` };
  } catch (err) {
    return { service: 'reddit', ok: false, reason: errMessage(err) };
  }
}

async function testTelegram(env: Env): Promise<TestResult> {
  if (!env.ENABLE_TELEGRAM) {
    return { service: 'telegram', ok: false, stub: true, reason: 'Telegram is disabled.' };
  }
  if (env.TELEGRAM_BOT_TOKEN.trim() === '') {
    return {
      service: 'telegram',
      ok: false,
      stub: true,
      reason: 'No Telegram bot token configured.',
    };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getMe`);
    if (!res.ok) {
      return { service: 'telegram', ok: false, reason: `Telegram getMe: ${res.status}` };
    }
    const data = (await res.json()) as { result?: { username?: string } };
    const username = data.result?.username ?? 'bot';
    const chat = env.TELEGRAM_CHAT_ID.trim() === '' ? ' (no chat id set)' : '';
    return { service: 'telegram', ok: true, detail: `@${username} reachable.${chat}` };
  } catch (err) {
    return { service: 'telegram', ok: false, reason: errMessage(err) };
  }
}

async function testApify(env: Env): Promise<TestResult> {
  if (!env.ENABLE_APIFY) {
    return {
      service: 'apify',
      ok: false,
      stub: true,
      reason: 'Apify is disabled (master switch off).',
    };
  }
  if (env.APIFY_TOKEN.trim() === '') {
    return { service: 'apify', ok: false, stub: true, reason: 'No Apify token configured.' };
  }
  try {
    // Token-only validation — never starts an actor, so it never spends credits.
    const res = await fetch('https://api.apify.com/v2/users/me', {
      headers: { Authorization: `Bearer ${env.APIFY_TOKEN}` },
    });
    if (!res.ok) {
      return { service: 'apify', ok: false, reason: `Apify users/me: ${res.status}` };
    }
    return { service: 'apify', ok: true, detail: 'Token valid (no actor run performed).' };
  } catch (err) {
    return { service: 'apify', ok: false, reason: errMessage(err) };
  }
}

export function runConnectionTest(service: TestService, env: Env): Promise<TestResult> {
  switch (service) {
    case 'ai':
      return testAi(env);
    case 'reddit':
      return testReddit(env);
    case 'telegram':
      return testTelegram(env);
    case 'apify':
      return testApify(env);
  }
}
