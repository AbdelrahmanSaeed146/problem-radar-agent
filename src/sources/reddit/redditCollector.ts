/**
 * Reddit collector — implements the SourceCollector seam.
 *
 * For each configured subreddit: fetch /new, drop NSFW/stickied, apply the date
 * window, apply include/exclude keyword filtering, optionally sample a few top
 * comments for the most-promising posts, then normalize to ProblemCandidate
 * (capturing engagement). No AI, no DB.
 */
import type { Env } from '../../config/validateEnv.js';
import { evaluateKeywords } from '../../pipeline/keywordFilter.js';
import { logger } from '../../util/logger.js';
import { detectLanguage, makeContentHash, makeSnippet } from '../../util/text.js';
import type { ProblemCandidate, SourceKind } from '../../types.js';
import type { CollectResult, SourceCollector, SourceCollectInput } from '../SourceCollector.js';
import { RedditHttpClient, type RedditClient } from './redditClient.js';
import type { RedditPost } from './redditTypes.js';

/** Max posts per subreddit we fetch comments for (bounds request volume). */
const COMMENT_FETCH_CAP = 10;

export type RedditCollectorDeps = {
  client?: RedditClient;
  enabled: boolean;
  maxPostsPerSubreddit: number;
  maxCommentsPerPost: number;
  enableComments: boolean;
};

export class RedditCollector implements SourceCollector {
  readonly name = 'reddit';
  readonly source: SourceKind = 'reddit';
  readonly costClass = 'free' as const;
  readonly enabled: boolean;

  constructor(private readonly deps: RedditCollectorDeps) {
    this.enabled = deps.enabled;
  }

  async collect(input: SourceCollectInput): Promise<CollectResult> {
    const errors: string[] = [];

    if (input.dryRun) {
      logger.info('Reddit collector dry-run — no network calls made.');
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
      const msg = 'Reddit client not configured (missing REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET).';
      logger.error(msg);
      return { source: this.source, candidates: [], collected: 0, kept: 0, errors: [msg] };
    }
    const client = this.deps.client;

    const subreddits = input.config.sources.reddit.subreddits;
    const sinceSec = Math.floor(input.since.getTime() / 1000);
    let collected = 0;
    const kept: ProblemCandidate[] = [];

    for (const sub of subreddits) {
      try {
        const { posts, rateLimit } = await client.getNewPosts(sub, this.deps.maxPostsPerSubreddit);
        collected += posts.length;
        if (rateLimit?.remaining !== undefined) {
          logger.debug('Reddit rate limit', { subreddit: sub, remaining: rateLimit.remaining });
        }

        // Filter to promising posts.
        const promising = posts.filter((p) => this.passesFilters(p, sinceSec, input));

        // Decide which promising posts get a comment sample (top by score).
        const commentTargets = new Set(
          [...promising]
            .sort((a, b) => b.score - a.score)
            .slice(0, COMMENT_FETCH_CAP)
            .map((p) => p.id),
        );

        for (const post of promising) {
          let comments: string[] | undefined;
          if (
            this.deps.enableComments &&
            this.deps.maxCommentsPerPost > 0 &&
            commentTargets.has(post.id)
          ) {
            try {
              const sample = await client.getComments(sub, post.id, this.deps.maxCommentsPerPost);
              if (sample.length > 0) comments = sample;
            } catch (err) {
              errors.push(`comments ${sub}/${post.id}: ${msg(err)}`);
            }
          }
          kept.push(this.normalize(post, comments));
        }
      } catch (err) {
        errors.push(`subreddit ${sub}: ${msg(err)}`);
      }

      if (input.maxItems !== undefined && kept.length >= input.maxItems) break;
    }

    const candidates = input.maxItems !== undefined ? kept.slice(0, input.maxItems) : kept;
    logger.info('Reddit collection done', {
      subreddits: subreddits.length,
      collected,
      kept: candidates.length,
      errors: errors.length,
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

  private passesFilters(post: RedditPost, sinceSec: number, input: SourceCollectInput): boolean {
    if (post.over18 || post.stickied) return false;
    if (post.createdUtc < sinceSec) return false;
    const text = `${post.title}\n${post.selftext}`;
    return evaluateKeywords(text, input.config).pass;
  }

  private normalize(post: RedditPost, comments?: string[]): ProblemCandidate {
    const url = `https://www.reddit.com${post.permalink}`;
    const body = post.selftext.trim() === '' ? undefined : post.selftext;
    return {
      id: `reddit_${post.id}`,
      source: 'reddit',
      sourceUrl: url,
      sourceCreatedAt: new Date(post.createdUtc * 1000).toISOString(),
      firstSeenAt: new Date().toISOString(),
      title: post.title,
      body,
      snippet: makeSnippet(body) ?? makeSnippet(post.title),
      commentsSample: comments && comments.length > 0 ? comments : undefined,
      subreddit: post.subreddit,
      language: detectLanguage(`${post.title}\n${post.selftext}`),
      engagement: {
        score: post.score,
        numComments: post.numComments,
        upvoteRatio: post.upvoteRatio,
      },
      contentHash: makeContentHash('reddit', post.title, url),
    };
  }
}

function msg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Build a Reddit collector from env. Pass an explicit `client` (e.g. the mock)
 * to bypass credentials. Without creds and without an injected client, the
 * collector is disabled and `collect()` returns a clear failure.
 */
export function makeRedditCollector(env: Env, client?: RedditClient): RedditCollector {
  const hasCreds = env.REDDIT_CLIENT_ID.trim() !== '' && env.REDDIT_CLIENT_SECRET.trim() !== '';
  const resolved: RedditClient | undefined =
    client ??
    (hasCreds
      ? new RedditHttpClient({
          clientId: env.REDDIT_CLIENT_ID,
          clientSecret: env.REDDIT_CLIENT_SECRET,
          userAgent: env.REDDIT_USER_AGENT,
        })
      : undefined);

  return new RedditCollector({
    client: resolved,
    enabled: env.ENABLE_REDDIT && resolved !== undefined,
    maxPostsPerSubreddit: env.MAX_POSTS_PER_SUBREDDIT,
    maxCommentsPerPost: env.MAX_COMMENTS_PER_POST,
    enableComments: env.ENABLE_COMMENTS_SAMPLE,
  });
}
