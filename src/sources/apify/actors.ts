/**
 * Apify actor registry — one entry per supported adapter.
 *
 * Each actor has a DISTINCT input builder (no one-shape-fits-all input) plus a
 * normalizer that maps its dataset items to ProblemCandidate. Actor ids and
 * per-actor params come from config/apify.json so they can be tuned without code
 * changes. `buildInput` also reports readiness so the UI can show a clear
 * "missing configuration" message instead of running a mis-configured actor.
 *
 * NOTE: real actor output shapes vary between actors/versions; the normalizers
 * are intentionally tolerant (they probe several common field names).
 */
import type { ApifyActorsConfig } from '../../config/loadConfig.js';
import { detectLanguage, makeContentHash, makeSnippet } from '../../util/text.js';
import type { ProblemCandidate } from '../../types.js';

export type ApifyActorKey =
  'google_maps' | 'facebook_public' | 'google_trends' | 'youtube' | 'product_reviews';

export type ApifyEnvFlag =
  | 'ENABLE_APIFY_GOOGLE_MAPS'
  | 'ENABLE_APIFY_FACEBOOK_PUBLIC'
  | 'ENABLE_APIFY_GOOGLE_TRENDS'
  | 'ENABLE_APIFY_YOUTUBE'
  | 'ENABLE_APIFY_PRODUCT_REVIEWS';

export type BuiltInput = {
  actorId: string;
  input: unknown;
  maxItems: number;
  ready: boolean;
  reason?: string;
};

export type ApifyActorDef = {
  key: ApifyActorKey;
  /** Source name used in the DB + Sources page, e.g. 'apify_google_maps'. */
  sourceName: string;
  label: string;
  flag: ApifyEnvFlag;
  defaultActorId: string;
  buildInput(cfg: Record<string, unknown>): BuiltInput;
  normalize(items: unknown[], sourceName: string): ProblemCandidate[];
};

// ---- small cfg readers -----------------------------------------------------
function asStr(v: unknown, def = ''): string {
  return typeof v === 'string' && v.trim() !== '' ? v : def;
}
function asNum(v: unknown, def: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : def;
}
function asStrArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    : [];
}
function pick(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'string' && val.trim() !== '') return val;
  }
  return undefined;
}
function pickNum(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
}

/** Shared, tolerant item→candidate mapping used by most actors. */
function toCandidate(sourceName: string, raw: unknown): ProblemCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const body =
    pick(obj, [
      'text',
      'reviewText',
      'review',
      'comment',
      'commentText',
      'content',
      'postText',
      'message',
      'snippet',
      'description',
      'reviewDescription',
    ]) ?? '';
  const title =
    pick(obj, ['title', 'name', 'query', 'term', 'author', 'pageName']) ??
    (body ? (body.split('\n')[0]?.slice(0, 120) ?? '') : '');
  if (body.trim() === '' && title.trim() === '') return null;

  const url =
    pick(obj, ['url', 'postUrl', 'reviewUrl', 'link', 'commentUrl']) ?? `apify:${sourceName}`;
  const score = pickNum(obj, ['stars', 'rating', 'ratingScore', 'likes', 'likesCount']);
  const finalTitle = title.trim() || 'Apify item';
  const hash = makeContentHash(sourceName, finalTitle, url);
  return {
    id: `${sourceName}_${hash.slice(0, 16)}`,
    source: 'apify',
    sourceUrl: url,
    sourceCreatedAt: new Date().toISOString(),
    firstSeenAt: new Date().toISOString(),
    title: finalTitle,
    body: body.trim() || undefined,
    snippet: makeSnippet(body) ?? makeSnippet(finalTitle),
    language: detectLanguage(`${finalTitle}\n${body}`),
    engagement: score !== undefined ? { score } : undefined,
    contentHash: hash,
  };
}

function mapItems(items: unknown[], sourceName: string): ProblemCandidate[] {
  const out: ProblemCandidate[] = [];
  for (const it of items) {
    const c = toCandidate(sourceName, it);
    if (c) out.push(c);
  }
  return out;
}

