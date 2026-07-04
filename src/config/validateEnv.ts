/**
 * Environment loading + validation.
 *
 * - `parseEnv` is a pure function (easy to unit-test).
 * - `getEnv` loads `.env` once (via dotenv), validates, and memoizes the result.
 *
 * Secrets (API keys/tokens) are intentionally OPTIONAL here so that commands
 * which don't need them (e.g. `npm run migrate`) work without a configured .env.
 * Each command that *does* need a secret should assert it via `requireEnv()`.
 */
import dotenv from 'dotenv';
import { z } from 'zod';

/** Parse a loose boolean env var ("true"/"1"/"yes"/"on" => true) with a default. */
const boolish = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v.trim() === '') return def;
      return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
    });

export const EnvSchema = z.object({
  // Runtime
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TZ: z.string().default('Africa/Cairo'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // AI matcher (OpenAI-compatible; NaraRouter by default)
  AI_PROVIDER: z.string().min(1).default('nararouter'),
  AI_BASE_URL: z.string().url().default('https://router.bynara.id/v1'),
  AI_API_KEY: z.string().default(''),
  AI_MODEL: z.string().min(1).default('mimo-v2.5-free'),
  AI_MAX_CANDIDATES_PER_RUN: z.coerce.number().int().positive().default(80),
  AI_RETRY_ON_BAD_JSON: boolish(true),

  // Telegram (optional notification layer)
  TELEGRAM_BOT_TOKEN: z.string().default(''),
  TELEGRAM_CHAT_ID: z.string().default(''),
  ENABLE_TELEGRAM: boolish(false),

  // Apify (optional, OFF by default — never spends credits unless triggered)
  APIFY_TOKEN: z.string().default(''),
  ENABLE_APIFY_LINKEDIN: boolish(false),
  ENABLE_APIFY_WUZZUF: boolish(false),
  ENABLE_APIFY_BAYT: boolish(false),
  ENABLE_APIFY_INDEED: boolish(false),

  // Storage
  DATABASE_URL: z.string().min(1).default('file:./data/job-hunter.db'),

  // Local dashboard
  DASHBOARD_PORT: z.coerce.number().int().positive().default(4317),

  // Run settings
  DAILY_TOP_N: z.coerce.number().int().positive().default(10),
  WEEKLY_TOP_N: z.coerce.number().int().positive().default(15),

  // Feature toggles (free job feeds on by default; paid Apify off)
  ENABLE_RSS: boolish(true),
  ENABLE_GREENHOUSE: boolish(true),
  ENABLE_LEVER: boolish(false),
  ENABLE_APIFY: boolish(false),
  ENABLE_MANUAL_IMPORT: boolish(true),
  ENABLE_WEEKLY_MEMO: boolish(true),
});

export type Env = z.infer<typeof EnvSchema>;

/** Pure parse/validate. Throws a readable error if validation fails. */
export function parseEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

let cached: Env | undefined;

/** Load `.env` (once) and return the validated, memoized environment. */
export function getEnv(): Env {
  if (cached) return cached;
  dotenv.config();
  cached = parseEnv(process.env);
  return cached;
}

/**
 * Assert that the given env keys are non-empty, otherwise throw a clear error.
 * Use this in commands that genuinely need a secret (AI/Telegram/Apify).
 */
export function requireEnv(env: Env, keys: Array<keyof Env>): void {
  const missing = keys.filter((k) => {
    const v = env[k];
    return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  });
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}.\n` +
        `Copy .env.example to .env and fill them in.`,
    );
  }
}
