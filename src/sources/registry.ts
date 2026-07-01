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
import { makeRedditCollector } from './reddit/redditCollector.js';
import { makeHnCollector } from './hn/hnCollector.js';
import { makeApifyCollectors } from './apify/apifyCollector.js';
import type { RedditClient } from './reddit/redditClient.js';
import type { HnClient } from './hn/hnClient.js';
import type { ApifyClient } from './apify/apifyClient.js';
import type { SourceCollector } from './SourceCollector.js';

export type CollectorOverrides = {
  /** Inject clients (e.g. mocks) to bypass credentials. */
  redditClient?: RedditClient;
  hnClient?: HnClient;
  apifyClient?: ApifyClient;
};

/** Every known collector, regardless of enabled state. */
export function getAllCollectors(env: Env, overrides: CollectorOverrides = {}): SourceCollector[] {
  return [
    makeRedditCollector(env, overrides.redditClient),
    makeHnCollector(env, overrides.hnClient),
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