export const APIFY_ACTORS: ApifyActorDef[] = [
  {
    key: 'google_maps',
    sourceName: 'apify_google_maps',
    label: 'Apify · Google Maps reviews',
    flag: 'ENABLE_APIFY_GOOGLE_MAPS',
    defaultActorId: 'compass/google-maps-reviews-scraper',
    buildInput(cfg) {
      const queries = asStrArray(cfg.queries);
      const maxReviews = asNum(cfg.maxReviews, 20);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems: maxReviews,
        ready: queries.length > 0,
        reason:
          queries.length === 0
            ? 'Add search queries to config/apify.json → google_maps.queries'
            : undefined,
        input: {
          searchStringsArray: queries,
          maxReviews,
          language: asStr(cfg.language, 'en'),
          reviewsSort: 'newest',
        },
      };
    },
    normalize: mapItems,
  },
  {
    key: 'facebook_public',
    sourceName: 'apify_facebook_public',
    label: 'Apify · Facebook (public pages/groups)',
    flag: 'ENABLE_APIFY_FACEBOOK_PUBLIC',
    defaultActorId: 'apify/facebook-pages-scraper',
    buildInput(cfg) {
      const pageUrls = asStrArray(cfg.pageUrls);
      const maxPosts = asNum(cfg.maxPosts, 20);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems: maxPosts,
        ready: pageUrls.length > 0,
        reason:
          pageUrls.length === 0
            ? 'Add PUBLIC page/group URLs to config/apify.json → facebook_public.pageUrls (no private groups).'
            : undefined,
        input: { startUrls: pageUrls.map((url) => ({ url })), maxPosts },
      };
    },
    normalize: mapItems,
  },
  {
    key: 'google_trends',
    sourceName: 'apify_google_trends',
    label: 'Apify · Google Trends',
    flag: 'ENABLE_APIFY_GOOGLE_TRENDS',
    defaultActorId: 'emastra/google-trends-scraper',
    buildInput(cfg) {
      const terms = asStrArray(cfg.terms);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems: asNum(cfg.maxItems, 50),
        ready: terms.length > 0,
        reason:
          terms.length === 0
            ? 'Add search terms to config/apify.json → google_trends.terms'
            : undefined,
        input: { searchTerms: terms, geo: asStr(cfg.geo, 'EG'), timeRange: 'today 3-m' },
      };
    },
    // Trends items are terms + interest, not free text — map them explicitly.
    normalize(items, sourceName) {
      const out: ProblemCandidate[] = [];
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const obj = raw as Record<string, unknown>;
        const term = pick(obj, ['term', 'query', 'keyword', 'title']);
        if (!term) continue;
        const value = pickNum(obj, ['value', 'interestValue', 'interest']);
        const body = `Rising search interest for "${term}"${value !== undefined ? ` (interest ${value})` : ''}. Potential demand signal worth validating.`;
        const url = `https://trends.google.com/trends/explore?q=${encodeURIComponent(term)}`;
        const hash = makeContentHash(sourceName, term, url);
        out.push({
          id: `${sourceName}_${hash.slice(0, 16)}`,
          source: 'apify',
          sourceUrl: url,
          sourceCreatedAt: new Date().toISOString(),
          firstSeenAt: new Date().toISOString(),
          title: `Trend: ${term}`,
          body,
          snippet: makeSnippet(body),
          language: detectLanguage(term),
          engagement: value !== undefined ? { score: value } : undefined,
          contentHash: hash,
        });
      }
      return out;
    },
  },
  {
    key: 'youtube',
    sourceName: 'apify_youtube',
    label: 'Apify · YouTube comments',
    flag: 'ENABLE_APIFY_YOUTUBE',
    defaultActorId: 'streamers/youtube-comments-scraper',
    buildInput(cfg) {
      const videoUrls = asStrArray(cfg.videoUrls);
      const maxComments = asNum(cfg.maxComments, 50);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems: maxComments,
        ready: videoUrls.length > 0,
        reason:
          videoUrls.length === 0
            ? 'Add video URLs to config/apify.json → youtube.videoUrls'
            : undefined,
        input: { startUrls: videoUrls.map((url) => ({ url })), maxComments },
      };
    },
    normalize: mapItems,
  },
  {
    key: 'product_reviews',
    sourceName: 'apify_product_reviews',
    label: 'Apify · Product reviews',
    flag: 'ENABLE_APIFY_PRODUCT_REVIEWS',
    defaultActorId: 'junglee/amazon-reviews-scraper',
    buildInput(cfg) {
      const productUrls = asStrArray(cfg.productUrls);
      const maxReviews = asNum(cfg.maxReviews, 20);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems: maxReviews,
        ready: productUrls.length > 0,
        reason:
          productUrls.length === 0
            ? 'Add product URLs to config/apify.json → product_reviews.productUrls'
            : undefined,
        input: { productUrls: productUrls.map((url) => ({ url })), maxReviews },
      };
    },
    normalize: mapItems,
  },
];

export function getActorConfig(
  config: ApifyActorsConfig,
  key: ApifyActorKey,
): Record<string, unknown> {
  return config[key] ?? {};
}

export function getActorDef(sourceName: string): ApifyActorDef | undefined {
  return APIFY_ACTORS.find((a) => a.sourceName === sourceName);
}
