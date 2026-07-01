/**
 * Hacker News access via the free Algolia search API (no auth, no credentials).
 *
 * Docs: https://hn.algolia.com/api  — `search_by_date` returns newest first.
 * Behind a small interface so the collector can run against the real API
 * (HnHttpClient) or bundled fixtures (MockHnClient).
 */
import { logger } from '../../util/logger.js';

export type HnHit = {
  objectID: string;
  title: string | null;
  story_text: string | null;
  comment_text: string | null;
  url: string | null;
  author: string | null;
  points: number | null;
  num_comments: number | null;
  created_at_i: number; // unix seconds
};

export interface HnClient {
  /** Search HN by query, newest first. Returns raw hits. */
  search(query: string, limit: number): Promise<HnHit[]>;
}

const API = 'https://hn.algolia.com/api/v1/search_by_date';

export class HnHttpClient implements HnClient {
  async search(query: string, limit: number): Promise<HnHit[]> {
    const url = `${API}?query=${encodeURIComponent(query)}&tags=(story,comment)&hitsPerPage=${limit}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HN Algolia ${res.status} ${res.statusText}: ${body.slice(0, 160)}`);
    }
    const json = (await res.json()) as { hits?: HnHit[] };
    const hits = json.hits ?? [];
    logger.debug('HN search', { query, count: hits.length });
    return hits;
  }
}

/** Offline fixtures — exercises the collector path without network. */
export class MockHnClient implements HnClient {
  private readonly now = Math.floor(Date.now() / 1000);

  search(_query: string, limit: number): Promise<HnHit[]> {
    const hits: HnHit[] = [
      {
        objectID: 'hn1',
        title: 'Ask HN: how do you manage invoicing as a freelancer?',
        story_text:
          'I waste hours every month chasing payments in a spreadsheet. There has to be a better workflow.',
        comment_text: null,
        url: null,
        author: 'alice',
        points: 142,
        num_comments: 73,
        created_at_i: this.now - 3600 * 5,
      },
      {
        objectID: 'hn2',
        title: 'Show HN: my weekend project',
        story_text: 'Just sharing something fun I built. No real problem here.',
        comment_text: null,
        url: 'https://example.com/project',
        author: 'bob',
        points: 8,
        num_comments: 2,
        created_at_i: this.now - 3600 * 10,
      },
      {
        objectID: 'hn3',
        title: null,
        story_text: null,
        comment_text:
          'We struggle with documentation drift — the manual process of keeping docs in sync is painful and expensive.',
        url: null,
        author: 'carol',
        points: null,
        num_comments: null,
        created_at_i: this.now - 3600 * 2,
      },
    ];
    return Promise.resolve(hits.slice(0, limit));
  }
}
