/**
 * Geo-tier ladder — done in CODE (config-driven), not left to the AI.
 *
 * tier1 = Egypt, tier2 = Gulf/MENA, tier3 = international/remote (default).
 * The country/city needle lists and per-tier weights live in config/scoring.json
 * so the ladder can be tuned without touching code.
 */
import type { Scoring } from '../config/loadConfig.js';
import type { GeoTier, JobPosting } from '../types.js';

function matchesTier(loc: string, needles: string[]): boolean {
  return needles.some((c) => c.trim() !== '' && loc.includes(c.toLowerCase()));
}

/** Map a location string to a tier using the config country lists. */
export function resolveGeoTier(location: string | undefined, scoring: Scoring): GeoTier {
  const loc = (location ?? '').toLowerCase();
  if (loc.trim() === '') return 3;
  if (matchesTier(loc, scoring.tiers.tier1.countries)) return 1;
  if (matchesTier(loc, scoring.tiers.tier2.countries)) return 2;
  return 3;
}

export function tierWeight(tier: GeoTier, scoring: Scoring): number {
  return scoring.tiers[`tier${tier}` as `tier${GeoTier}`].weight;
}

/** Keyword boost from the posting text (Arabic/Egyptian + role/tech terms). */
export function boostFor(job: JobPosting, scoring: Scoring): number {
  const hay = [job.title, job.company ?? '', job.description ?? '', ...(job.tags ?? [])]
    .join(' ')
    .toLowerCase();
  const hits = scoring.boostKeywords.filter(
    (k) => k.trim() !== '' && hay.includes(k.toLowerCase()),
  ).length;
  return Math.min(scoring.maxBoost, hits * scoring.boostPerKeyword);
}
