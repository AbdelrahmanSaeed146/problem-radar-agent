/**
 * Shared job-posting normalization used by every collector (RSS, Greenhouse,
 * Lever, Apify). Keeps contentHash/dedup, language, work-mode inference and
 * snippet logic in ONE place so all sources behave identically.
 */
import { detectLanguage, makeContentHash, makeSnippet } from '../util/text.js';
import type { JobPosting, SourceKind, WorkMode } from '../types.js';

/** A source-agnostic raw job item; collectors map their feed shape into this. */
export type RawJobItem = {
  externalId?: string;
  title: string;
  company?: string;
  location?: string;
  description?: string;
  url: string;
  applyUrl?: string;
  tags?: string[];
  salary?: string;
  publishedAt?: string; // ISO 8601 when known
};

/** Infer work mode from location + description text. */
export function detectWorkMode(location: string | undefined, text: string): WorkMode {
  const hay = `${location ?? ''} ${text}`.toLowerCase();
  if (hay.includes('hybrid')) return 'hybrid';
  if (/\bremote\b|work from home|anywhere|worldwide/.test(hay)) return 'remote';
  if (/on-?site|in office|in-office|on premises/.test(hay)) return 'onsite';
  return 'unknown';
}

/** Convert a raw feed item into a normalized JobPosting (or null if unusable). */
export function toJobPosting(
  source: SourceKind,
  item: RawJobItem,
  extraTags: string[] = [],
): JobPosting | null {
  const title = item.title.trim();
  const url = item.url.trim();
  if (title === '' || url === '') return null;

  const tags = [...new Set([...(item.tags ?? []), ...extraTags])].filter((t) => t.trim() !== '');
  const text = `${title}\n${item.description ?? ''}`;
  const hash = makeContentHash(source, title, url);

  return {
    id: `${source}_${hash.slice(0, 16)}`,
    source,
    sourceUrl: url,
    applyUrl: item.applyUrl,
    sourceCreatedAt: item.publishedAt,
    firstSeenAt: new Date().toISOString(),
    title,
    company: item.company?.trim() || undefined,
    location: item.location?.trim() || undefined,
    workModeRaw: detectWorkMode(item.location, item.description ?? ''),
    description: item.description?.trim() || undefined,
    snippet: makeSnippet(item.description) ?? makeSnippet(title),
    tags: tags.length > 0 ? tags : undefined,
    salary: item.salary?.trim() || undefined,
    language: detectLanguage(text),
    contentHash: hash,
  };
}
