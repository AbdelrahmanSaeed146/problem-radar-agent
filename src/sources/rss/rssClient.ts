/**
 * RSS / JSON job-feed access behind a small interface so the collector can run
 * against the real feeds (HttpRssClient) or bundled fixtures (MockRssClient).
 *
 * Two feed shapes are supported, selected by the feed's `type`:
 *   - "json": a JSON array of job objects (e.g. RemoteOK's /api). Fields are read
 *     tolerantly (position/title, company, location, tags, url, apply_url…).
 *   - "rss":  standard RSS 2.0 XML (e.g. WeWorkRemotely). Parsed dependency-free.
 *
 * Parsing is intentionally tolerant — real feeds vary in field names/casing.
 */
import { logger } from '../../util/logger.js';
import type { RssFeed } from '../../config/loadConfig.js';
import type { RawJobItem } from '../normalize.js';

export interface RssClient {
  fetchFeed(feed: RssFeed): Promise<RawJobItem[]>;
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#x2F;/gi, '/')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
}

function stripHtml(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(block: string, name: string): string | undefined {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m?.[1]) return undefined;
  const val = decodeEntities(m[1]).trim();
  return val === '' ? undefined : val;
}

/** Parse RSS 2.0 XML into raw items (dependency-free). Exposed for tests. */
export function parseRssXml(xml: string): RawJobItem[] {
  const items: RawJobItem[] = [];
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) ?? [];
  for (const block of blocks) {
    const rawTitle = tagText(block, 'title') ?? '';
    const link = tagText(block, 'link') ?? tagText(block, 'guid') ?? '';
    if (rawTitle === '' || link === '') continue;

    // Many boards (e.g. WeWorkRemotely) use "Company: Job Title".
    let company = tagText(block, 'company');
    let title = decodeEntities(rawTitle).trim();
    if (!company && /:\s/.test(title)) {
      const [head, ...rest] = title.split(/:\s+/);
      if (head && rest.length > 0) {
        company = head.trim();
        title = rest.join(': ').trim();
      }
    }

    const descriptionRaw = tagText(block, 'description') ?? tagText(block, 'content:encoded');
    const region = tagText(block, 'region') ?? tagText(block, 'location');
    const category = tagText(block, 'category');
    items.push({
      title,
      company,
      location: region,
      description: descriptionRaw ? stripHtml(descriptionRaw) : undefined,
      url: link.trim(),
      tags: category ? [category] : undefined,
      publishedAt: normalizeDate(tagText(block, 'pubDate') ?? tagText(block, 'published')),
    });
  }
  return items;
}

function normalizeDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function pick(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim() !== '') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

function pickTags(obj: Record<string, unknown>): string[] | undefined {
  const v = obj.tags ?? obj.categories ?? obj.skills;
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return undefined;
}

/** Some feeds wrap the list (Ashby/Workable/Himalayas: {jobs|results|data: [...]}). */
function unwrapList(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    for (const key of ['jobs', 'results', 'data', 'items']) {
      if (Array.isArray(obj[key])) return obj[key] as unknown[];
    }
  }
  return [];
}

/** Parse a JSON job-feed (bare array or wrapped) into raw items. Exposed for tests. */
export function parseJsonFeed(json: unknown, feedName?: string): RawJobItem[] {
  const items: RawJobItem[] = [];
  for (const raw of unwrapList(json)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const title = pick(obj, ['position', 'title', 'name', 'jobTitle']);
    const url = pick(obj, [
      'url',
      'link',
      'jobUrl',
      'hostedUrl',
      'absolute_url',
      'applyUrl',
      'apply_url',
      'shortlink',
    ]);
    // Skip metadata rows (RemoteOK's first element has neither position nor url).
    if (!title || !url) continue;
    const city = pick(obj, ['city']);
    const country = pick(obj, ['country']);
    items.push({
      externalId: pick(obj, ['id', 'slug', 'shortcode']),
      title,
      company: pick(obj, ['company', 'companyName', 'employer']) ?? feedName,
      location:
        pick(obj, ['location', 'candidate_required_location', 'region']) ??
        (city || country ? [city, country].filter(Boolean).join(', ') : undefined),
      description: pick(obj, ['description', 'descriptionPlain', 'summary', 'content']),
      url,
      applyUrl: pick(obj, ['apply_url', 'applyUrl', 'application_url']),
      tags: pickTags(obj),
      salary: pick(obj, ['salary', 'salary_range']),
      publishedAt: normalizeDate(
        pick(obj, ['date', 'pubDate', 'created_at', 'publication_date', 'publishedAt', 'published_on']),
      ),
    });
  }
  return items;
}

export class HttpRssClient implements RssClient {
  async fetchFeed(feed: RssFeed): Promise<RawJobItem[]> {
    const res = await fetch(feed.url, {
      headers: {
        // Some boards (RemoteOK) block requests without a UA.
        'User-Agent': 'job-hunter/1.0 (+personal job radar)',
        Accept: feed.type === 'json' ? 'application/json' : 'application/rss+xml, application/xml',
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Feed ${feed.name} ${res.status} ${res.statusText}: ${body.slice(0, 160)}`);
    }
    const items =
      feed.type === 'json'
        ? parseJsonFeed((await res.json()) as unknown, feed.name)
        : parseRssXml(await res.text());
    logger.debug('Fetched feed', { feed: feed.name, type: feed.type, count: items.length });
    return items;
  }
}

/** Offline fixtures — exercises the collector path without network. */
export class MockRssClient implements RssClient {
  fetchFeed(feed: RssFeed): Promise<RawJobItem[]> {
    if (feed.type === 'json') {
      return Promise.resolve(
        parseJsonFeed([
          { legal: 'metadata row, no job here' },
          {
            id: 'ro1',
            position: 'Senior Angular Developer',
            company: 'RemoteCo',
            location: 'Worldwide',
            description: 'We need a senior Angular + TypeScript engineer for a remote frontend team.',
            url: 'https://remoteok.com/jobs/ro1',
            apply_url: 'https://remoteok.com/jobs/ro1/apply',
            tags: ['angular', 'typescript', 'remote'],
            date: new Date(Date.now() - 3600 * 1000 * 5).toISOString(),
          },
          {
            id: 'ro2',
            position: 'PHP Sales Manager',
            company: 'LegacyCorp',
            location: 'India',
            description: 'WordPress and PHP maintenance, plus sales representative duties.',
            url: 'https://remoteok.com/jobs/ro2',
            date: new Date(Date.now() - 3600 * 1000 * 8).toISOString(),
          },
        ]),
      );
    }
    return Promise.resolve(
      parseRssXml(
        `<?xml version="1.0"?><rss><channel>
          <item>
            <title><![CDATA[Instabug: Frontend Engineer (Angular)]]></title>
            <link>https://weworkremotely.com/jobs/wwr1</link>
            <region>Cairo, Egypt</region>
            <description><![CDATA[<p>Join our <b>Angular</b> team building developer tools.</p>]]></description>
            <pubDate>${new Date(Date.now() - 3600 * 1000 * 3).toUTCString()}</pubDate>
          </item>
        </channel></rss>`,
      ),
    );
  }
}
