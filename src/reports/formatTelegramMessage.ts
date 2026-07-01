/**
 * Telegram report formatting (plain text).
 */
import type { ProblemCandidate, ProblemClassification } from '../types.js';

export type DailyFinding = {
  candidate: ProblemCandidate;
  classification: ProblemClassification;
  finalScore: number;
};

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function dailyTitle(tz: string): string {
  return `Problem Radar — ${todayInTz(tz)}`;
}

function field(label: string, value: string | null | undefined): string {
  const v = value && value.trim() !== '' ? value.trim() : '—';
  return `${label}:\n${v}`;
}

export function formatFinding(index: number, f: DailyFinding): string {
  const c = f.classification;
  return [
    `${index}) Score: ${f.finalScore.toFixed(1)}`,
    '',
    field('Problem', c.problem_summary),
    '',
    field('Evidence', c.evidence_quote ? `"${c.evidence_quote}"` : null),
    '',
    field('Target', c.target_user),
    '',
    field('Bad current solution', c.current_bad_solution),
    '',
    field('Possible offer', c.possible_offer),
    '',
    field('Manual MVP', c.manual_mvp),
    '',
    field('Next action', c.next_action),
    '',
    field('Source', f.candidate.sourceUrl),
  ].join('\n');
}

export function formatDailyReport(title: string, findings: DailyFinding[]): string {
  if (findings.length === 0) {
    return `${title}\n\nNo strong findings today.`;
  }
  const blocks = findings.map((f, i) => formatFinding(i + 1, f));
  return `${title}\n\n${blocks.join('\n\n')}`;
}
