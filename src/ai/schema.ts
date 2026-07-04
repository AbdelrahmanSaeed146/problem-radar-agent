/**
 * Strict-but-tolerant validation for AI job-match output.
 *
 * Strategy:
 *  - `extractJsonObject` pulls a JSON object out of the raw model text
 *    (handles ```code fences``` and surrounding prose).
 *  - `RawJobMatchSchema` validates leniently (free models vary: numbers-as-
 *    strings, reasons as a single string, omitted fields).
 *  - `normalize` converts the raw shape into the strict `JobMatch`.
 */
import { z } from 'zod';
import type { GeoTier, JobMatch, WorkMode } from '../types.js';

export const WORK_MODES: readonly WorkMode[] = ['remote', 'onsite', 'hybrid', 'unknown'];

/** Accept an array of strings, a single string, or nothing. */
const stringListish = z.union([z.array(z.string()), z.string()]).nullish();

export const RawJobMatchSchema = z.object({
  match_score: z.coerce.number(),
  geo_tier: z.coerce.number().nullish(),
  work_mode: z.string().nullish(),
  reasons: stringListish,
  red_flags: stringListish,
  apply_url: z.string().nullish(),
});

export type RawJobMatch = z.infer<typeof RawJobMatchSchema>;

function clampScore(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function toGeoTier(n: number | null | undefined): GeoTier {
  const t = Math.round(Number(n));
  if (t === 1 || t === 2 || t === 3) return t;
  return 3; // default: international / remote
}

function toWorkMode(v: string | null | undefined): WorkMode {
  const s = (v ?? '').trim().toLowerCase();
  if (s === 'remote' || s === 'onsite' || s === 'hybrid') return s;
  if (s === 'on-site' || s === 'on site') return 'onsite';
  return 'unknown';
}

function toList(v: string[] | string | null | undefined): string[] {
  if (Array.isArray(v)) return v.map((s) => s.trim()).filter((s) => s !== '');
  if (typeof v === 'string') {
    const s = v.trim();
    return s === '' ? [] : [s];
  }
  return [];
}

function textOrNull(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v.trim();
  return t === '' ? null : t;
}

/** Convert a validated raw object into the strict match type. */
export function normalize(raw: RawJobMatch): JobMatch {
  return {
    match_score: clampScore(raw.match_score),
    geo_tier: toGeoTier(raw.geo_tier),
    work_mode: toWorkMode(raw.work_mode),
    reasons: toList(raw.reasons),
    red_flags: toList(raw.red_flags),
    apply_url: textOrNull(raw.apply_url),
  };
}

/** Extract a JSON object from raw model text. Throws if none is found / invalid. */
export function extractJsonObject(textInput: string): unknown {
  if (!textInput || textInput.trim() === '') {
    throw new Error('Empty model response');
  }
  let s = textInput.trim();

  // Strip a ```json ... ``` or ``` ... ``` fence if present.
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) {
    s = fence[1].trim();
  }

  // Take the outermost { ... } span.
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('No JSON object found in model response');
  }

  return JSON.parse(s.slice(start, end + 1)) as unknown;
}

/**
 * Full pipeline: raw text -> extracted JSON -> validated -> normalized.
 * Throws on invalid JSON or schema mismatch (caller decides whether to retry).
 */
export function parseJobMatch(rawText: string): JobMatch {
  const obj = extractJsonObject(rawText);
  const raw = RawJobMatchSchema.parse(obj);
  return normalize(raw);
}

// Compile-time guarantee that normalize() output matches JobMatch.
type _AssertAssignable = JobMatch extends ReturnType<typeof normalize> ? true : never;
const _assert: _AssertAssignable = true;
void _assert;
