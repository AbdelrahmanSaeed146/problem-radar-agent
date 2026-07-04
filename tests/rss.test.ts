import { describe, it, expect } from 'vitest';
import { parseJsonFeed, parseRssXml, MockRssClient } from '../src/sources/rss/rssClient.js';
import { RssCollector } from '../src/sources/rss/rssCollector.js';
import { parseGreenhouse } from '../src/sources/greenhouse/greenhouseClient.js';
import { parseLever } from '../src/sources/lever/leverClient.js';
import { detectWorkMode, toJobPosting } from '../src/sources/normalize.js';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';

function cfg() {
  resetConfigCache();
  return loadConfig();
}

/** Real config but with exactly one json + one rss feed, so counts are deterministic. */
function twoFeedConfig() {
  const base = cfg();
  return {
    ...base,
    sources: {
      ...base.sources,
      rss: {
        enabled: true,
        feeds: [
          { name: 'remoteok', type: 'json' as const, url: 'https://remoteok.com/api', tags: ['remote'] },
          { name: 'wwr', type: 'rss' as const, url: 'https://example.com/feed.rss', tags: [] },
        ],
      },
    },
  };
}

// ---- fixtures ---------------------------------------------------------------

const REMOTEOK_FIXTURE = [
  { legal: 'API terms: link back to RemoteOK.' }, // metadata row (real shape)
  {
    id: '123',
    position: 'Senior Angular Engineer',
    company: 'Acme Remote',
    location: 'Worldwide',
    tags: ['angular', 'typescript'],
    description: 'Build SPAs with Angular.',
    url: 'https://remoteok.com/remote-jobs/123',
    apply_url: 'https://remoteok.com/remote-jobs/123/apply',
    salary: '$60k–$90k',
    date: '2026-07-03T10:00:00.000Z',
  },
  { id: '124', position: '', url: '' }, // unusable row
];

const WWR_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>We Work Remotely</title>
  <item>
    <title><![CDATA[Instabug: Frontend Engineer (Angular)]]></title>
    <link>https://weworkremotely.com/remote-jobs/instabug-frontend</link>
    <region><![CDATA[Anywhere in the World]]></region>
    <category>front-end-programming</category>
    <description><![CDATA[<p>Work on our <b>Angular</b> dashboard. Fully remote.</p>]]></description>
    <pubDate>Thu, 02 Jul 2026 09:00:00 +0000</pubDate>
  </item>
  <item>
    <title>Broken item with no link</title>
  </item>
