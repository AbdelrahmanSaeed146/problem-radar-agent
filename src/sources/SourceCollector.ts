/**
 * The common seam every source plugs into.
 *
 * Collectors are deliberately THIN: they fetch + normalize into ProblemCandidate
 * and apply source-local noise filtering. They do NOT classify (AI), do NOT write
 * to the DB, and do NOT build reports — those stay centralized in later phases.
 */
import type { AppConfig } from '../config/loadConfig.js';
import type { ProblemCandidate, SourceKind } from '../types.js';

export type SourceCollectInput = {
  /** Only keep items created at/after this instant (daily window). */
  since: Date;
  /** Loaded + validated config (keywords, sources, limits). */
  config: AppConfig;
  /** When true: do not spend network/credits — log intent and return empty. */
  dryRun: boolean;
  /** Optional hard cap on returned candidates (safety). */
  maxItems?: number;
};

export type CollectResult = {
  source: SourceKind;
  candidates: ProblemCandidate[];
  /** Raw items fetched before filtering. */
  collected: number;
  /** Items kept after date/keyword/exclude filtering. */
  kept: number;
  /** Non-fatal errors (per-subreddit / per-item); collection continues. */
  errors: string[];
  /** Human-readable cost/quota note for logs (e.g. 'free', 'apify: ~120'). */
  costNote?: string;
  /** Source-specific run metadata to persist (e.g. Apify actor/run/dataset ids). */
  metadata?: Record<string, unknown>;
};

export interface SourceCollector {
  /** Unique collector id, e.g. 'reddit'. */
  readonly name: string;
  /** Maps to ProblemCandidate.source. */
  readonly source: SourceKind;
  /** Resolved from feature flags + credentials. */
  readonly enabled: boolean;
  /** Rough budgeting class for guardrails. */
  readonly costClass: 'free' | 'quota' | 'paid';
  collect(input: SourceCollectInput): Promise<CollectResult>;
}
