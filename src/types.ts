/**
 * Core domain types shared across the pipeline.
 *
 * These mirror the data models in the project plan (section 8). They are kept
 * dependency-free so any module can import them without pulling in runtime code.
 */

export type SourceKind = 'reddit' | 'hackernews' | 'google_alert' | 'apify' | 'manual';

export type Language = 'ar' | 'en' | 'unknown';

export type ProductType =
  | 'software'
  | 'saas'
  | 'template'
  | 'service'
  | 'physical_product'
  | 'digital_product'
  | 'local_service'
  | 'content_product';

/** A normalized, source-agnostic candidate ready for filtering/classification. */
export type ProblemCandidate = {
  id: string;
  source: SourceKind;
  sourceUrl: string;
  sourceCreatedAt?: string;
  firstSeenAt: string;

  title: string;
  body?: string;
  snippet?: string;
  commentsSample?: string[];

  subreddit?: string;
  language?: Language;

  /**
   * Source engagement signals, when available. Used later for ranking and the
   * "popular post bypasses the keyword filter" escape hatch. Generic across
   * sources (Reddit upvotes/comments, reviews rating, etc.).
   */
  engagement?: {
    score?: number; // upvotes / rating
    numComments?: number;
    upvoteRatio?: number;
  };

  contentHash: string;
};

/** The strict JSON shape the AI classifier must return (validated with Zod in Phase 1). */
export type ProblemClassification = {
  is_problem: boolean;

  pain_score: number;
  money_signal_score: number;
  urgency_score: number;
  frequency_signal_score: number;
  solo_feasibility_score: number;
  egypt_fit_score: number;

  target_user: string | null;
  problem_summary: string | null;
  current_bad_solution: string | null;
  possible_offer: string | null;
  product_type: ProductType[];

  manual_mvp: string | null;
  next_action: string | null;
  reject_reason: string | null;

  /**
   * A short quote copied (or tightly grounded) from the provided post/comment
   * text that supports the problem. Required for any accepted problem
   * (is_problem === true) — the agent must never invent evidence.
   */
  evidence_quote: string | null;
};

/** Lifecycle of a human-reviewed finding. */
export type FindingStatus = 'new' | 'saved' | 'rejected' | 'needs_interview' | 'tested' | 'dead';

/** What kind of run produced a batch of work. */
export type RunType = 'daily' | 'weekly' | 'manual';

/** Report categories persisted before sending to Telegram. */
export type ReportType = 'daily' | 'weekly';
