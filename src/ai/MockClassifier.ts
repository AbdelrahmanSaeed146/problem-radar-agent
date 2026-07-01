/**
 * Offline, deterministic classifier for development and tests.
 *
 * It does NOT call any network. It produces a plausible classification from
 * simple keyword heuristics, and always grounds `evidence_quote` in the actual
 * candidate text (it never fabricates a quote). Good enough to exercise the full
 * pipeline without an API key.
 */
import type { AiClassifier } from './AiClassifier.js';
import { enforceGrounding } from './schema.js';
import type { ProblemCandidate, ProblemClassification, ProductType } from '../types.js';

const PAIN_CUES = [
  'problem',
  'struggl',
  'frustrat',
  'waste',
  'wasting',
  'tedious',
  'manual',
  'no-show',
  'no show',
  'forget',
  'cancel',
  'hours',
  "can't",
  'cannot',
  'مشكلة',
  'زهقت',
  'بضيع',
];
const MONEY_CUES = [
  'pay',
  'paying',
  'expensive',
  'cost',
  'price',
  'subscription',
  'money',
  '$',
  'egp',
  'جنيه',
  'ريال',
  'بدفع',
  'اشتراك',
  'كلفني',
  'غالي',
];
const MANUAL_CUES = [
  'notebook',
  'excel',
  'spreadsheet',
  'whatsapp',
  'google sheet',
  'by hand',
  'manual',
  'ورق',
  'دفتر',
  'يدوي',
];
const FREQ_CUES = [
  'every week',
  'every day',
  'daily',
  'weekly',
  'always',
  'recurring',
  'كل يوم',
  'كل اسبوع',
  'كل أسبوع',
];

function countCues(haystack: string, cues: string[]): number {
  return cues.reduce((n, cue) => (haystack.includes(cue) ? n + 1 : n), 0);
}

function hasArabic(s: string): boolean {
  return /[؀-ۿ]/.test(s);
}

function splitSentences(s: string): string[] {
  return s
    .split(/(?<=[.!?。؟\n])\s+/)
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
}

/** Pick a real quote from the text that contains one of the cue words. */
function groundedQuote(text: string, cues: string[]): string | null {
  const sentences = splitSentences(text);
  const lower = (x: string) => x.toLowerCase();
  const hit = sentences.find((sent) => cues.some((c) => lower(sent).includes(c)));
  const chosen = hit ?? sentences[0];
  if (!chosen) return null;
  return chosen.length > 200 ? `${chosen.slice(0, 200)}…` : chosen;
}

export class MockClassifier implements AiClassifier {
  readonly provider = 'mock';
  readonly model = 'mock';

  classifyProblem(input: ProblemCandidate): Promise<ProblemClassification> {
    const text = [input.title, input.body ?? '', ...(input.commentsSample ?? [])].join('\n');
    const hay = text.toLowerCase();

    const painCount = countCues(hay, PAIN_CUES);
    const moneyCount = countCues(hay, MONEY_CUES);
    const manualCount = countCues(hay, MANUAL_CUES);
    const freqCount = countCues(hay, FREQ_CUES);

    const clamp = (n: number) => Math.max(0, Math.min(10, Math.round(n)));
    const isProblem = painCount >= 1;

    const pain = clamp(5 + painCount * 1.5);
    const money = clamp(4 + moneyCount * 2);
    const urgency = clamp(5 + painCount);
    const frequency = clamp(5 + freqCount * 2);
    const solo = clamp(6 + manualCount);
    const egypt = hasArabic(text) ? 8 : 5;

    const productType: ProductType[] =
      manualCount > 0 || moneyCount > 0 ? ['service', 'software'] : ['service'];

    const summary = (input.title || input.body || '').slice(0, 160) || null;

    const classification: ProblemClassification = isProblem
      ? {
          is_problem: true,
          pain_score: pain,
          money_signal_score: money,
          urgency_score: urgency,
          frequency_signal_score: frequency,
          solo_feasibility_score: solo,
          egypt_fit_score: egypt,
          target_user: input.subreddit
            ? `People in r/${input.subreddit}`
            : 'People described in the post',
          problem_summary: summary,
          current_bad_solution:
            manualCount > 0 ? 'Manual workaround (e.g. notebook / WhatsApp / spreadsheet).' : null,
          possible_offer: 'A simple tool or done-for-you setup that removes the manual workaround.',
          product_type: productType,
          manual_mvp:
            'Google Sheet + WhatsApp + a form to run the workflow manually for one week with a few users.',
          next_action: 'Interview 5 target users to confirm the pain and willingness to pay.',
          reject_reason: null,
          evidence_quote: groundedQuote(text, [...PAIN_CUES, ...MONEY_CUES, ...MANUAL_CUES]),
        }
      : {
          is_problem: false,
          pain_score: pain,
          money_signal_score: money,
          urgency_score: urgency,
          frequency_signal_score: frequency,
          solo_feasibility_score: solo,
          egypt_fit_score: egypt,
          target_user: null,
          problem_summary: null,
          current_bad_solution: null,
          possible_offer: null,
          product_type: [],
          manual_mvp: null,
          next_action: null,
          reject_reason: 'No clear pain signal detected in the provided text.',
          evidence_quote: null,
        };

    return Promise.resolve(enforceGrounding(classification));
  }
}
