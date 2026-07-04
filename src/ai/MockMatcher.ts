/**
 * Offline, deterministic matcher for development and tests.
 *
 * No network. It scores fit from keyword overlap between the posting and the
 * seeker's target roles/seniority, infers work_mode and geo_tier from the
 * posting text, and lists honest reasons/red_flags. Good enough to exercise the
 * full pipeline without an API key.
 */
import type { JobMatcher, MatchInput } from './JobMatcher.js';
import type { GeoTier, JobMatch, WorkMode } from '../types.js';

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
}

function detectWorkMode(hay: string, parsed: WorkMode | undefined): WorkMode {
  if (parsed && parsed !== 'unknown') return parsed;
  if (hay.includes('hybrid')) return 'hybrid';
  if (hay.includes('remote')) return 'remote';
  if (hay.includes('on-site') || hay.includes('onsite') || hay.includes('in office')) return 'onsite';
  return 'unknown';
}

const TIER1 = ['egypt', 'cairo', 'giza', 'alexandria', 'مصر', 'القاهرة'];
const TIER2 = [
  'saudi', 'ksa', 'riyadh', 'jeddah', 'uae', 'dubai', 'abu dhabi', 'qatar', 'doha',
  'kuwait', 'bahrain', 'oman', 'jordan', 'amman', 'السعودية', 'الإمارات', 'قطر',
];

function detectTier(location: string | undefined): GeoTier {
  const loc = (location ?? '').toLowerCase();
  if (TIER1.some((c) => loc.includes(c))) return 1;
  if (TIER2.some((c) => loc.includes(c))) return 2;
  return 3;
}

export class MockMatcher implements JobMatcher {
  readonly provider = 'mock';
  readonly model = 'mock';

  matchJob(input: MatchInput): Promise<JobMatch> {
    const { job, preferences } = input;
    const hay = [job.title, job.description ?? '', ...(job.tags ?? [])].join(' ').toLowerCase();

    const roleTokens = [...new Set(tokenize(preferences.targetRoles.join(' ')))];
    const hitTokens = roleTokens.filter((tk) => hay.includes(tk));
    const seniorityHit = preferences.seniority.some((s) => hay.includes(s.toLowerCase()));

    const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
    const match_score = clamp(25 + hitTokens.length * 12 + (seniorityHit ? 8 : 0));

    const work_mode = detectWorkMode(hay, job.workModeRaw);
    const geo_tier = detectTier(job.location);

    const reasons: string[] = [];
    if (hitTokens.length > 0) reasons.push(`Matches target-role keywords: ${hitTokens.join(', ')}.`);
    if (seniorityHit) reasons.push('Seniority aligns with the posting.');
    if (work_mode !== 'unknown' && preferences.workModes.includes(work_mode)) {
      reasons.push(`Work mode "${work_mode}" is one you accept.`);
    }
    if (reasons.length === 0) reasons.push('Weak keyword overlap with your target roles.');

    const red_flags: string[] = [];
    if (hitTokens.length === 0) red_flags.push('No target-role keyword found in the posting.');
    if (work_mode !== 'unknown' && !preferences.workModes.includes(work_mode)) {
      red_flags.push(`Work mode "${work_mode}" is not in your accepted list.`);
    }

    return Promise.resolve({
      match_score,
      geo_tier,
      work_mode,
      reasons,
      red_flags,
      apply_url: job.applyUrl ?? job.sourceUrl,
    });
  }
}
