/**
 * Collector registry — the single place that decides which sources exist and
 * which are enabled.
 *
 * Each source is built behind its own feature flag + credentials inside its
 * factory. `getAllCollectors` returns every known collector (enabled or not) so
 * the Sources page and per-source runs can reason about all of them;
 * `getEnabledCollectors` returns only the ones ready to run.
 */
import type { Env } from '../config/validateEnv.js';
import { makeRssCollector } from './rss/rssCollector.js';
import { makeGreenhouseCollector } from './greenhouse/greenhouseCollector.js';
import { makeLeverCollector } from './lever/leverCollector.js';
import { makeApifyCollectors } from './apify/apifyCollector.js';
import type { RssClient } from './rss/rssClient.js';
import type { GreenhouseClient } from './greenhouse/greenhouseClient.js';
import type { LeverClient } from './lever/leverClient.js';
import type { ApifyClient } from './apify/apifyClient.js';
import type { SourceCollector } from './SourceCollector.js';

export type CollectorOverrides = {
  /** Inject clients (e.g. mocks) to bypass credentials / network. */
  rssClient?: RssClient;
  greenhouseClient?: GreenhouseClient;
  leverClient?: LeverClient;
  apifyClient?: ApifyClient;
};

/** Every known collector, regardless of enabled state. */
export function getAllCollectors(env: Env, overrides: CollectorOverrides = {}): SourceCollector[] {
  return [
    makeRssCollector(env, overrides.rssClient),
    makeGreenhouseCollector(env, overrides.greenhouseClient),
    makeLeverCollector(env, overrides.leverClient),
    ...makeApifyCollectors(env, overrides.apifyClient),
  ];
}

/** Only the collectors that are enabled (flag on + credentials/client available). */
export function getEnabledCollectors(
  env: Env,
  overrides: CollectorOverrides = {},
): SourceCollector[] {
  return getAllCollectors(env, overrides).filter((c) => c.enabled);
}
