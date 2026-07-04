/**
 * Manual import.
 *
 * Some job leads live outside any API: a LinkedIn post, a Telegram channel
 * message, a WhatsApp forward. This module turns pasted raw text into normalized
 * JobPostings and runs them through the SAME persist → match → score path as the
 * automated sources — no external credentials required (falls back to the mock
 * matcher when no AI key is set).
 */
import type { AppConfig } from '../../config/loadConfig.js';
import type { JobMatcher } from '../../ai/JobMatcher.js';
import type { Repository } from '../../storage/repository.js';
import type { ProfilePreferences } from '../../profile/profileService.js';
import { matchJobs } from '../../pipeline/match.js';
import { toJobPosting } from '../normalize.js';
import type { JobPosting } from '../../types.js';

export type ManualSourceType = 'linkedin' | 'telegram' | 'facebook' | 'referral' | 'other';

export const MANUAL_SOURCE_TYPES: Array<{ value: ManualSourceType; label: string }> = [
  { value: 'linkedin', label: 'LinkedIn post' },
  { value: 'telegram', label: 'Telegram channel' },
  { value: 'facebook', label: 'Facebook group' },
  { value: 'referral', label: 'Referral / word of mouth' },
  { value: 'other', label: 'Other' },
];

export type ManualImportInput = {
  sourceType: ManualSourceType;
  url?: string;
  rawText: string;
  company?: string;
  /** Split the pasted text into one posting per blank-line-separated block. */
  splitEntries?: boolean;
};

export type ManualImportResult = {
  parsed: number;
  inserted: number;
  skippedDuplicates: number;
  matched: number;
  matchErrors: number;
  reportable: number;
  jobIds: string[];
};

const URL_RE = /(https?:\/\/[^\s)]+)/i;

function firstUrl(s: string): string | undefined {
  return s.match(URL_RE)?.[1];
}

function deriveTitle(block: string): string {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const titleLine = lines.find((l) => !/^https?:\/\//i.test(l)) ?? lines[0] ?? block;
  return titleLine.slice(0, 200);
}

/** Pure: turn the form input into normalized postings (no DB, no AI). */
export function buildManualJobs(input: ManualImportInput): JobPosting[] {
  const split = input.splitEntries !== false;
  const blocks = (split ? input.rawText.split(/\n\s*\n+/) : [input.rawText])
    .map((b) => b.trim())
    .filter((b) => b.length > 0);

  const jobs: JobPosting[] = [];
  for (const block of blocks) {
    const title = deriveTitle(block);
    const url = (input.url ?? '').trim() || firstUrl(block) || `manual:${input.sourceType}`;
    const job = toJobPosting('manual', {
      title,
      url,
      company: input.company,
      description: block,
    });
    if (job) jobs.push(job);
  }
  return jobs;
}

export async function runManualImport(
  input: ManualImportInput,
  deps: {
    repo: Repository;
    matcher: JobMatcher;
    config: AppConfig;
    cvText: string;
    preferences: ProfilePreferences;
  },
): Promise<ManualImportResult> {
  const jobs = buildManualJobs(input);

  if (jobs.length === 0) {
    return {
      parsed: 0,
      inserted: 0,
      skippedDuplicates: 0,
      matched: 0,
      matchErrors: 0,
      reportable: 0,
      jobIds: [],
    };
  }

  const { inserted, skipped } = deps.repo.insertJobs(jobs);

  // Match only the items we just inserted (duplicates keep their old ids and are
  // left untouched). This avoids re-processing the wider backlog.
  const newIds = new Set(jobs.map((j) => j.id));
  const pending = deps.repo.getUnmatchedJobs().filter((j) => newIds.has(j.id));
  const { matched, matchErrors, findings } = await matchJobs(pending, {
    repo: deps.repo,
    matcher: deps.matcher,
    config: deps.config,
    cvText: deps.cvText,
    preferences: deps.preferences,
  });

  return {
    parsed: jobs.length,
    inserted,
    skippedDuplicates: skipped,
    matched,
    matchErrors,
    reportable: findings.length,
    jobIds: jobs.map((j) => j.id),
  };
}
