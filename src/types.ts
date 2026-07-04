/**
 * Core domain types shared across the pipeline (job-hunter domain).
 *
 * Kept dependency-free so any module can import them without pulling in runtime
 * code. A `JobPosting` is a normalized, source-agnostic job advert; a `JobMatch`
 * is the AI matcher's verdict for that posting against the user's CV + prefs.
 */

/** Job feeds behind the SourceCollector seam. */
export type SourceKind = 'rss' | 'greenhouse' | 'lever' | 'apify' | 'manual';

export type Language = 'ar' | 'en' | 'unknown';

/** How the role is worked. All are selectable in the profile. */
export type WorkMode = 'remote' | 'onsite' | 'hybrid' | 'unknown';

/** Geo ladder: 1 = Egypt, 2 = Gulf/MENA, 3 = international / remote. */
export type GeoTier = 1 | 2 | 3;

/** A normalized, source-agnostic job posting ready for filtering/matching. */
export type JobPosting = {
  id: string;
  source: SourceKind;
  sourceUrl: string;
  /** Direct apply link when the source exposes one (else falls back to sourceUrl). */
  applyUrl?: string;
  sourceCreatedAt?: string;
  firstSeenAt: string;

  title: string;
  company?: string;
  location?: string;
  /** Work mode as parsed from the posting text (before the AI's own judgement). */
  workModeRaw?: WorkMode;
  description?: string;
  snippet?: string;
  /** Skills/tags advertised by the posting. */
  tags?: string[];
  salary?: string;

  language?: Language;

  contentHash: string;
};

/**
 * The strict JSON shape the AI matcher must return (validated with Zod).
 * Mirrors the conversion spec exactly: match_score, geo_tier, work_mode,
 * reasons[], red_flags[], apply_url.
 */
export type JobMatch = {
  /** 0–100 fit between the CV/prefs and the posting. */
  match_score: number;
  geo_tier: GeoTier;
  work_mode: WorkMode;
  /** Short, grounded reasons the role fits (first one doubles as the "why" line). */
  reasons: string[];
  /** Concerns/mismatches (e.g. seniority gap, no remote, sponsorship missing). */
  red_flags: string[];
  /** Best apply URL the model could identify (may echo the posting URL). */
  apply_url: string | null;
};

/** Lifecycle of a human-reviewed job match. */
export type FindingStatus = 'new' | 'saved' | 'applied' | 'interviewing' | 'rejected' | 'dead';

/** What kind of run produced a batch of work. */
export type RunType = 'daily' | 'weekly' | 'manual';

/** Report categories persisted before sending to Telegram. */
export type ReportType = 'daily' | 'weekly';
