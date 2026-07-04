/**
 * Final scoring + report gating — done in CODE, not by the AI.
 *
 * Final rank = match_score weighted by geo-tier weight, plus a bounded keyword
 * boost. The authoritative tier comes from the job location (config lists); if
 * the location doesn't resolve to Egypt/Gulf, we trust the AI's tier when it
 * claims tier 1/2, otherwise default to tier 3.
 */
import type { Scoring } from '../config/loadConfig.js';
import type { GeoTier, JobMatch, JobPosting } from '../types.js';
import { boostFor, resolveGeoTier, tierWeight } from './geo.js';

/** The tier used for ranking: code-resolved location wins; AI tier is a fallback. */
export function effectiveGeoTier(job: JobPosting, match: JobMatch, scoring: Scoring): GeoTier {
  const resolved = resolveGeoTier(job.location, scoring);
  if (resolved !== 3) return resolved;
  return match.geo_tier === 1 || match.geo_tier === 2 ? match.geo_tier : 3;
}

export type ScoreResult = { finalScore: number; geoTier: GeoTier };

/** Weighted final score (0–100) + the tier it was computed with. */
export function computeFinalScore(
  job: JobPosting,
  match: JobMatch,
  scoring: Scoring,
): ScoreResult {
  const geoTier = effectiveGeoTier(job, match, scoring);
  const weight = tierWeight(geoTier, scoring);
  const boost = boostFor(job, scoring);
  const raw = Math.min(100, match.match_score * weight + boost);
  return { finalScore: Math.round(raw * 100) / 100, geoTier };
}

/** Whether a match qualifies for the Telegram report. */
export function passesReportThreshold(finalScore: number, scoring: Scoring): boolean {
  return finalScore >= scoring.minMatchScoreForReport;
}
