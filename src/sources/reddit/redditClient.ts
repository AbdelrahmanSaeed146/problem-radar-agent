/**
 * Reddit access behind a small interface so the collector can run against either
 * the real API (RedditHttpClient) or bundled fixtures (MockRedditClient).
 *
 * Auth: application-only OAuth (client_credentials grant) using the confidential
 * client_id/client_secret. This reads PUBLIC data only — no user login, no
 * password grant, no private content.
 */
import { logger } from '../../util/logger.js';
import type {
  RawRedditCommentData,
  RawRedditPostData,
  RedditListing,
  RedditPost,
  RedditRateLimit,
  RedditTokenResponse,
} from './redditTypes.js';

export interface RedditClient {
  getNewPosts(
    subreddit: string,
    limit: number,
  ): Promise<{ posts: RedditPost[]; rateLimit?: RedditRateLimit }>;
  getComments(subreddit: string, postId: string, limit: number): Promise<string[]>;
}

const TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const API_BASE = 'https://oauth.reddit.com';
const DELETED = new Set(['[deleted]', '[removed]', '']);

function mapPost(raw: RawRedditPostData): RedditPost {
  return {
    id: raw.id,
    name: raw.name,
    title: raw.title ?? '',
    selftext: raw.selftext ?? '',
    url: raw.url ?? '',
    permalink: raw.permalink,
    subreddit: raw.subreddit,
    createdUtc: raw.created_utc,
    score: raw.score ?? 0,
    numComments: raw.num_comments ?? 0,
    upvoteRatio: raw.upvote_ratio,
    over18: raw.over_18 ?? false,
    stickied: raw.stickied ?? false,
  };
}

function readRateLimit(headers: Headers): RedditRateLimit {
  const num = (v: string | null): number | undefined => {
    if (v === null) return undefined;
    const n = Number.parseFloat(v);
    return Number.isNaN(n) ? undefined : n;
  };
  return {
    used: num(headers.get('x-ratelimit-used')),
    remaining: num(headers.get('x-ratelimit-remaining')),
    resetSeconds: num(headers.get('x-ratelimit-reset')),
  };
}

export type RedditHttpOptions = {
  clientId: string;
  clientSecret: string;
  userAgent: string;
};

export class RedditHttpClient implements RedditClient {
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(private readonly opts: RedditHttpOptions) {
    if (!opts.clientId || !opts.clientSecret) {
      throw new Error('Reddit requires REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET.');
    }
  }

  private async ensureToken(): Promise<string> {
    const now = Date.now();
    if (this.accessToken && now < this.tokenExpiresAt - 60_000) {
      return this.accessToken;
    }
    const basic = Buffer.from(`${this.opts.clientId}:${this.opts.clientSecret}`).toString('base64');
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': this.opts.userAgent,
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Reddit OAuth failed: ${res.status} ${res.statusText} ${text.slice(0, 200)}`);
    }
    const token = (await res.json()) as RedditTokenResponse;
    this.accessToken = token.access_token;
    this.tokenExpiresAt = Date.now() + token.expires_in * 1000;
    logger.debug('Obtained Reddit app-only token', { expiresInSec: token.expires_in });
    return this.accessToken;
  }

  private async apiGet(path: string): Promise<{ json: unknown; headers: Headers }> {
    const doFetch = async (): Promise<Response> => {
      const tok = await this.ensureToken();
      return fetch(`${API_BASE}${path}`, {
        headers: { Authorization: `Bearer ${tok}`, 'User-Agent': this.opts.userAgent },
      });
    };

    let res = await doFetch();
    // One polite retry on rate-limit / transient server errors.
    if (res.status === 429 || res.status === 503) {
      const retryAfter = Number.parseFloat(res.headers.get('retry-after') ?? '2');
      const waitMs = Math.min(Number.isNaN(retryAfter) ? 2000 : retryAfter * 1000, 10_000);
      logger.warn('Reddit rate-limited; retrying once', { status: res.status, waitMs });
      await new Promise((r) => setTimeout(r, waitMs));
      res = await doFetch();
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Reddit API ${res.status} ${res.statusText} for ${path}: ${text.slice(0, 200)}`,
      );
    }
    return { json: (await res.json()) as unknown, headers: res.headers };
  }

  async getNewPosts(
    subreddit: string,
    limit: number,
  ): Promise<{ posts: RedditPost[]; rateLimit?: RedditRateLimit }> {
    const path = `/r/${encodeURIComponent(subreddit)}/new?limit=${limit}&raw_json=1`;
    const { json, headers } = await this.apiGet(path);
    const listing = json as RedditListing<RawRedditPostData>;
    const posts = (listing.data?.children ?? [])
      .filter((c) => c.kind === 't3' && c.data)
      .map((c) => mapPost(c.data));
    const rateLimit = readRateLimit(headers);
    logger.debug('Fetched subreddit /new', {
      subreddit,
      count: posts.length,
      remaining: rateLimit.remaining,
    });
    return { posts, rateLimit };
  }

  async getComments(subreddit: string, postId: string, limit: number): Promise<string[]> {
    const path = `/r/${encodeURIComponent(subreddit)}/comments/${encodeURIComponent(
      postId,
    )}?limit=${limit}&depth=1&sort=top&raw_json=1`;
    const { json } = await this.apiGet(path);
    const tuple = json as Array<RedditListing<RawRedditCommentData>>;
    const commentListing = tuple[1];
    const children = commentListing?.data?.children ?? [];
    const bodies: string[] = [];
    for (const child of children) {
      if (child.kind !== 't1') continue;
      const body = (child.data.body ?? '').trim();
      if (child.data.stickied) continue;
      if (DELETED.has(body)) continue;
      bodies.push(body);
      if (bodies.length >= limit) break;
    }
    return bodies;
  }
}

