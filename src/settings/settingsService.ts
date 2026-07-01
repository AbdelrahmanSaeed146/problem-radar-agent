/**
 * Local settings + secrets service (Phase 6).
 *
 * The dashboard lets you manage all credentials and runtime settings without
 * editing code or hand-editing `.env`. Values live in two LOCAL, git-ignored
 * files under `data/`:
 *
 *   - data/local-settings.json   non-secret runtime settings + feature flags
 *   - data/local-secrets.json    secrets (API keys / tokens)
 *
 * Both are covered by the `data/*` rule in .gitignore, so they are never
 * committed.
 *
 * Security rules enforced here:
 *   - Secrets are NEVER returned to the frontend — only a masked preview and an
 *     `isSet` flag.
 *   - Secret values are NEVER logged.
 *   - Saving a blank secret field is a no-op (keeps the existing value); use
 *     `clearSecret` to remove one explicitly.
 *
 * Resolution precedence for the actual runtime values (highest wins):
 *   schema defaults  <  process.env (.env)  <  local-settings.json  <  local-secrets.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv, type Env } from '../config/validateEnv.js';

export type SettingType = 'text' | 'number' | 'boolean' | 'select';

export type SettingField = {
  key: string;
  group: string;
  label: string;
  type: SettingType;
  /** Secret fields are stored separately and never returned in the clear. */
  secret?: boolean;
  options?: string[];
  help?: string;
};

/** Group display order + labels. */
export const SETTING_GROUPS: Array<{ key: string; label: string }> = [
  { key: 'ai', label: 'AI / NaraRouter' },
  { key: 'reddit', label: 'Reddit' },
  { key: 'telegram', label: 'Telegram (optional)' },
  { key: 'apify', label: 'Apify (optional — off by default)' },
  { key: 'flags', label: 'Feature flags' },
];

/**
 * The full set of fields the Settings page manages. The frontend renders the UI
 * straight from this metadata, so adding a field here surfaces it in the UI.
 */
export const SETTING_FIELDS: SettingField[] = [
  // AI / NaraRouter
  { key: 'AI_PROVIDER', group: 'ai', label: 'Provider', type: 'text' },
  { key: 'AI_BASE_URL', group: 'ai', label: 'Base URL', type: 'text' },
  { key: 'AI_API_KEY', group: 'ai', label: 'API key', type: 'text', secret: true },
  { key: 'AI_MODEL', group: 'ai', label: 'Model', type: 'text' },
  {
    key: 'AI_MAX_CANDIDATES_PER_RUN',
    group: 'ai',
    label: 'Max candidates per run',
    type: 'number',
    help: 'Caps how many items get sent to the AI per run (cost control).',
  },

  // Reddit
  { key: 'REDDIT_CLIENT_ID', group: 'reddit', label: 'Client ID', type: 'text', secret: true },
  {
    key: 'REDDIT_CLIENT_SECRET',
    group: 'reddit',
    label: 'Client secret',
    type: 'text',
    secret: true,
  },
  { key: 'REDDIT_USER_AGENT', group: 'reddit', label: 'User agent', type: 'text' },
  {
    key: 'MAX_POSTS_PER_SUBREDDIT',
    group: 'reddit',
    label: 'Max posts / subreddit',
    type: 'number',
  },
  { key: 'MAX_COMMENTS_PER_POST', group: 'reddit', label: 'Max comments / post', type: 'number' },
  {
    key: 'ENABLE_COMMENTS_SAMPLE',
    group: 'reddit',
    label: 'Sample top comments',
    type: 'boolean',
  },

  // Telegram (optional)
  { key: 'ENABLE_TELEGRAM', group: 'telegram', label: 'Enable Telegram', type: 'boolean' },
  { key: 'TELEGRAM_BOT_TOKEN', group: 'telegram', label: 'Bot token', type: 'text', secret: true },
  {
    key: 'TELEGRAM_CHAT_ID',
    group: 'telegram',
    label: 'Chat ID',
    type: 'text',
    help: 'Not treated as a secret — shown so you can verify it.',
  },

  // Apify (optional, off by default)
  { key: 'ENABLE_APIFY', group: 'apify', label: 'Enable Apify (master)', type: 'boolean' },
  { key: 'APIFY_TOKEN', group: 'apify', label: 'API token', type: 'text', secret: true },
  { key: 'ENABLE_APIFY_GOOGLE_MAPS', group: 'apify', label: 'Actor: Google Maps', type: 'boolean' },
  {
    key: 'ENABLE_APIFY_FACEBOOK_PUBLIC',
    group: 'apify',
    label: 'Actor: Facebook (public only)',
    type: 'boolean',
  },
  {
    key: 'ENABLE_APIFY_GOOGLE_TRENDS',
    group: 'apify',
    label: 'Actor: Google Trends',
    type: 'boolean',
  },
  { key: 'ENABLE_APIFY_YOUTUBE', group: 'apify', label: 'Actor: YouTube', type: 'boolean' },
  {
    key: 'ENABLE_APIFY_PRODUCT_REVIEWS',
    group: 'apify',
    label: 'Actor: Product reviews',
    type: 'boolean',
  },

  // Feature flags
  { key: 'ENABLE_REDDIT', group: 'flags', label: 'Reddit source', type: 'boolean' },
  { key: 'ENABLE_HN', group: 'flags', label: 'Hacker News source', type: 'boolean' },
  { key: 'ENABLE_GOOGLE_ALERTS', group: 'flags', label: 'Google Alerts import', type: 'boolean' },
  { key: 'ENABLE_MANUAL_IMPORT', group: 'flags', label: 'Manual import', type: 'boolean' },
  { key: 'ENABLE_WEEKLY_MEMO', group: 'flags', label: 'Weekly memo', type: 'boolean' },
];

