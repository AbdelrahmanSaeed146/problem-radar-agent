/**
 * Lever collector — config-driven company board slugs
 * (config/sources.json → lever.boards). Adding a slug needs NO code change.
 *
 * Same shape as the Greenhouse collector: keyword-gate each board's postings
 * and let the AI matcher judge the rest downstream.
 */
import type { Env } from '../../config/validateEnv.js';
import { evaluateKeywords } from '../../pipeline/keywordFilter.js';
import { logger } from '../../util/logger.js';
import type { JobPosting, SourceKind } from '../../types.js';
import { toJobPosting } from '../normalize.js';
import type { CollectResult, SourceCollector, SourceCollectInput } from '../SourceCollector.js';
import { HttpLeverClient, type LeverClient } from './leverClient.js';

export type LeverCollectorDeps = {
  client?: LeverClient;
  enabled: boolean;
};

export class LeverCollector implements SourceCollector {
  readonly name = 'lever';
  readonly source: SourceKind = 'lever';
  readonly costClass = 'free' as const;
  readonly enabled: boolean;

  constructor(private readonly deps: LeverCollectorDeps) {
    this.enabled = deps.enabled;
  }

  async collect(input: SourceCollectInput): Promise<CollectResult> {
    const errors: string[] = [];
    if (input.dryRun) {
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors, costNote: 'dry-run' };
    }
    if (!this.deps.client) {
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors: ['Lever client not configured.'] };
    }

    const boards = input.config.sources.lever?.boards ?? [];
    if (boards.length === 0) {
      return {
        source: this.source,
        candidates: [],
        collected: 0,
        kept: 0,
        errors: ['No Lever boards configured (config/sources.json → lever.boards).'],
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
          const job = toJobPosting('lever', item);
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
    logger.info('Lever collection done', { boards: boards.length, collected, kept: candidates.length });
    return { source: this.source, candidates, collected, kept: candidates.length, errors, costNote: 'free' };
  }
}

export function makeLeverCollector(env: Env, client?: LeverClient): LeverCollector {
  const resolved = client ?? (env.ENABLE_LEVER ? new HttpLeverClient() : undefined);
  return new LeverCollector({
    client: resolved,
    enabled: env.ENABLE_LEVER && resolved !== undefined,
  });
}
