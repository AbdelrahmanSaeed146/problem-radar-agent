/**
 * Hacker News collector (free, optional, behind ENABLE_HN).
 *
 * For each configured query it searches HN (newest first), drops items outside
 * the date window and any matching an EXCLUDE keyword, then normalizes to
 * ProblemCandidate. Unlike Reddit (which pulls /new and needs include-keyword
 * gating), HN hits are already problem-targeted by the query, so we only apply
 * the exclude list here and let the AI classifier judge quality downstream.
 *
 * Errors per query are non-fatal — collection continues and they surface in the
 * run's error list.
 */
import type { Env } from '../../config/validateEnv.js';
import { evaluateKeywords } from '../../pipeline/keywordFilter.js';
import { logger } from '../../util/logger.js';
import { detectLanguage, makeContentHash, makeSnippet } from '../../util/text.js';
import type { ProblemCandidate, SourceKind } from '../../types.js';
import type { CollectResult, SourceCollector, SourceCollectInput } from '../SourceCollector.js';
import { HnHttpClient, type HnClient, type HnHit } from './hnClient.js';

const PER_QUERY = 20;

export type HnCollectorDeps = {
  client?: HnClient;
  enabled: boolean;
  perQuery: number;
};

export class HnCollector implements SourceCollector {
  readonly name = 'hackernews';
  readonly source: SourceKind = 'hackernews';
  readonly costClass = 'free' as const;
  readonly enabled: boolean;

  constructor(private readonly deps: HnCollectorDeps) {
    this.enabled = deps.enabled;
  }

  async collect(input: SourceCollectInput): Promise<CollectResult> {
    const errors: string[] = [];
    if (input.dryRun) {
      return {
        source: this.source,
        candidates: [],
        collected: 0,
        kept: 0,
        errors,
        costNote: 'dry-run',
      };
    }
    if (!this.deps.client) {
      const msg = 'HN client not configured.';
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors: [msg] };
    }

    const queries = input.config.sources.hackernews?.queries ?? [];
    if (queries.length === 0) {
      return {
        source: this.source,
        candidates: [],
        collected: 0,
        kept: 0,
        errors: ['No HN queries configured (config/sources.json → hackernews.queries).'],
      };
    }

    const sinceSec = Math.floor(input.since.getTime() / 1000);
    let collected = 0;
    const seen = new Set<string>();
    const kept: ProblemCandidate[] = [];

    for (const query of queries) {
      try {
        const hits = await this.deps.client.search(query, this.deps.perQuery);
        collected += hits.length;
        for (const hit of hits) {
          if (seen.has(hit.objectID)) continue;
          if (hit.created_at_i < sinceSec) continue;
          const text = `${hit.title ?? ''}\n${hit.story_text ?? ''}\n${hit.comment_text ?? ''}`;
          // Exclude-only gate (see file header).
          if (evaluateKeywords(text, input.config).excludedBy !== null) continue;
          const candidate = this.normalize(hit);
          if (!candidate) continue;
          seen.add(hit.objectID);
          kept.push(candidate);
        }
      } catch (err) {
        errors.push(`query "${query}": ${err instanceof Error ? err.message : String(err)}`);
      }
      if (input.maxItems !== undefined && kept.length >= input.maxItems) break;
    }

    const candidates = input.maxItems !== undefined ? kept.slice(0, input.maxItems) : kept;
    logger.info('HN collection done', {
      queries: queries.length,
      collected,
      kept: candidates.length,
    });
    return {
      source: this.source,
      candidates,
      collected,
      kept: candidates.length,
      errors,
      costNote: 'free',
    };
  }

  private normalize(hit: HnHit): ProblemCandidate | null {
    const body = (hit.story_text ?? hit.comment_text ?? '').trim() || undefined;
    const title =
      (hit.title ?? '').trim() || (body ? (body.split('\n')[0]?.slice(0, 120) ?? '') : '');
    if (title === '' && !body) return null;
    const url = hit.url ?? `https://news.ycombinator.com/item?id=${hit.objectID}`;
    const finalTitle = title || 'Hacker News item';
    return {
      id: `hn_${hit.objectID}`,
      source: 'hackernews',
      sourceUrl: url,
      sourceCreatedAt: new Date(hit.created_at_i * 1000).toISOString(),
      firstSeenAt: new Date().toISOString(),
      title: finalTitle,
      body,
      snippet: makeSnippet(body) ?? makeSnippet(finalTitle),
      language: detectLanguage(`${finalTitle}\n${body ?? ''}`),
      engagement: {
        score: hit.points ?? undefined,
        numComments: hit.num_comments ?? undefined,
      },
      contentHash: makeContentHash('hackernews', finalTitle, url),
    };
  }
}

export function makeHnCollector(env: Env, client?: HnClient): HnCollector {
  const resolved = client ?? (env.ENABLE_HN ? new HnHttpClient() : undefined);
  return new HnCollector({
    client: resolved,
    enabled: env.ENABLE_HN && resolved !== undefined,
    perQuery: PER_QUERY,
  });
}
