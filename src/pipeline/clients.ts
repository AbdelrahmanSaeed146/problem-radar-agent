/**
 * Builds the live-or-mock service clients (AI matcher / Telegram) from an Env.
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
import { MockMatcher } from '../ai/MockMatcher.js';
import { NaraRouterMatcher } from '../ai/NaraRouterMatcher.js';
import type { JobMatcher } from '../ai/JobMatcher.js';
import {
  MockTelegramClient,
  TelegramHttpClient,
  type TelegramClient,
} from '../reports/telegramClient.js';

export type ClientMode = { mock?: boolean; real?: boolean };

export function buildMatcher(env: Env, mode: ClientMode = {}): JobMatcher {
  if (mode.mock) return new MockMatcher();
  if (mode.real || env.AI_API_KEY.trim() !== '') {
    requireEnv(env, ['AI_API_KEY']);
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
  logger.warn('No AI_API_KEY — using MockMatcher.');
  return new MockMatcher();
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
