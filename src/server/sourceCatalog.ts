/**
 * Source catalog for the Sources page — merges each source's feature flags,
 * credential/config readiness, and last run into one list the UI renders.
 *
 * `runnable` sources have collectors (Reddit, HN, Apify actors) and get run
 * buttons. Manual/Google-Alerts are handled via the Manual Import page; Telegram
 * is a notification, not a collector.
 */
import type { Env } from '../config/validateEnv.js';
import type { AppConfig } from '../config/loadConfig.js';
import { APIFY_ACTORS } from '../sources/apify/actors.js';
import { previewApifyActor } from '../sources/apify/apifyCollector.js';
import type { SourceRunInfo } from '../storage/dashboardRepo.js';

export type SourceCatalogEntry = {
  key: string;
  label: string;
  kind: 'reddit' | 'hackernews' | 'manual' | 'google_alerts' | 'apify' | 'telegram';
  costClass: 'free' | 'paid' | 'none';
  enabled: boolean;
  configured: boolean;
  ready: boolean;
  reason: string | null;
  runnable: boolean;
  isPaid: boolean;
  /** For non-runnable helpers: where the user should go instead. */
  hint: string | null;
  lastRun: SourceRunInfo | null;
};

export function buildSourceCatalog(
  env: Env,
  config: AppConfig,
  lastRuns: Record<string, SourceRunInfo>,
): SourceCatalogEntry[] {
  const entries: SourceCatalogEntry[] = [];
  const redditConfigured =
    env.REDDIT_CLIENT_ID.trim() !== '' && env.REDDIT_CLIENT_SECRET.trim() !== '';

  // Reddit
  entries.push({
    key: 'reddit',
    label: 'Reddit',
    kind: 'reddit',
    costClass: 'free',
    enabled: env.ENABLE_REDDIT,
    configured: redditConfigured,
    ready: env.ENABLE_REDDIT && redditConfigured,
    reason: !env.ENABLE_REDDIT
      ? 'Disabled — enable Reddit in Settings.'
      : !redditConfigured
        ? 'Add REDDIT_CLIENT_ID + REDDIT_CLIENT_SECRET in Settings.'
        : null,
    runnable: true,
    isPaid: false,
    hint: null,
    lastRun: lastRuns.reddit ?? null,
  });

  // Hacker News
  entries.push({
    key: 'hackernews',
    label: 'Hacker News',
    kind: 'hackernews',
    costClass: 'free',
    enabled: env.ENABLE_HN,
    configured: true,
    ready: env.ENABLE_HN,
    reason: env.ENABLE_HN ? null : 'Disabled — enable Hacker News in Settings.',
    runnable: true,
    isPaid: false,
    hint: null,
    lastRun: lastRuns.hackernews ?? null,
  });

  // Manual import
  entries.push({
    key: 'manual',
    label: 'Manual Import',
    kind: 'manual',
    costClass: 'none',
    enabled: env.ENABLE_MANUAL_IMPORT,
    configured: true,
    ready: env.ENABLE_MANUAL_IMPORT,
    reason: env.ENABLE_MANUAL_IMPORT ? null : 'Disabled — enable Manual import in Settings.',
    runnable: false,
    isPaid: false,
    hint: 'Paste text on the Manual Import page.',
    lastRun: lastRuns.manual ?? lastRuns.google_alert ?? null,
  });

  // Google Alerts (manual import subtype)
  entries.push({
    key: 'google_alerts',
    label: 'Google Alerts (manual import)',
    kind: 'google_alerts',
    costClass: 'none',
    enabled: env.ENABLE_GOOGLE_ALERTS,
    configured: true,
    ready: env.ENABLE_GOOGLE_ALERTS,
    reason: env.ENABLE_GOOGLE_ALERTS ? null : 'Disabled — enable Google Alerts in Settings.',
    runnable: false,
    isPaid: false,
    hint: 'Paste your Google Alerts email/text on the Manual Import page (source type: Google Alerts).',
    lastRun: null,
  });

  // Apify actors
  const tokenSet = env.APIFY_TOKEN.trim() !== '';
  for (const def of APIFY_ACTORS) {
    const flagOn = env[def.flag] === true;
    const built = previewApifyActor(config, def.sourceName);
    const inputReady = built?.ready ?? false;
    const configured = tokenSet && inputReady;
    const enabled = env.ENABLE_APIFY && flagOn;
    let reason: string | null = null;
    if (!env.ENABLE_APIFY) reason = 'Apify master switch is OFF (Settings → Apify).';
    else if (!flagOn) reason = 'This actor is disabled (Settings → Apify).';
    else if (!tokenSet) reason = 'Add an APIFY_TOKEN in Settings.';
    else if (!inputReady)
      reason = built?.reason ?? 'Actor input not configured (config/apify.json).';

    entries.push({
      key: def.sourceName,
      label: def.label,
      kind: 'apify',
      costClass: 'paid',
      enabled,
      configured,
      ready: enabled && configured,
      reason,
      runnable: true,
      isPaid: true,
      hint: 'Paid — runs only when you click Run, and never in the daily scan.',
      lastRun: lastRuns[def.sourceName] ?? null,
    });
  }

  // Telegram (optional notification)
  const tgConfigured = env.TELEGRAM_BOT_TOKEN.trim() !== '' && env.TELEGRAM_CHAT_ID.trim() !== '';
  entries.push({
    key: 'telegram',
    label: 'Telegram (notification)',
    kind: 'telegram',
    costClass: 'none',
    enabled: env.ENABLE_TELEGRAM,
    configured: tgConfigured,
    ready: env.ENABLE_TELEGRAM && tgConfigured,
    reason: !env.ENABLE_TELEGRAM
      ? 'Optional — disabled. Enable in Settings to receive reports.'
      : !tgConfigured
        ? 'Add TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in Settings.'
        : null,
    runnable: false,
    isPaid: false,
    hint: 'Optional notification layer. Test it from Settings → Connections.',
    lastRun: null,
  });

  return entries;
}
