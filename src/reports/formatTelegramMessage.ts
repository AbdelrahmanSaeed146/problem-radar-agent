/**
 * Telegram report formatting (plain text) — daily "Top N job matches".
 */
import type { GeoTier, JobMatch, JobPosting } from '../types.js';

export type DailyFinding = {
  job: JobPosting;
  match: JobMatch;
  finalScore: number;
  geoTier: GeoTier;
};

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function dailyTitle(tz: string): string {
  return `Job Matches — ${todayInTz(tz)}`;
}

const TIER_BADGE: Record<GeoTier, string> = {
  1: 'T1 Egypt',
  2: 'T2 Gulf/MENA',
  3: 'T3 Intl/Remote',
};

export function formatFinding(index: number, f: DailyFinding): string {
  const { job, match } = f;
  const company = job.company ? ` @ ${job.company}` : '';
  const loc = job.location ?? 'location n/a';
  const why = match.reasons[0] ?? '—';
  const applyUrl = match.apply_url ?? job.applyUrl ?? job.sourceUrl;
  const lines = [
    `${index}) ${Math.round(f.finalScore)}% · ${job.title || '(untitled role)'}${company}`,
    `${loc} · ${match.work_mode} · [${TIER_BADGE[f.geoTier]}]`,
    `Why: ${why}`,
  ];
  if (match.red_flags.length > 0) lines.push(`Flags: ${match.red_flags.join('; ')}`);
  lines.push(`Apply: ${applyUrl}`);
  return lines.join('\n');
}

export function formatDailyReport(title: string, findings: DailyFinding[]): string {
  if (findings.length === 0) {
    return `${title}\n\nNo strong job matches today.`;
  }
  const blocks = findings.map((f, i) => formatFinding(i + 1, f));
  return `${title}\n\n${blocks.join('\n\n')}`;
}
