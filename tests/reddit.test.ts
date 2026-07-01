import { describe, it, expect } from 'vitest';
import { loadConfig, resetConfigCache } from '../src/config/loadConfig.js';
import { evaluateKeywords } from '../src/pipeline/keywordFilter.js';
import { detectLanguage, makeContentHash } from '../src/util/text.js';
import { MockRedditClient } from '../src/sources/reddit/redditClient.js';
import { RedditCollector } from '../src/sources/reddit/redditCollector.js';

function cfg() {
  resetConfigCache();
  return loadConfig();
}

function mockCollector() {
  return new RedditCollector({
    client: new MockRedditClient(),
    enabled: true,
    maxPostsPerSubreddit: 30,
    maxCommentsPerPost: 5,
    enableComments: true,
  });
}

describe('evaluateKeywords', () => {
  it('keeps text with an include keyword', () => {
    const v = evaluateKeywords('I am struggling with a manual process', cfg());
    expect(v.pass).toBe(true);
    expect(v.includedBy).not.toBeNull();
  });

  it('rejects text with an exclude keyword (even if it also includes)', () => {
    const v = evaluateKeywords('struggling with politics and elections', cfg());
    expect(v.pass).toBe(false);
    expect(v.excludedBy).toBe('politics');
  });

  it('rejects text with no include keyword', () => {
    const v = evaluateKeywords('a lovely sunny day', cfg());
    expect(v.pass).toBe(false);
  });

  it('matches Arabic include keywords', () => {
    const v = evaluateKeywords('بعملها يدوي على ورق', cfg());
    expect(v.pass).toBe(true);
  });
});

describe('text utils', () => {
  it('detects language', () => {
    expect(detectLanguage('hello world')).toBe('en');
    expect(detectLanguage('مرحبا بالعالم')).toBe('ar');
    expect(detectLanguage('12345 !!!')).toBe('unknown');
  });

  it('hashes deterministically and distinctly', () => {
    const a = makeContentHash('reddit', 'Title', 'https://x/1');
    const b = makeContentHash('reddit', 'Title', 'https://x/1');
    const c = makeContentHash('reddit', 'Other', 'https://x/1');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('RedditCollector (mock client)', () => {
  it('filters noise and keeps only valid candidates', async () => {
    const res = await mockCollector().collect({
      since: new Date(Date.now() - 48 * 3600 * 1000),
      config: cfg(),
      dryRun: false,
    });

    // 7 fixture posts in smallbusiness; only the EN problem + AR problem survive.
    expect(res.collected).toBe(7);
    expect(res.kept).toBe(2);
    expect(res.candidates).toHaveLength(2);
    expect(res.errors).toHaveLength(0);
  });

  it('normalizes candidates with engagement, language and comments', async () => {
    const res = await mockCollector().collect({
      since: new Date(Date.now() - 48 * 3600 * 1000),
      config: cfg(),
      dryRun: false,
    });

    const en = res.candidates.find((c) => c.language === 'en');
    const ar = res.candidates.find((c) => c.language === 'ar');
    expect(en).toBeDefined();
    expect(ar).toBeDefined();

    expect(en?.engagement?.score).toBe(120);
    expect(en?.engagement?.numComments).toBe(30);
    expect(en?.commentsSample?.length).toBe(2);
    expect(en?.sourceUrl).toContain('reddit.com');
    expect(en?.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(en?.source).toBe('reddit');
  });

  it('drops the old, excluded, NSFW, stickied and no-keyword posts', async () => {
    const res = await mockCollector().collect({
      since: new Date(Date.now() - 48 * 3600 * 1000),
      config: cfg(),
      dryRun: false,
    });
    const ids = res.candidates.map((c) => c.id);
    expect(ids).toContain('reddit_aaa111');
    expect(ids).toContain('reddit_eee555');
    expect(ids).not.toContain('reddit_bbb222'); // politics (exclude)
    expect(ids).not.toContain('reddit_ccc333'); // no include keyword
    expect(ids).not.toContain('reddit_ddd444'); // too old
    expect(ids).not.toContain('reddit_fff666'); // NSFW
    expect(ids).not.toContain('reddit_ggg777'); // stickied
  });

  it('returns empty on dry-run without fetching', async () => {
    const res = await mockCollector().collect({
      since: new Date(0),
      config: cfg(),
      dryRun: true,
    });
    expect(res.candidates).toHaveLength(0);
    expect(res.costNote).toBe('dry-run');
  });

  it('fails clearly when no client is configured', async () => {
    const collector = new RedditCollector({
      enabled: false,
      maxPostsPerSubreddit: 30,
      maxCommentsPerPost: 5,
      enableComments: true,
    });
    const res = await collector.collect({
      since: new Date(0),
      config: cfg(),
      dryRun: false,
    });
    expect(res.kept).toBe(0);
    expect(res.errors.length).toBeGreaterThan(0);
  });
});
