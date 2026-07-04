/**
 * Greenhouse public job-board access (no credentials).
 *
 * Endpoint: https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true
 * Behind a small interface so the collector can run against the real API
 * (HttpGreenhouseClient) or bundled fixtures (MockGreenhouseClient).
 */
import { logger } from '../../util/logger.js';
import type { RawJobItem } from '../normalize.js';

export interface GreenhouseClient {
  /** Fetch a board's jobs (slug is the company board id). */
  fetchBoard(slug: string): Promise<RawJobItem[]>;
}

type GhJob = {
  id?: number;
  title?: string;
  absolute_url?: string;
  updated_at?: string;
  location?: { name?: string };
  content?: string; // HTML, entity-encoded
  departments?: Array<{ name?: string }>;
};

function htmlToText(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Map Greenhouse's board payload into raw items. Exposed for tests. */
export function parseGreenhouse(json: unknown, slug: string): RawJobItem[] {
  const jobs = (json as { jobs?: GhJob[] } | null)?.jobs;
  if (!Array.isArray(jobs)) return [];
  const items: RawJobItem[] = [];
  for (const j of jobs) {
    if (!j.title || !j.absolute_url) continue;
    const content = typeof j.content === 'string' ? htmlToText(j.content) : undefined;
    items.push({
      externalId: j.id != null ? String(j.id) : undefined,
      title: j.title,
      company: slug,
      location: j.location?.name,
      description: content,
      url: j.absolute_url,
      applyUrl: j.absolute_url,
      tags: (j.departments ?? []).map((d) => d.name).filter((n): n is string => !!n),
      publishedAt: j.updated_at,
    });
  }
  return items;
}

export class HttpGreenhouseClient implements GreenhouseClient {
  async fetchBoard(slug: string): Promise<RawJobItem[]> {
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Greenhouse ${slug} ${res.status} ${res.statusText}: ${body.slice(0, 160)}`);
    }
    const items = parseGreenhouse((await res.json()) as unknown, slug);
    logger.debug('Fetched Greenhouse board', { slug, count: items.length });
    return items;
  }
}

/** Offline fixtures — exercises the collector path without network. */
export class MockGreenhouseClient implements GreenhouseClient {
  fetchBoard(slug: string): Promise<RawJobItem[]> {
    return Promise.resolve(
      parseGreenhouse(
        {
          jobs: [
            {
              id: 101,
              title: 'Senior Frontend Engineer (Angular)',
              absolute_url: `https://boards.greenhouse.io/${slug}/jobs/101`,
              updated_at: new Date(Date.now() - 3600 * 1000 * 6).toISOString(),
              location: { name: 'Cairo, Egypt' },
              content: '&lt;p&gt;Build our web app with &lt;b&gt;Angular&lt;/b&gt; and TypeScript.&lt;/p&gt;',
              departments: [{ name: 'Engineering' }],
            },
            {
              id: 102,
              title: 'Account Executive',
              absolute_url: `https://boards.greenhouse.io/${slug}/jobs/102`,
              updated_at: new Date(Date.now() - 3600 * 1000 * 6).toISOString(),
              location: { name: 'Remote - US' },
              content: '&lt;p&gt;Sales representative role, hit quota.&lt;/p&gt;',
              departments: [{ name: 'Sales' }],
            },
          ],
        },
        slug,
      ),
    );
  }
}
