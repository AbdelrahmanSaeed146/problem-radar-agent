/**
 * Weekly memo / insights — generated deterministically from stored data.
 *
 * This is the "mock summarizer": it needs no AI key and never calls a provider.
 * It groups problems into recurring themes (via the stored theme_key), surfaces
 * the best opportunities, summarizes review activity, and proposes what to
 * validate next. The result is a plain-text memo stored in the `reports` table
 * and viewable in the dashboard. Telegram is NOT required.
 */
import { themeLabel } from '../util/theme.js';
import { todayInTz } from './formatTelegramMessage.js';
import type { DashboardRepo, MemoData, MemoProblem } from '../storage/dashboardRepo.js';
import type { Repository } from '../storage/repository.js';

export type ThemeCluster = {
  themeKey: string;
  label: string;
  count: number;
  avgScore: number;
  topProblem: MemoProblem;
};

export type WeeklyMemo = {
  title: string;
  body: string;
  themeCount: number;
  problemCount: number;
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Group problems by theme_key, strongest themes first. */
export function clusterByTheme(problems: MemoProblem[]): ThemeCluster[] {
  const groups = new Map<string, MemoProblem[]>();
  for (const p of problems) {
    const key = p.themeKey || 'unthemed';
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  const clusters: ThemeCluster[] = [];
  for (const [themeKey, list] of groups) {
    const sorted = [...list].sort((a, b) => b.finalScore - a.finalScore);
    const top = sorted[0];
    if (!top) continue;
    const avgScore = round1(list.reduce((s, p) => s + p.finalScore, 0) / list.length);
    clusters.push({
      themeKey,
      label: themeLabel(themeKey),
      count: list.length,
      avgScore,
      topProblem: top,
    });
  }
  // Recurring themes first (count), then by strength.
  clusters.sort((a, b) => b.count - a.count || b.topProblem.finalScore - a.topProblem.finalScore);
  return clusters;
}

function bullet(text: string): string {
  return `- ${text}`;
}

export function buildWeeklyMemo(
  data: MemoData,
  tz: string,
  opts: { topN?: number } = {},
): WeeklyMemo {
  const topN = opts.topN ?? 10;
  const title = `Weekly Insights Memo — ${todayInTz(tz)}`;
  const problems = data.problems;
  const clusters = clusterByTheme(problems);

  const lines: string[] = [title, ''];

  if (problems.length === 0) {
    lines.push(
      'No classified problems yet. Run a scan or import some signals, then generate again.',
    );
    return { title, body: lines.join('\n'), themeCount: 0, problemCount: 0 };
  }

  // 1) Recurring themes
  lines.push('## Top recurring problem themes', '');
  const recurring = clusters.filter((c) => c.count >= 2).slice(0, 8);
  if (recurring.length === 0) {
    lines.push(
      'No repeated themes yet — problems are still diverse. Collect more to find patterns.',
    );
  } else {
    for (const c of recurring) {
      lines.push(
        bullet(
          `${c.label} — ${c.count} problems, avg score ${c.avgScore}. Top: "${trim(c.topProblem.problemSummary ?? c.topProblem.title)}"`,
        ),
      );
    }
  }
  lines.push('');

  // 2) Best opportunities
  lines.push('## Best opportunities', '');
  const best = [...problems].sort((a, b) => b.finalScore - a.finalScore).slice(0, topN);
  best.forEach((p, i) => {
    lines.push(
      `${i + 1}) [${p.finalScore.toFixed(1)}] ${trim(p.problemSummary ?? p.title)}`,
      `   target: ${p.targetUser ?? '—'} · source: ${p.source}${p.subreddit ? ` (r/${p.subreddit})` : ''}`,
      `   link: ${p.sourceUrl}`,
    );
  });
  lines.push('');

  // 3) Review activity
  lines.push('## Review activity', '');
  const sc = data.statusCounts;
  const get = (k: string) => sc[k] ?? 0;
  lines.push(
    bullet(`saved: ${get('saved')}`),
    bullet(`needs interview: ${get('needs_interview')}`),
    bullet(`tested: ${get('tested')}`),
    bullet(`rejected: ${get('rejected')}`),
    bullet(`dead: ${get('dead')}`),
    bullet(`new / unreviewed: ${get('new')}`),
  );
  lines.push('');

  // 4) Suggested interviews
  lines.push('## Suggested interviews', '');
  const interviewTargets = uniqueBy(
    best.filter((p) => p.targetUser),
    (p) => p.targetUser ?? '',
  ).slice(0, 5);
  if (interviewTargets.length === 0) {
    lines.push('No clear target users yet.');
  } else {
    for (const p of interviewTargets) {
      lines.push(bullet(`Interview ${p.targetUser} about: ${trim(p.problemSummary ?? p.title)}`));
    }
  }
  lines.push('');

  // 5) Suggested manual MVPs
  lines.push('## Suggested manual MVPs', '');
  const mvps = best.filter((p) => p.manualMvp).slice(0, 5);
  if (mvps.length === 0) {
    lines.push('No manual-MVP suggestions captured yet.');
  } else {
    for (const p of mvps)
      lines.push(bullet(`${trim(p.problemSummary ?? p.title)} → ${trim(p.manualMvp ?? '')}`));
  }
  lines.push('');

  // 6) What to validate next
  lines.push('## What to validate next', '');
  const nextActions = best
    .filter((p) => p.nextAction)
    .slice(0, 5)
    .map((p) => p.nextAction as string);
  const validate =
    nextActions.length > 0
      ? nextActions
      : [
          'Pick the top 3 opportunities and talk to 5 target users each.',
          'Confirm willingness to pay before building anything.',
        ];
  for (const v of validate) lines.push(bullet(trim(v)));

  return {
    title,
    body: lines.join('\n'),
    themeCount: clusters.length,
    problemCount: problems.length,
  };
}

/** Generate the memo from DB data and persist it as a weekly report. */
export function generateWeeklyMemo(deps: {
  dash: DashboardRepo;
  repo: Repository;
  tz: string;
  sinceIso?: string;
}): { reportId: string; memo: WeeklyMemo } {
  const data = deps.dash.getMemoData(deps.sinceIso);
  const memo = buildWeeklyMemo(data, deps.tz);
  const reportId = deps.repo.createReport({
    reportType: 'weekly',
    runId: null,
    title: memo.title,
    body: memo.body,
  });
  return { reportId, memo };
}

function trim(s: string, n = 160): string {
  const clean = (s ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > n ? `${clean.slice(0, n)}…` : clean;
}

function uniqueBy<T>(arr: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of arr) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}
