/**
 * Keyword include/exclude filtering — runs BEFORE any AI call to cut noise.
 *
 * Shared by collectors (source-local filtering) and, later, the pipeline.
 * A candidate passes when it matches at least one include keyword AND matches no
 * exclude keyword.
 */
import type { AppConfig } from '../config/loadConfig.js';

export type KeywordVerdict = {
  /** Final decision: keep this text or not. */
  pass: boolean;
  /** The include keyword that matched (if any). */
  includedBy: string | null;
  /** The exclude keyword that matched (if any) — causes rejection. */
  excludedBy: string | null;
};

/** Return the first needle found in the (already lowercased) haystack. */
function firstMatch(haystackLower: string, needles: string[]): string | null {
  for (const needle of needles) {
    const n = needle.trim().toLowerCase();
    if (n !== '' && haystackLower.includes(n)) return needle;
  }
  return null;
}

/** All include keywords (Arabic + English) from config. */
export function includeKeywords(config: AppConfig): string[] {
  return [...config.keywords.include.ar, ...config.keywords.include.en];
}

/** All exclude keywords from config. */
export function excludeKeywords(config: AppConfig): string[] {
  return config.exclude.exclude;
}

/** Evaluate a piece of text against the include/exclude keyword lists. */
export function evaluateKeywords(text: string, config: AppConfig): KeywordVerdict {
  const hay = text.toLowerCase();
  const excludedBy = firstMatch(hay, excludeKeywords(config));
  if (excludedBy !== null) {
    return { pass: false, includedBy: null, excludedBy };
  }
  const includedBy = firstMatch(hay, includeKeywords(config));
  return { pass: includedBy !== null, includedBy, excludedBy: null };
}