// ---------------------------------------------------------------------------
// Mock client (offline) — exercises the full collector path without network.
// ---------------------------------------------------------------------------

function recent(hoursAgo: number): number {
  return Math.floor(Date.now() / 1000) - Math.floor(hoursAgo * 3600);
}

function fixturePosts(): Record<string, RedditPost[]> {
  const base = (over: Partial<RedditPost>): RedditPost => ({
    id: 'x',
    name: 't3_x',
    title: '',
    selftext: '',
    url: '',
    permalink: '/r/smallbusiness/comments/x/title/',
    subreddit: 'smallbusiness',
    createdUtc: recent(2),
    score: 0,
    numComments: 0,
    over18: false,
    stickied: false,
    ...over,
  });

  return {
    smallbusiness: [
      base({
        id: 'aaa111',
        name: 't3_aaa111',
        title: 'Struggling to manage tutoring payments',
        selftext:
          "I waste hours every week. It's a manual process in a spreadsheet and I can't find a better way.",
        permalink: '/r/smallbusiness/comments/aaa111/struggling_payments/',
        score: 120,
        numComments: 30,
        upvoteRatio: 0.97,
        createdUtc: recent(2),
      }),
      base({
        id: 'bbb222',
        name: 't3_bbb222',
        title: 'Politics megathread',
        selftext: 'Weekly election discussion goes here.',
        permalink: '/r/smallbusiness/comments/bbb222/politics/',
        score: 5,
        numComments: 200,
        createdUtc: recent(3),
      }),
      base({
        id: 'ccc333',
        name: 't3_ccc333',
        title: 'Just sharing my success story',
        selftext: 'Things are going great, no complaints at all.',
        permalink: '/r/smallbusiness/comments/ccc333/success/',
        score: 80,
        numComments: 10,
        createdUtc: recent(4),
      }),
      base({
        id: 'ddd444',
        name: 't3_ddd444',
        title: 'Frustrated with a manual process',
        selftext: 'spreadsheet pain everywhere',
        permalink: '/r/smallbusiness/comments/ddd444/old_frustration/',
        score: 60,
        numComments: 8,
        createdUtc: recent(24 * 30), // ~30 days old -> dropped by date filter
      }),
      base({
        id: 'eee555',
        name: 't3_eee555',
        title: 'محتاج طريقة أتابع الحضور',
        selftext: 'بعملها يدوي على ورق وبضيع وقت كتير',
        permalink: '/r/smallbusiness/comments/eee555/attendance/',
        score: 45,
        numComments: 12,
        createdUtc: recent(5),
      }),
      base({
        id: 'fff666',
        name: 't3_fff666',
        title: 'NSFW problem struggling with something',
        selftext: 'manual process spreadsheet',
        over18: true, // -> dropped (NSFW)
        permalink: '/r/smallbusiness/comments/fff666/nsfw/',
        createdUtc: recent(2),
      }),
      base({
        id: 'ggg777',
        name: 't3_ggg777',
        title: 'Monthly thread: struggling with a manual process?',
        selftext: 'spreadsheet help thread',
        stickied: true, // -> dropped (stickied)
        permalink: '/r/smallbusiness/comments/ggg777/monthly/',
        createdUtc: recent(2),
      }),
    ],
  };
}

const FIXTURE_COMMENTS: Record<string, string[]> = {
  aaa111: [
    "I have the same problem — I pay for a tool but it's clunky.",
    'I just use WhatsApp reminders, still messy.',
  ],
  eee555: ['نفس المشكلة عندي بالظبط', 'بستخدم اكسيل بس بيضيع مني'],
};

export class MockRedditClient implements RedditClient {
  private readonly data = fixturePosts();

  getNewPosts(
    subreddit: string,
    limit: number,
  ): Promise<{ posts: RedditPost[]; rateLimit?: RedditRateLimit }> {
    const posts = (this.data[subreddit] ?? []).slice(0, limit);
    return Promise.resolve({ posts, rateLimit: { remaining: 999 } });
  }

  getComments(_subreddit: string, postId: string, limit: number): Promise<string[]> {
    return Promise.resolve((FIXTURE_COMMENTS[postId] ?? []).slice(0, limit));
  }
}
