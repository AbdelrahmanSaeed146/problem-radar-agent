/**
 * `npm run test:telegram`
 *
 * Sends a single test message.
 *   --mock   : print to console instead of sending (no credentials needed).
 *   --real   : force the live Bot API (requires credentials).
 *   default  : live if credentials exist, otherwise mock with a warning.
 */
import { getEnv, requireEnv } from '../config/validateEnv.js';
import { logger } from '../util/logger.js';
import {
  MockTelegramClient,
  TelegramHttpClient,
  type TelegramClient,
} from '../reports/telegramClient.js';

function pickClient(): { client: TelegramClient; mode: string } {
  const env = getEnv();
  const args = process.argv.slice(2);
  if (args.includes('--mock')) return { client: new MockTelegramClient(true), mode: 'mock' };

  const hasCreds = env.TELEGRAM_BOT_TOKEN.trim() !== '' && env.TELEGRAM_CHAT_ID.trim() !== '';
  if (args.includes('--real') || hasCreds) {
    requireEnv(env, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);
    return {
      client: new TelegramHttpClient({
        botToken: env.TELEGRAM_BOT_TOKEN,
        chatId: env.TELEGRAM_CHAT_ID,
      }),
      mode: 'real',
    };
  }
  logger.warn('No Telegram credentials — printing to console (mock). Use --real to force.');
  return { client: new MockTelegramClient(true), mode: 'mock-fallback' };
}

async function main(): Promise<void> {
  const { client, mode } = pickClient();
  const text = `Problem Radar — test message ✅\nSent at ${new Date().toISOString()}`;
  await client.sendMessage(text);
  logger.info('Telegram test message handled', { mode });
}

main().catch((err) => {
  logger.error('test:telegram failed', { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
