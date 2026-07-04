/**
 * Greenhouse collector — config-driven company board slugs
 * (config/sources.json → greenhouse.boards). Adding a slug needs NO code change.
 *
 * Company boards list every open role, so we apply the include/exclude keyword
 * gate to keep only role/tech-relevant postings and let the AI matcher judge the
 * rest downstream.
 */
import type { Env } from '../../config/validateEnv.js';
import { evaluateKeywords } from '../../pipeline/keywordFilter.js';
import { logger } from '../../util/logger.js';
import type { JobPosting, SourceKind } from '../../types.js';
import { toJobPosting } from '../normalize.js';
import type { CollectResult, SourceCollector, SourceCollectInput } from '../SourceCollector.js';
import { HttpGreenhouseClient, type GreenhouseClient } from './greenhouseClient.js';

export type GreenhouseCollectorDeps = {
  client?: GreenhouseClient;
  enabled: boolean;
};

export class GreenhouseCollector implements SourceCollector {
  readonly name = 'greenhouse';
  readonly source: SourceKind = 'greenhouse';
  readonly costClass = 'free' as const;
  readonly enabled: boolean;

  constructor(private readonly deps: GreenhouseCollectorDeps) {
    this.enabled = deps.enabled;
  }

  async collect(input: SourceCollectInput): Promise<CollectResult> {
    const errors: string[] = [];
    if (input.dryRun) {
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors, costNote: 'dry-run' };
    }
    if (!this.deps.client) {
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors: ['Greenhouse client not configured.'] };
    }

    const boards = input.config.sources.greenhouse?.boards ?? [];
    if (boards.length === 0) {
      return {
        source: this.source,
        candidates: [],
        collected: 0,
        kept: 0,
        errors: ['No Greenhouse boards configured (config/sources.json → greenhouse.boards).'],
      };
    }

    const sinceMs = input.since.getTime();
    let collected = 0;
    const seen = new Set<string>();
    const kept: JobPosting[] = [];

    for (const slug of boards) {
      try {
        const items = await this.deps.client.fetchBoard(slug);
        collected += items.length;
        for (const item of items) {
          const job = toJobPosting('greenhouse', item);
          if (!job) continue;
          if (seen.has(job.contentHash)) continue;
          if (job.sourceCreatedAt && new Date(job.sourceCreatedAt).getTime() < sinceMs) continue;
          const text = `${job.title}\n${job.company ?? ''}\n${job.description ?? ''}\n${(job.tags ?? []).join(' ')}`;
          if (!evaluateKeywords(text, input.config).pass) continue;
          seen.add(job.contentHash);
          kept.push(job);
        }
      } catch (err) {
        errors.push(`board "${slug}": ${err instanceof Error ? err.message : String(err)}`);
      }
      if (input.maxItems !== undefined && kept.length >= input.maxItems) break;
    }

    const candidates = input.maxItems !== undefined ? kept.slice(0, input.maxItems) : kept;
    logger.info('Greenhouse collection done', { boards: boards.length, collected, kept: candidates.length });
    return { source: this.source, candidates, collected, kept: candidates.length, errors, costNote: 'free' };
  }
}

export function makeGreenhouseCollector(env: Env, client?: GreenhouseClient): GreenhouseCollector {
  const resolved = client ?? (env.ENABLE_GREENHOUSE ? new HttpGreenhouseClient() : undefined);
  return new GreenhouseCollector({
    client: resolved,
    enabled: env.ENABLE_GREENHOUSE && resolved !== undefined,
  });
}
