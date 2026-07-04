/**
 * Provider-agnostic AI job-matcher contract.
 *
 * Given the user's CV text + preferences + a job posting, a matcher returns a
 * strict `JobMatch` verdict. Implementations must be model-agnostic (any
 * OpenAI-compatible endpoint) and never throw for a single bad posting when
 * called via `safeMatch`.
 */
import type { JobMatch, JobPosting } from '../types.js';
import type { ProfilePreferences } from '../profile/profileService.js';

export type MatchInput = {
  cvText: string;
  preferences: ProfilePreferences;
  job: JobPosting;
};

export interface JobMatcher {
  /** Stable provider id, stored alongside results (e.g. 'nararouter', 'mock'). */
  readonly provider: string;
  /** Model id, stored alongside results. */
  readonly model: string;
  /** Match a single posting. Throws on hard failure (see MatchError). */
  matchJob(input: MatchInput): Promise<JobMatch>;
}

/** Raised when the matcher cannot produce a valid match. */
export class MatchError extends Error {
  constructor(
    message: string,
    readonly options?: { cause?: unknown },
  ) {
    super(message);
    this.name = 'MatchError';
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export type SafeMatchResult = { ok: true; match: JobMatch } | { ok: false; error: string };

/**
 * Never-throwing wrapper. A single failed posting must never block a whole run,
 * so the pipeline uses this instead of calling matchJob directly.
 */
export async function safeMatch(
  matcher: JobMatcher,
  input: MatchInput,
): Promise<SafeMatchResult> {
  try {
    const match = await matcher.matchJob(input);
    return { ok: true, match };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