const SETTINGS_FILE = 'local-settings.json';
const SECRETS_FILE = 'local-secrets.json';

const SECRET_KEYS = new Set(SETTING_FIELDS.filter((f) => f.secret).map((f) => f.key));
const FIELD_BY_KEY = new Map(SETTING_FIELDS.map((f) => [f.key, f]));

/** Public-safe field state returned to the frontend. */
export type FieldState = SettingField & {
  /** Present for NON-secret fields only — the current resolved value. */
  value?: string;
  /** Present for SECRET fields only. */
  isSet?: boolean;
  masked?: string;
};

/** Mask a secret for display: keep a tiny head + last 4 chars. Never the middle. */
export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 4) return '••••';
  const head = value.length > 8 ? value.slice(0, 3) : '';
  return `${head}••••${value.slice(-4)}`;
}

type Json = Record<string, string>;

export class SettingsService {
  private readonly dataDir: string;

  constructor(dataDir = resolve(process.cwd(), 'data')) {
    this.dataDir = dataDir;
  }

  private path(file: string): string {
    return resolve(this.dataDir, file);
  }

  private read(file: string): Json {
    try {
      const text = readFileSync(this.path(file), 'utf8');
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        const out: Json = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string') out[k] = v;
          else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
        }
        return out;
      }
    } catch {
      /* missing or malformed → treat as empty */
    }
    return {};
  }

  private write(file: string, obj: Json): void {
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSync(this.path(file), `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  }

  private settings(): Json {
    return this.read(SETTINGS_FILE);
  }

  private secrets(): Json {
    return this.read(SECRETS_FILE);
  }

  /** Resolved string value for a key (local files → process.env → undefined). */
  private resolved(key: string): string | undefined {
    if (SECRET_KEYS.has(key)) {
      const s = this.secrets()[key];
      if (s !== undefined && s !== '') return s;
    } else {
      const s = this.settings()[key];
      if (s !== undefined && s !== '') return s;
    }
    const env = process.env[key];
    return env !== undefined && env !== '' ? env : undefined;
  }

  /**
   * Build the raw env record used to construct the runtime Env. Local files take
   * precedence over process.env (.env). Schema defaults fill the rest.
   */
  private rawEnv(): NodeJS.ProcessEnv {
    return { ...process.env, ...this.settings(), ...this.secrets() };
  }

  /** Resolve a validated Env from defaults + .env + local settings/secrets. */
  resolveEnv(): Env {
    return parseEnv(this.rawEnv());
  }

  /** Public, secret-safe view of every managed field for the Settings page. */
  getFieldStates(): FieldState[] {
    return SETTING_FIELDS.map((f) => {
      if (f.secret) {
        const v = this.resolved(f.key) ?? '';
        return { ...f, isSet: v !== '', masked: maskSecret(v) };
      }
      return { ...f, value: this.resolved(f.key) ?? '' };
    });
  }

  /**
   * Save a batch of fields.
   *   - Non-secret keys are written to local-settings.json.
   *   - Secret keys with a non-empty value are written to local-secrets.json.
   *   - Secret keys with a blank value are IGNORED (keeps the existing secret).
   * Unknown keys are ignored. Returns the keys actually changed (no values).
   */
  save(patch: Record<string, unknown>): { savedSettings: string[]; savedSecrets: string[] } {
    const settings = this.settings();
    const secrets = this.secrets();
    const savedSettings: string[] = [];
    const savedSecrets: string[] = [];

    for (const [key, rawValue] of Object.entries(patch)) {
      const field = FIELD_BY_KEY.get(key);
      if (!field) continue;
      const value = normalizeValue(field, rawValue);

      if (field.secret) {
        if (value.trim() === '') continue; // blank = leave unchanged
        secrets[key] = value;
        savedSecrets.push(key);
      } else {
        settings[key] = value;
        savedSettings.push(key);
      }
    }

    if (savedSettings.length > 0) this.write(SETTINGS_FILE, settings);
    if (savedSecrets.length > 0) this.write(SECRETS_FILE, secrets);
    return { savedSettings, savedSecrets };
  }

  /** Remove a stored secret (if any). Returns true if something was removed. */
  clearSecret(key: string): boolean {
    if (!SECRET_KEYS.has(key)) return false;
    const secrets = this.secrets();
    if (!(key in secrets)) return false;
    delete secrets[key];
    this.write(SECRETS_FILE, secrets);
    return true;
  }

  /** True if a secret is configured (used by test endpoints / status). */
  hasSecret(key: string): boolean {
    const v = this.resolved(key);
    return v !== undefined && v !== '';
  }
}

function normalizeValue(field: SettingField, raw: unknown): string {
  if (field.type === 'boolean') {
    if (typeof raw === 'boolean') return raw ? 'true' : 'false';
    const s = String(raw).trim().toLowerCase();
    return ['1', 'true', 'yes', 'on'].includes(s) ? 'true' : 'false';
  }
  return raw === undefined || raw === null ? '' : String(raw);
}
