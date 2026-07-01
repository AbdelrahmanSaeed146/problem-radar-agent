/**
 * Strict-but-tolerant validation for AI classification output.
 *
 * Strategy:
 *  - `extractJsonObject` pulls a JSON object out of the raw model text
 *    (handles ```code fences``` and surrounding prose).
 *  - `RawClassificationSchema` validates structure leniently (free models vary:
 *    booleans-as-strings, scores-as-strings, omitted nullable fields).
 *  - `normalize` converts the raw shape into the strict `ProblemClassification`.
 *  - `enforceGrounding` guarantees no ACCEPTED problem lacks an evidence quote.
 */
import { z } from 'zod';
import type { ProblemClassification, ProductType } from '../types.js';

export const PRODUCT_TYPES: readonly ProductType[] = [
  'software',
  'saas',
  'template',
  'service',
  'physical_product',
  'digital_product',
  'local_service',
  'content_product',
];

export const RawClassificationSchema = z.object({
  is_problem: z.union([z.boolean(), z.string()]),
  pain_score: z.coerce.number(),
  money_signal_score: z.coerce.number(),
  urgency_score: z.coerce.number(),
  frequency_signal_score: z.coerce.number(),
  solo_feasibility_score: z.coerce.number(),
  egypt_fit_score: z.coerce.number(),
  target_user: z.string().nullish(),
  problem_summary: z.string().nullish(),
  current_bad_solution: z.string().nullish(),
  possible_offer: z.string().nullish(),
  product_type: z.array(z.string()).nullish(),
  manual_mvp: z.string().nullish(),
  next_action: z.string().nullish(),
  reject_reason: z.string().nullish(),
  evidence_quote: z.string().nullish(),
});

export type RawClassification = z.infer<typeof RawClassificationSchema>;

function clampScore(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(10, Math.round(n)));
}

function text(v: string | null | undefined): string | null {
  if (v == null) return null;
  const trimmed = v.trim();
  return trimmed === '' ? null : trimmed;
}

function isProductType(x: string): x is ProductType {
  return (PRODUCT_TYPES as readonly string[]).includes(x);
}

/** Convert a validated raw object into the strict classification type. */
export function normalize(raw: RawClassification): ProblemClassification {
  const isProblem =
    typeof raw.is_problem === 'string'
      ? raw.is_problem.trim().toLowerCase() === 'true'
      : raw.is_problem;

  return {
    is_problem: isProblem,
    pain_score: clampScore(raw.pain_score),
    money_signal_score: clampScore(raw.money_signal_score),
    urgency_score: clampScore(raw.urgency_score),
    frequency_signal_score: clampScore(raw.frequency_signal_score),
    solo_feasibility_score: clampScore(raw.solo_feasibility_score),
    egypt_fit_score: clampScore(raw.egypt_fit_score),
    target_user: text(raw.target_user),
    problem_summary: text(raw.problem_summary),
    current_bad_solution: text(raw.current_bad_solution),
    possible_offer: text(raw.possible_offer),
    product_type: (raw.product_type ?? []).map((s) => s.trim()).filter(isProductType),
    manual_mvp: text(raw.manual_mvp),
    next_action: text(raw.next_action),
    reject_reason: text(raw.reject_reason),
    evidence_quote: text(raw.evidence_quote),
  };
}

/**
 * Guarantee the grounding rule: an accepted problem MUST have an evidence quote.
 * If the model accepted a problem without grounding it, we DOWNGRADE it to
 * not-a-problem rather than trusting an ungrounded acceptance. We never fabricate
 * a quote to "fix" it.
 */
export function enforceGrounding(c: ProblemClassification): ProblemClassification {
  if (c.is_problem && c.evidence_quote === null) {
    return {
      ...c,
      is_problem: false,
      reject_reason:
        c.reject_reason ?? 'Downgraded: classifier accepted the problem without an evidence quote.',
    };
  }
  return c;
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
 * Full pipeline: raw text -> extracted JSON -> validated -> normalized -> grounded.
 * Throws on invalid JSON or schema mismatch (caller decides whether to retry).
 */
export function parseClassification(rawText: string): ProblemClassification {
  const obj = extractJsonObject(rawText);
  const raw = RawClassificationSchema.parse(obj);
  return enforceGrounding(normalize(raw));
}

// Compile-time guarantee that normalize() output matches ProblemClassification.
type _AssertAssignable = ProblemClassification extends ReturnType<typeof normalize> ? true : never;
const _assert: _AssertAssignable = true;
void _assert;
