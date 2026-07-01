/**
 * Shared text helpers: language detection, content hashing, snippets.
 */
import { createHash } from 'node:crypto';
import type { Language } from '../types.js';

const ARABIC_RE = /[؀-ۿݐ-ݿ]/;
const LATIN_RE = /[A-Za-z]/;

/** Very small heuristic language detector (ar / en / unknown). */
export function detectLanguage(text: string): Language {
  if (ARABIC_RE.test(text)) return 'ar';
  if (LATIN_RE.test(text)) return 'en';
  return 'unknown';
}

/** Collapse whitespace and lowercase — used for hashing/normalization. */
export function normalizeForHash(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Stable dedup hash. Per the plan: source + normalized title + normalized URL.
 */
export function makeContentHash(source: string, title: string, url: string): string {
  const basis = `${source}|${normalizeForHash(title)}|${normalizeForHash(url)}`;
  return createHash('sha256').update(basis).digest('hex');
}

/** Build a short snippet from a body. */
export function makeSnippet(body: string | undefined, max = 240): string | undefined {
  if (!body) return undefined;
  const clean = body.replace(/\s+/g, ' ').trim();
  if (clean === '') return undefined;
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function normalizeForGrounding(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”«»"'’`]/g, '')
    .replace(/[…]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Is `quote` actually present in `sourceText`? Accepts verbatim quotes and near-
 * verbatim ones (quotes the model lightly trimmed/extended). Heavily paraphrased
 * quotes are treated as NOT grounded, so the pipeline downgrades them.
 */
export function isQuoteGrounded(quote: string, sourceText: string): boolean {
  const q = normalizeForGrounding(quote);
  const src = normalizeForGrounding(sourceText);
  if (q.length === 0 || src.length === 0) return false;
  if (src.includes(q)) return true;
  // Allow partial grounding: any ~20-char window of the quote present in source.
  const WINDOW = 20;
  if (q.length <= WINDOW) return false;
  for (let i = 0; i + WINDOW <= q.length; i += 5) {
    if (src.includes(q.slice(i, i + WINDOW))) return true;
  }
  return false;
}
