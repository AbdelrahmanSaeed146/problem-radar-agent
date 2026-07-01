/**
 * Builds the live-or-mock service clients (AI / Reddit / Telegram) from an Env.
 *
 * Shared by the CLI (`run:daily`) and the dashboard run controls so both resolve
 * services the same way:
 *   - mock  : always the offline mock.
 *   - real  : always the live service (requires credentials).
 *   - auto  : live where credentials exist, otherwise mock (so the pipeline
 *             always runs end-to-end locally with zero credentials).
 */
import { requireEnv, type Env } from '../config/validateEnv.js';
import { logger } from '../util/logger.js';
import { MockClassifier } from '../ai/MockClassifier.js';
import { NaraRouterClassifier } from '../ai/NaraRouterClassifier.js';
import type { AiClassifier } from '../ai/AiClassifier.js';
import {
  MockRedditClient,
  RedditHttpClient,
  type RedditClient,
} from '../sources/reddit/redditClient.js';
import {
  MockTelegramClient,
  TelegramHttpClient,
  type TelegramClient,
} from '../reports/telegramClient.js';

export type ClientMode = { mock?: boolean; real?: boolean };

export function buildClassifier(env: Env, mode: ClientMode = {}): AiClassifier {
  if (mode.mock) return new MockClassifier();
  if (mode.real || env.AI_API_KEY.trim() !== '') {
    requireEnv(env, ['AI_API_KEY']);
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
  logger.warn('No AI_API_KEY — using MockClassifier.');
  return new MockClassifier();
}

export function buildRedditClient(env: Env, mode: ClientMode = {}): RedditClient {
  if (mode.mock) return new MockRedditClient();
  const hasCreds = env.REDDIT_CLIENT_ID.trim() !== '' && env.REDDIT_CLIENT_SECRET.trim() !== '';
  if (mode.real || hasCreds) {
    requireEnv(env, ['REDDIT_CLIENT_ID', 'REDDIT_CLIENT_SECRET']);
    return new RedditHttpClient({
      clientId: env.REDDIT_CLIENT_ID,
      clientSecret: env.REDDIT_CLIENT_SECRET,
      userAgent: env.REDDIT_USER_AGENT,
    });
  }
  logger.warn('No Reddit credentials — using offline fixtures.');
  return new MockRedditClient();
}

export function buildTelegram(env: Env, mode: ClientMode = {}): TelegramClient {
  if (mode.mock) return new MockTelegramClient(true);
  const hasCreds = env.TELEGRAM_BOT_TOKEN.trim() !== '' && env.TELEGRAM_CHAT_ID.trim() !== '';
  // Telegram is optional: only go live when enabled AND credentials exist.
  if ((mode.real || env.ENABLE_TELEGRAM) && hasCreds) {
    requireEnv(env, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);
    return new TelegramHttpClient({
      botToken: env.TELEGRAM_BOT_TOKEN,
      chatId: env.TELEGRAM_CHAT_ID,
    });
  }
  logger.warn('Telegram disabled or missing credentials — using mock (no message sent).');
  return new MockTelegramClient(true);
}
