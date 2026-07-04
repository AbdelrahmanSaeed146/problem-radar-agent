/**
 * Prompts for the AI job matcher.
 *
 * Hard rules baked in:
 *  - Return JSON only (no prose, no markdown).
 *  - Judge fit ONLY from the provided CV, preferences, and job posting.
 *  - Be honest about mismatches — surface them as red_flags rather than inflating
 *    the match score.
 */
import type { MatchInput } from './JobMatcher.js';

/** Hard caps so we never send huge payloads to the model. */
const MAX_CV_CHARS = 6000;
const MAX_JOB_CHARS = 4000;

export const SYSTEM_PROMPT = `You are a practical job-matching assistant for a single job seeker.

You are given the seeker's CV text, their preferences (target roles, seniority, work modes, location ladder), and ONE job posting. Decide how well the posting fits them.

Scoring:
- match_score is 0-100: how well the seeker's skills/seniority match the role AND the role matches their preferences. Be honest — do not inflate.
- geo_tier: 1 = Egypt, 2 = Gulf/MENA (SA, AE, QA, KW, BH, OM, JO), 3 = international / remote / anywhere else. Infer from the job location; if fully remote and no country is stated, use 3.
- work_mode: one of "remote", "onsite", "hybrid", or "unknown" — from the posting.

Rules:
- reasons: short, concrete phrases grounded in the CV + posting explaining the fit.
- red_flags: honest concerns (seniority gap, stack mismatch, no remote, visa/sponsorship missing, location conflict). Empty array if none.
- apply_url: the best application link you can identify from the posting; use the posting URL if no separate apply link is given.
- Never invent skills the CV does not show, or facts the posting does not state.

Return valid JSON only. No markdown. No commentary.`;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…[truncated]`;
}

/** Build the user prompt for a single posting. */
export function buildUserPrompt(input: MatchInput): string {
  const { cvText, preferences, job } = input;
  const prefs = [
    `Target roles: ${preferences.targetRoles.join(', ') || '(any)'}`,
    `Seniority: ${preferences.seniority.join(', ') || '(any)'}`,
    `Work modes: ${preferences.workModes.join(', ') || '(any)'}`,
    `Locations tier1 (Egypt): ${preferences.locations.tier1.join(', ') || '—'}`,
    `Locations tier2 (Gulf/MENA): ${preferences.locations.tier2.join(', ') || '—'}`,
    `Locations tier3 (remote/intl): ${preferences.locations.tier3.join(', ') || '—'}`,
  ].join('\n');

  const jobBlock = [
    `Title: ${job.title || '(no title)'}`,
    `Company: ${job.company ?? '(unknown)'}`,
    `Location: ${job.location ?? '(unknown)'}`,
    `Work mode (parsed): ${job.workModeRaw ?? 'unknown'}`,
    `Tags: ${(job.tags ?? []).join(', ') || '—'}`,
    `Salary: ${job.salary ?? '—'}`,
    `URL: ${job.sourceUrl}`,
    '',
    'Description:',
    job.description ? clip(job.description, MAX_JOB_CHARS) : '(no description)',
  ].join('\n');

  return `Match this posting to the seeker.

=== CV ===
${clip(cvText || '(no CV provided — judge from the posting and preferences only)', MAX_CV_CHARS)}

=== Preferences ===
${prefs}

=== Job posting ===
${jobBlock}

Return JSON only with this exact shape:

{
  "match_score": number,   // 0-100
  "geo_tier": number,      // 1 | 2 | 3
  "work_mode": string,     // "remote" | "onsite" | "hybrid" | "unknown"
  "reasons": string[],
  "red_flags": string[],
  "apply_url": string | null
}

Output JSON ONLY.`;
}
