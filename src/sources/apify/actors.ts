/**
 * Apify actor registry — one entry per supported job-board adapter, all PAID and
 * OFF by default (spend-guarded via ENABLE_APIFY + per-actor flags).
 *
 * Each actor has a DISTINCT input builder plus a normalizer that maps its
 * dataset items to JobPosting. Actor ids and per-actor params come from
 * config/apify.json so they can be tuned without code changes. `buildInput`
 * reports readiness so the UI shows a clear "missing configuration" message
 * instead of running a mis-configured actor.
 *
 * NOTE: real actor output shapes vary between actors/versions; the normalizer
 * is intentionally tolerant (it probes several common field names).
 */
import type { ApifyActorsConfig } from '../../config/loadConfig.js';
import { toJobPosting, type RawJobItem } from '../normalize.js';
import type { JobPosting } from '../../types.js';

export type ApifyActorKey = 'linkedin_jobs' | 'wuzzuf' | 'bayt' | 'indeed';

export type ApifyEnvFlag =
  | 'ENABLE_APIFY_LINKEDIN'
  | 'ENABLE_APIFY_WUZZUF'
  | 'ENABLE_APIFY_BAYT'
  | 'ENABLE_APIFY_INDEED';

export type BuiltInput = {
  actorId: string;
  input: unknown;
  maxItems: number;
  ready: boolean;
  reason?: string;
};

export type ApifyActorDef = {
  key: ApifyActorKey;
  /** Source name used in the DB + Sources page, e.g. 'apify_linkedin'. */
  sourceName: string;
  label: string;
  flag: ApifyEnvFlag;
  defaultActorId: string;
  buildInput(cfg: Record<string, unknown>): BuiltInput;
  normalize(items: unknown[], sourceName: string): JobPosting[];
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

/** Shared, tolerant item→posting mapping used by all job actors. */
function mapItems(items: unknown[], _sourceName: string): JobPosting[] {
  const out: JobPosting[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const title = pick(obj, ['title', 'position', 'jobTitle', 'name']);
    const url = pick(obj, ['url', 'link', 'jobUrl', 'applyUrl', 'apply_url']);
    if (!title || !url) continue;
    const item: RawJobItem = {
      title,
      url,
      company: pick(obj, ['company', 'companyName', 'employer', 'company_name']),
      location: pick(obj, ['location', 'place', 'city', 'jobLocation']),
      description: pick(obj, ['description', 'descriptionText', 'summary', 'jobDescription']),
      applyUrl: pick(obj, ['applyUrl', 'apply_url', 'applicationUrl']),
      salary: pick(obj, ['salary', 'salaryInfo', 'salary_range']),
      publishedAt: pick(obj, ['postedAt', 'publishedAt', 'date', 'listedAt']),
    };
    const job = toJobPosting('apify', item);
    if (job) out.push(job);
  }
  return out;
}

export const APIFY_ACTORS: ApifyActorDef[] = [
  {
    key: 'linkedin_jobs',
    sourceName: 'apify_linkedin',
    label: 'Apify · LinkedIn Jobs',
    flag: 'ENABLE_APIFY_LINKEDIN',
    defaultActorId: 'bebity/linkedin-jobs-scraper',
    buildInput(cfg) {
      const queries = asStrArray(cfg.queries);
      const maxItems = asNum(cfg.maxItems, 40);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems,
        ready: queries.length > 0,
        reason:
          queries.length === 0
            ? 'Add search queries to config/apify.json → linkedin_jobs.queries'
            : undefined,
        input: {
          title: queries.join(' OR '),
          location: asStr(cfg.location, 'Egypt'),
          rows: maxItems,
        },
      };
    },
    normalize: mapItems,
  },
  {
    key: 'wuzzuf',
    sourceName: 'apify_wuzzuf',
    label: 'Apify · Wuzzuf (Egypt)',
    flag: 'ENABLE_APIFY_WUZZUF',
    defaultActorId: 'shahidirfan/wuzzuf-jobs-scraper',
    buildInput(cfg) {
      const queries = asStrArray(cfg.queries);
      const maxItems = asNum(cfg.maxItems, 40);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems,
        ready: queries.length > 0,
        reason:
          queries.length === 0
            ? 'Add search queries to config/apify.json → wuzzuf.queries'
            : undefined,
        input: { queries, maxItems },
      };
    },
    normalize: mapItems,
  },
  {
    key: 'bayt',
    sourceName: 'apify_bayt',
    label: 'Apify · Bayt (Gulf/MENA)',
    flag: 'ENABLE_APIFY_BAYT',
    defaultActorId: 'blackfalcondata/bayt-scraper',
    buildInput(cfg) {
      const queries = asStrArray(cfg.queries);
      const maxItems = asNum(cfg.maxItems, 40);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems,
        ready: queries.length > 0,
        reason:
          queries.length === 0
            ? 'Add search queries to config/apify.json → bayt.queries'
            : undefined,
        input: { queries, maxItems },
      };
    },
    normalize: mapItems,
  },
  {
    key: 'indeed',
    sourceName: 'apify_indeed',
    label: 'Apify · Indeed (eg.indeed.com)',
    flag: 'ENABLE_APIFY_INDEED',
    defaultActorId: 'misceres/indeed-scraper',
    buildInput(cfg) {
      const queries = asStrArray(cfg.queries);
      const maxItems = asNum(cfg.maxItems, 40);
      return {
        actorId: asStr(cfg.actorId, this.defaultActorId),
        maxItems,
        ready: queries.length > 0,
        reason:
          queries.length === 0
            ? 'Add search queries to config/apify.json → indeed.queries'
            : undefined,
        // Country-scoped to Egypt — avoids the global-Indeed India-spam trap.
        input: { position: queries.join(' '), country: asStr(cfg.country, 'EG'), maxItems },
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
