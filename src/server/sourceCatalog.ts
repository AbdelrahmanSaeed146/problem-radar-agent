/**
 * Source catalog for the Sources page — merges each source's feature flags,
 * config readiness, and last run into one list the UI renders.
 *
 * `runnable` sources have collectors (RSS, Greenhouse, Lever, Apify actors) and
 * get run buttons. Manual import is handled via its own page; Telegram is a
 * notification, not a collector.
 */
import type { Env } from '../config/validateEnv.js';
import type { AppConfig } from '../config/loadConfig.js';
import { APIFY_ACTORS } from '../sources/apify/actors.js';
import { previewApifyActor } from '../sources/apify/apifyCollector.js';
import type { SourceRunInfo } from '../storage/dashboardRepo.js';

export type SourceCatalogEntry = {
  key: string;
  label: string;
  kind: 'rss' | 'greenhouse' | 'lever' | 'manual' | 'apify' | 'telegram';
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

  // RSS / JSON feeds
  const feedCount = config.sources.rss?.feeds.length ?? 0;
  entries.push({
    key: 'rss',
    label: `Job feeds — RSS/JSON (${feedCount} configured)`,
    kind: 'rss',
    costClass: 'free',
    enabled: env.ENABLE_RSS,
    configured: feedCount > 0,
    ready: env.ENABLE_RSS && feedCount > 0,
    reason: !env.ENABLE_RSS
      ? 'Disabled — enable RSS/JSON feeds in Settings.'
      : feedCount === 0
        ? 'Add feeds to config/sources.json → rss.feeds.'
        : null,
    runnable: true,
    isPaid: false,
    hint: null,
    lastRun: lastRuns.rss ?? null,
  });

  // Greenhouse boards
  const ghBoards = config.sources.greenhouse?.boards.length ?? 0;
  entries.push({
    key: 'greenhouse',
    label: `Greenhouse boards (${ghBoards} configured)`,
    kind: 'greenhouse',
    costClass: 'free',
    enabled: env.ENABLE_GREENHOUSE,
    configured: ghBoards > 0,
    ready: env.ENABLE_GREENHOUSE && ghBoards > 0,
    reason: !env.ENABLE_GREENHOUSE
      ? 'Disabled — enable Greenhouse in Settings.'
      : ghBoards === 0
        ? 'Add board slugs to config/sources.json → greenhouse.boards.'
        : null,
    runnable: true,
    isPaid: false,
    hint: null,
    lastRun: lastRuns.greenhouse ?? null,
  });

  // Lever boards
  const leverBoards = config.sources.lever?.boards.length ?? 0;
  entries.push({
    key: 'lever',
    label: `Lever boards (${leverBoards} configured)`,
    kind: 'lever',
    costClass: 'free',
    enabled: env.ENABLE_LEVER,
    configured: leverBoards > 0,
    ready: env.ENABLE_LEVER && leverBoards > 0,
    reason: !env.ENABLE_LEVER
      ? 'Disabled — enable Lever in Settings.'
      : leverBoards === 0
        ? 'Add board slugs to config/sources.json → lever.boards.'
        : null,
    runnable: true,
    isPaid: false,
    hint: null,
    lastRun: lastRuns.lever ?? null,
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
    hint: 'Paste a job posting on the Manual Import page.',
    lastRun: lastRuns.manual ?? null,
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
