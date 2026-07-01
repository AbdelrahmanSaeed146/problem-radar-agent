/**
 * NaraRouter classifier — talks to any OpenAI-compatible Chat Completions API
 * via a custom baseURL (NaraRouter by default).
 *
 * Robustness:
 *  - We do NOT rely on `response_format: json_object` (not all OpenAI-compatible
 *    providers support it). Instead we instruct JSON-only in the prompt and parse
 *    defensively (strip fences, extract the object).
 *  - If the response is not valid JSON, we retry ONCE with a corrective nudge
 *    (when retryOnBadJson is enabled), then fail with a ClassificationError.
 */
import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { AiClassifier, ClassificationError } from './AiClassifier.js';
import { parseClassification } from './schema.js';
import { SYSTEM_PROMPT, buildUserPrompt } from './prompts.js';
import { logger } from '../util/logger.js';
import type { ProblemCandidate, ProblemClassification } from '../types.js';

export type NaraRouterOptions = {
  apiKey: string;
  baseURL: string;
  model: string;
  retryOnBadJson?: boolean;
  /** Per-request timeout in ms. */
  timeoutMs?: number;
  /** Sampling temperature; low for deterministic classification. */
  temperature?: number;
};

export class NaraRouterClassifier implements AiClassifier {
  readonly provider: string;
  readonly model: string;
  private readonly client: OpenAI;
  private readonly retryOnBadJson: boolean;
  private readonly temperature: number;

  constructor(opts: NaraRouterOptions, provider = 'nararouter') {
    if (!opts.apiKey) {
      throw new ClassificationError('AI_API_KEY is required for NaraRouterClassifier.');
    }
    this.provider = provider;
    this.model = opts.model;
    this.retryOnBadJson = opts.retryOnBadJson ?? true;
    this.temperature = opts.temperature ?? 0.2;
    this.client = new OpenAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseURL,
      timeout: opts.timeoutMs ?? 60_000,
      maxRetries: 1, // transport-level retries for 429/5xx only
    });
  }

  async classifyProblem(input: ProblemCandidate): Promise<ProblemClassification> {
    const baseMessages: ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(input) },
    ];

    const maxAttempts = this.retryOnBadJson ? 2 : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const messages: ChatCompletionMessageParam[] =
        attempt === 1
          ? baseMessages
          : [
              ...baseMessages,
              {
                role: 'user',
                content:
                  'Your previous response was not valid JSON. Respond with ONLY the JSON object — no markdown, no code fences, no commentary.',
              },
            ];

      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages,
        temperature: this.temperature,
      });

      const content = completion.choices[0]?.message?.content ?? '';

      try {
        return parseClassification(content);
      } catch (err) {
        lastError = err;
        logger.warn('AI returned unparseable classification', {
          attempt,
          maxAttempts,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    throw new ClassificationError(
      `Could not parse a valid classification after ${maxAttempts} attempt(s).`,
      { cause: lastError },
    );
  }
}
