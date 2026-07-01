/**
 * Telegram delivery behind a small interface (real HTTP vs mock).
 *
 * Messages are sent as PLAIN TEXT (no parse_mode) to avoid Markdown/HTML
 * escaping issues with URLs and Arabic. Long reports are split into multiple
 * messages under Telegram's ~4096-char limit.
 */
import { logger } from '../util/logger.js';

export interface TelegramClient {
  sendMessage(text: string): Promise<void>;
}

// Telegram's hard limit is ~4096 chars; keep headroom.
const SAFE_CHUNK = 3500;

export type TelegramHttpOptions = { botToken: string; chatId: string };

export class TelegramHttpClient implements TelegramClient {
  constructor(private readonly opts: TelegramHttpOptions) {
    if (!opts.botToken || !opts.chatId) {
      throw new Error('Telegram requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
    }
  }

  async sendMessage(text: string): Promise<void> {
    const url = `https://api.telegram.org/bot${this.opts.botToken}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: this.opts.chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(
        `Telegram sendMessage failed: ${res.status} ${res.statusText} ${body.slice(0, 200)}`,
      );
    }
  }
}

/** Offline client — records messages instead of sending them. */
export class MockTelegramClient implements TelegramClient {
  readonly sent: string[] = [];
  constructor(private readonly echo = false) {}
  sendMessage(text: string): Promise<void> {
    this.sent.push(text);
    if (this.echo) {
      console.log('\n----- TELEGRAM (mock) -----\n' + text + '\n---------------------------\n');
    }
    return Promise.resolve();
  }
}

/** Split a long body into sendable chunks, preferring to break on blank lines. */
export function splitIntoMessages(body: string, max = SAFE_CHUNK): string[] {
  if (body.length <= max) return [body];
  const blocks = body.split('\n\n');
  const messages: string[] = [];
  let current = '';
  for (const block of blocks) {
    const piece = current === '' ? block : `${current}\n\n${block}`;
    if (piece.length <= max) {
      current = piece;
    } else {
      if (current !== '') messages.push(current);
      if (block.length <= max) {
        current = block;
      } else {
        // Single block too large: hard-split it.
        for (let i = 0; i < block.length; i += max) messages.push(block.slice(i, i + max));
        current = '';
      }
    }
  }
  if (current !== '') messages.push(current);
  return messages;
}

/**
 * Send a (possibly long) report. Sends each chunk in order; if any chunk fails,
 * the error propagates so the caller can leave the report marked unsent.
 */
export async function sendReport(client: TelegramClient, body: string): Promise<void> {
  const messages = splitIntoMessages(body);
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg === undefined) continue;
    await client.sendMessage(msg);
    logger.debug('Sent Telegram chunk', { index: i + 1, of: messages.length });
  }
}