</channel></rss>`;

const ASHBY_FIXTURE = {
  jobs: [
    {
      id: 'ash1',
      title: 'Software Engineer, Frontend',
      location: 'Remote - EMEA',
      jobUrl: 'https://jobs.ashbyhq.com/notion/ash1',
      applyUrl: 'https://jobs.ashbyhq.com/notion/ash1/apply',
      publishedAt: '2026-07-01T00:00:00.000Z',
    },
  ],
};

// ---- parser tests -----------------------------------------------------------

describe('parseJsonFeed (RemoteOK-style)', () => {
  it('skips metadata/unusable rows and maps job fields', () => {
    const items = parseJsonFeed(REMOTEOK_FIXTURE, 'remoteok');
    expect(items).toHaveLength(1);
    const j = items[0]!;
    expect(j.title).toBe('Senior Angular Engineer');
    expect(j.company).toBe('Acme Remote');
    expect(j.tags).toEqual(['angular', 'typescript']);
    expect(j.applyUrl).toContain('/apply');
    expect(j.salary).toContain('$60k');
    expect(j.publishedAt).toBe('2026-07-03T10:00:00.000Z');
  });

  it('unwraps object payloads with a jobs array (Ashby/Workable style)', () => {
    const items = parseJsonFeed(ASHBY_FIXTURE, 'notion');
    expect(items).toHaveLength(1);
    expect(items[0]!.url).toContain('ashbyhq.com');
    expect(items[0]!.company).toBe('notion'); // feed name fallback
  });

  it('returns empty for junk payloads', () => {
    expect(parseJsonFeed(null)).toEqual([]);
    expect(parseJsonFeed({ nothing: true })).toEqual([]);
    expect(parseJsonFeed('nope')).toEqual([]);
  });
});

describe('parseRssXml (WeWorkRemotely-style)', () => {
  it('parses items, splits "Company: Title", strips HTML and reads region', () => {
    const items = parseRssXml(WWR_FIXTURE);
    expect(items).toHaveLength(1); // broken item dropped
    const j = items[0]!;
    expect(j.company).toBe('Instabug');
    expect(j.title).toBe('Frontend Engineer (Angular)');
    expect(j.location).toBe('Anywhere in the World');
    expect(j.description).toBe('Work on our Angular dashboard. Fully remote.');
    expect(j.publishedAt).toBe('2026-07-02T09:00:00.000Z');
    expect(j.tags).toEqual(['front-end-programming']);
  });
});

describe('parseGreenhouse / parseLever', () => {
  it('maps Greenhouse board jobs (decoding HTML content)', () => {
    const items = parseGreenhouse(
      {
        jobs: [
          {
            id: 7,
            title: 'Frontend Engineer',
            absolute_url: 'https://boards.greenhouse.io/careem/jobs/7',
            location: { name: 'Cairo, Egypt' },
            content: '&lt;p&gt;Angular &amp; TypeScript&lt;/p&gt;',
            departments: [{ name: 'Engineering' }],
            updated_at: '2026-07-01T00:00:00.000Z',
          },
        ],
      },
      'careem',
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.company).toBe('careem');
    expect(items[0]!.description).toBe('Angular & TypeScript');
    expect(items[0]!.tags).toEqual(['Engineering']);
  });

  it('maps Lever postings', () => {
    const items = parseLever(
      [
        {
          id: 'l1',
          text: 'Angular Engineer',
          hostedUrl: 'https://jobs.lever.co/toptal/l1',
          applyUrl: 'https://jobs.lever.co/toptal/l1/apply',
          descriptionPlain: 'Frontend role.',
          createdAt: 1780000000000,
          categories: { location: 'Remote', team: 'Web' },
        },
      ],
      'toptal',
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.company).toBe('toptal');
    expect(items[0]!.applyUrl).toContain('/apply');
  });
});

describe('normalize.toJobPosting', () => {
  it('builds a stable dedup hash from source+title+url and infers work mode', () => {
    const a = toJobPosting('rss', { title: 'X', url: 'https://x/1', description: 'fully remote' })!;
    const b = toJobPosting('rss', { title: 'X', url: 'https://x/1' })!;
    const c = toJobPosting('rss', { title: 'Y', url: 'https://x/1' })!;
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBe(c.contentHash);
    expect(a.workModeRaw).toBe('remote');
    expect(detectWorkMode('Cairo (hybrid)', '')).toBe('hybrid');
    expect(detectWorkMode(undefined, 'onsite in Riyadh')).toBe('onsite');
  });

  it('rejects items without a title or url', () => {
    expect(toJobPosting('rss', { title: '', url: 'https://x' })).toBeNull();
    expect(toJobPosting('rss', { title: 'X', url: ' ' })).toBeNull();
  });
});

// ---- collector test (fixture client) -----------------------------------------

describe('RssCollector (mock client)', () => {
  it('keeps role-relevant jobs and drops excluded/no-keyword ones', async () => {
    const collector = new RssCollector({ client: new MockRssClient(), enabled: true });
    const res = await collector.collect({
      since: new Date(Date.now() - 48 * 3600 * 1000),
      config: twoFeedConfig(),
      dryRun: false,
    });
    // Mock feeds: 2 json jobs (1 relevant, 1 PHP/sales excluded) + 1 rss job.
    expect(res.collected).toBe(3);
    expect(res.kept).toBe(2);
    expect(res.candidates.every((c) => c.source === 'rss')).toBe(true);
    const titles = res.candidates.map((c) => c.title);
    expect(titles).toContain('Senior Angular Developer');
    expect(titles.some((t) => t.includes('PHP'))).toBe(false);
  });

  it('returns empty on dry-run without fetching', async () => {
    const collector = new RssCollector({ client: new MockRssClient(), enabled: true });
    const res = await collector.collect({ since: new Date(0), config: cfg(), dryRun: true });
    expect(res.candidates).toHaveLength(0);
    expect(res.costNote).toBe('dry-run');
  });

  it('fails clearly when no client is configured', async () => {
    const collector = new RssCollector({ enabled: false });
    const res = await collector.collect({ since: new Date(0), config: cfg(), dryRun: false });
    expect(res.kept).toBe(0);
    expect(res.errors.length).toBeGreaterThan(0);
  });
});
