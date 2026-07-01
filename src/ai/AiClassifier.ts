/**
 * Provider-agnostic AI classifier contract.
 *
 * Phase 1 only needs `classifyProblem`. The weekly-memo summarization method
 * (from the plan) is intentionally deferred to Phase 7 so this stays small.
 */
import type { ProblemCandidate, ProblemClassification } from '../types.js';

export interface AiClassifier {
  /** Stable provider id, stored alongside results (e.g. 'nararouter', 'mock'). */
  readonly provider: string;
  /** Model id, stored alongside results. */
  readonly model: string;
  /** Classify a single candidate. Throws on hard failure (see ClassificationError). */
  classifyProblem(input: ProblemCandidate): Promise<ProblemClassification>;
}

/** Raised when the classifier cannot produce a valid classification. */
export class ClassificationError extends Error {
  constructor(
    message: string,
    readonly options?: { cause?: unknown },
  ) {
    super(message);
    this.name = 'ClassificationError';
    if (options?.cause !== undefined) {
      // Preserve the underlying error for logging/debugging.
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export type SafeClassifyResult =
  { ok: true; classification: ProblemClassification } | { ok: false; error: string };

/**
 * Never-throwing wrapper. A single failed candidate must never block a whole run,
 * so the pipeline (Phase 4) uses this instead of calling classifyProblem directly.
 */
export async function safeClassify(
  classifier: AiClassifier,
  candidate: ProblemCandidate,
): Promise<SafeClassifyResult> {
  try {
    const classification = await classifier.classifyProblem(candidate);
    return { ok: true, classification };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
