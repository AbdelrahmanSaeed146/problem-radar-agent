/**
 * RSS/JSON collector — implements the SourceCollector seam for config-driven job
 * feeds (RemoteOK JSON, WeWorkRemotely RSS, …). Feeds are read from
 * config/sources.json → rss.feeds, so new feeds need NO code change.
 *
 * For each feed: fetch + normalize to JobPosting, apply the date window and the
 * include/exclude keyword gate (role/tech relevant, drop noise). No AI, no DB.
 */
import type { Env } from '../../config/validateEnv.js';
import { evaluateKeywords } from '../../pipeline/keywordFilter.js';
import { logger } from '../../util/logger.js';
import type { JobPosting, SourceKind } from '../../types.js';
import { toJobPosting } from '../normalize.js';
import type { CollectResult, SourceCollector, SourceCollectInput } from '../SourceCollector.js';
import { HttpRssClient, type RssClient } from './rssClient.js';

export type RssCollectorDeps = {
  client?: RssClient;
  enabled: boolean;
};

export class RssCollector implements SourceCollector {
  readonly name = 'rss';
  readonly source: SourceKind = 'rss';
  readonly costClass = 'free' as const;
  readonly enabled: boolean;

  constructor(private readonly deps: RssCollectorDeps) {
    this.enabled = deps.enabled;
  }

  async collect(input: SourceCollectInput): Promise<CollectResult> {
    const errors: string[] = [];
    if (input.dryRun) {
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors, costNote: 'dry-run' };
    }
    if (!this.deps.client) {
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors: ['RSS client not configured.'] };
    }

    const feeds = input.config.sources.rss?.feeds ?? [];
    if (feeds.length === 0) {
      return {
        source: this.source,
        candidates: [],
        collected: 0,
        kept: 0,
        errors: ['No RSS feeds configured (config/sources.json → rss.feeds).'],
      };
    }

    const sinceMs = input.since.getTime();
    let collected = 0;
    const seen = new Set<string>();
    const kept: JobPosting[] = [];

    for (const feed of feeds) {
      try {
        const items = await this.deps.client.fetchFeed(feed);
        collected += items.length;
        for (const item of items) {
          const job = toJobPosting('rss', item, feed.tags);
          if (!job) continue;
          if (seen.has(job.contentHash)) continue;
          if (job.sourceCreatedAt && new Date(job.sourceCreatedAt).getTime() < sinceMs) continue;
          const text = `${job.title}\n${job.company ?? ''}\n${job.description ?? ''}\n${(job.tags ?? []).join(' ')}`;
          if (!evaluateKeywords(text, input.config).pass) continue;
          seen.add(job.contentHash);
          kept.push(job);
        }
      } catch (err) {
        errors.push(`feed "${feed.name}": ${err instanceof Error ? err.message : String(err)}`);
      }
      if (input.maxItems !== undefined && kept.length >= input.maxItems) break;
    }

    const candidates = input.maxItems !== undefined ? kept.slice(0, input.maxItems) : kept;
    logger.info('RSS collection done', { feeds: feeds.length, collected, kept: candidates.length });
    return { source: this.source, candidates, collected, kept: candidates.length, errors, costNote: 'free' };
  }
}

export function makeRssCollector(env: Env, client?: RssClient): RssCollector {
  const resolved = client ?? (env.ENABLE_RSS ? new HttpRssClient() : undefined);
  return new RssCollector({ client: resolved, enabled: env.ENABLE_RSS && resolved !== undefined });
}
