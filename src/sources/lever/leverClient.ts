/**
 * Lever public job-board access (no credentials).
 *
 * Endpoint: https://api.lever.co/v0/postings/{slug}?mode=json
 * Behind a small interface so the collector can run against the real API
 * (HttpLeverClient) or bundled fixtures (MockLeverClient).
 */
import { logger } from '../../util/logger.js';
import type { RawJobItem } from '../normalize.js';

export interface LeverClient {
  fetchBoard(slug: string): Promise<RawJobItem[]>;
}

type LeverPosting = {
  id?: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  descriptionPlain?: string;
  description?: string;
  createdAt?: number;
  categories?: { location?: string; team?: string; commitment?: string };
};

/** Map Lever's postings payload into raw items. Exposed for tests. */
export function parseLever(json: unknown, slug: string): RawJobItem[] {
  if (!Array.isArray(json)) return [];
  const items: RawJobItem[] = [];
  for (const raw of json as LeverPosting[]) {
    const url = raw.hostedUrl ?? raw.applyUrl;
    if (!raw.text || !url) continue;
    const tags = [raw.categories?.team, raw.categories?.commitment].filter(
      (t): t is string => !!t,
    );
    items.push({
      externalId: raw.id,
      title: raw.text,
      company: slug,
      location: raw.categories?.location,
      description: raw.descriptionPlain ?? raw.description,
      url,
      applyUrl: raw.applyUrl,
      tags: tags.length > 0 ? tags : undefined,
      publishedAt:
        typeof raw.createdAt === 'number' ? new Date(raw.createdAt).toISOString() : undefined,
    });
  }
  return items;
}

export class HttpLeverClient implements LeverClient {
  async fetchBoard(slug: string): Promise<RawJobItem[]> {
    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Lever ${slug} ${res.status} ${res.statusText}: ${body.slice(0, 160)}`);
    }
    const items = parseLever((await res.json()) as unknown, slug);
    logger.debug('Fetched Lever board', { slug, count: items.length });
    return items;
  }
}

/** Offline fixtures — exercises the collector path without network. */
export class MockLeverClient implements LeverClient {
  fetchBoard(slug: string): Promise<RawJobItem[]> {
    return Promise.resolve(
      parseLever(
        [
          {
            id: 'lev1',
            text: 'Angular Engineer',
            hostedUrl: `https://jobs.lever.co/${slug}/lev1`,
            applyUrl: `https://jobs.lever.co/${slug}/lev1/apply`,
            descriptionPlain: 'Frontend role using Angular and TypeScript, remote friendly.',
            createdAt: Date.now() - 3600 * 1000 * 4,
            categories: { location: 'Dubai, UAE', team: 'Engineering', commitment: 'Full-time' },
          },
        ],
        slug,
      ),
    );
  }
}
