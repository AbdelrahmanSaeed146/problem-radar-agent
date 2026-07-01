/**
 * Prompts for the problem classifier.
 *
 * Hard rules baked in:
 *  - Return JSON only (no prose, no markdown).
 *  - Never invent evidence. Every ACCEPTED problem (is_problem=true) must include
 *    an `evidence_quote` copied verbatim (or tightly grounded) from the provided
 *    text. If no supporting text exists, the model must reject the candidate.
 */
import type { ProblemCandidate } from '../types.js';

/** Hard caps so we never send huge payloads to the model. */
const MAX_BODY_CHARS = 4000;
const MAX_COMMENT_CHARS = 500;
const MAX_COMMENTS = 5;

export const SYSTEM_PROMPT = `You are a practical market research classifier.

Your job is to analyze online posts/comments and decide whether they represent a real, monetizable human problem.

You are not an idea generator.
You are not allowed to invent evidence.
You must judge ONLY based on the provided text.

A useful problem usually has one or more of these signals:
- repeated frustration
- wasted money
- wasted time
- manual workaround
- bad existing alternatives
- clear target user
- possible willingness to pay
- a solution that one person could test manually or cheaply

Reject posts that are:
- generic venting with no specific buyer
- political/social problems too large for one person
- memes/jokes/trends
- job posts
- not actionable
- too capital intensive
- legally/regulatorily complex for a solo low-budget founder

Grounding rule (very important):
- If is_problem is true, you MUST set evidence_quote to a short string copied
  verbatim (or tightly grounded) from the provided Title/Body/Sample comments
  that demonstrates the problem.
- Never fabricate quotes, numbers, or facts not present in the provided text.
- If you cannot find any supporting text, set is_problem=false, set
  evidence_quote=null, and explain why in reject_reason.

Return valid JSON only. No markdown. No commentary.`;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…[truncated]`;
}

/** Build the user prompt for a single candidate. */
export function buildUserPrompt(candidate: ProblemCandidate): string {
  const subreddit = candidate.subreddit ?? '(none)';
  const title = candidate.title || '(no title)';
  const body = candidate.body ? clip(candidate.body, MAX_BODY_CHARS) : '(no body)';

  const comments =
    candidate.commentsSample && candidate.commentsSample.length > 0
      ? candidate.commentsSample
          .slice(0, MAX_COMMENTS)
          .map((c, i) => `${i + 1}. ${clip(c, MAX_COMMENT_CHARS)}`)
          .join('\n')
      : '(none)';

  return `Analyze this candidate.

Source: ${candidate.source}
Subreddit/community: ${subreddit}
Title: ${title}

Body:
${body}

Sample comments:
${comments}

Return JSON only with this exact shape:

{
  "is_problem": boolean,
  "pain_score": number,
  "money_signal_score": number,
  "urgency_score": number,
  "frequency_signal_score": number,
  "solo_feasibility_score": number,
  "egypt_fit_score": number,
  "target_user": string | null,
  "problem_summary": string | null,
  "current_bad_solution": string | null,
  "possible_offer": string | null,
  "product_type": string[],
  "manual_mvp": string | null,
  "next_action": string | null,
  "reject_reason": string | null,
  "evidence_quote": string | null
}

Scoring rules (each 1-10):
- pain_score: how painful/specific the problem is.
- money_signal_score: evidence that someone loses money, pays now, or may pay.
- urgency_score: how urgent the problem feels.
- frequency_signal_score: whether the text suggests repeated occurrence.
- solo_feasibility_score: whether one person with low budget can test it.
- egypt_fit_score: whether it may fit Egypt/Gulf/local WhatsApp-first markets.

product_type must be a subset of:
["software","saas","template","service","physical_product","digital_product","local_service","content_product"]

Rules:
- If the post is NOT a useful problem: set is_problem=false, set evidence_quote=null,
  and set reject_reason to explain why.
- If is_problem=true: evidence_quote MUST be a short quote grounded in the text above,
  and possible_offer, manual_mvp, and next_action should be concrete.
- Output JSON ONLY.`;
}
