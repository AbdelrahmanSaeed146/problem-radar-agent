/**
 * Weekly memo — generated deterministically from stored data (no AI key, no
 * provider calls). It summarizes the week's best matches by geo tier, your
 * application activity, and what to apply to next. The result is a plain-text
 * memo stored in the `reports` table and viewable in the dashboard. Telegram is
 * NOT required.
 */
import { todayInTz } from './formatTelegramMessage.js';
import type { DashboardRepo, MemoData, MemoJob } from '../storage/dashboardRepo.js';
import type { Repository } from '../storage/repository.js';

export type WeeklyMemo = {
  title: string;
  body: string;
  jobCount: number;
  tierCounts: Record<string, number>;
};

const TIER_LABEL: Record<number, string> = {
  1: 'Tier 1 — Egypt',
  2: 'Tier 2 — Gulf/MENA',
  3: 'Tier 3 — International/Remote',
};

function bullet(text: string): string {
  return `- ${text}`;
}

function jobLine(j: MemoJob): string {
  const company = j.company ? ` @ ${j.company}` : '';
  const loc = j.location ?? 'location n/a';
  return `[${Math.round(j.finalScore)}%] ${trim(j.title)}${company} — ${loc} · ${j.workMode}`;
}

export function buildWeeklyMemo(
  data: MemoData,
  tz: string,
  opts: { topN?: number } = {},
): WeeklyMemo {
  const topN = opts.topN ?? 15;
  const title = `Weekly Job Hunt Memo — ${todayInTz(tz)}`;
  const jobs = data.jobs;

  const tierCounts: Record<string, number> = {};
  for (const j of jobs) tierCounts[String(j.geoTier)] = (tierCounts[String(j.geoTier)] ?? 0) + 1;

  const lines: string[] = [title, ''];

  if (jobs.length === 0) {
    lines.push('No matched jobs yet. Run a scan or import a posting, then generate again.');
    return { title, body: lines.join('\n'), jobCount: 0, tierCounts };
  }

  // 1) Best matches by tier (the locations ladder)
  for (const tier of [1, 2, 3]) {
    const inTier = jobs.filter((j) => j.geoTier === tier);
    if (inTier.length === 0) continue;
    lines.push(`## ${TIER_LABEL[tier]} (${inTier.length})`, '');
    for (const j of inTier.slice(0, 5)) {
      lines.push(bullet(jobLine(j)));
      if (j.reasons[0]) lines.push(`  why: ${trim(j.reasons[0])}`);
      lines.push(`  apply: ${j.applyUrl ?? j.sourceUrl}`);
    }
    lines.push('');
  }

  // 2) Application activity
  lines.push('## Application activity', '');
  const sc = data.statusCounts;
  const get = (k: string) => sc[k] ?? 0;
  lines.push(
    bullet(`saved: ${get('saved')}`),
    bullet(`applied: ${get('applied')}`),
    bullet(`interviewing: ${get('interviewing')}`),
    bullet(`rejected: ${get('rejected')}`),
    bullet(`dead: ${get('dead')}`),
    bullet(`new / unreviewed: ${get('new')}`),
  );
  lines.push('');

  // 3) Apply next: strongest un-actioned matches
  lines.push('## Apply next', '');
  const applyNext = jobs
    .filter((j) => j.status === 'new' || j.status === 'saved')
    .slice(0, Math.min(topN, 5));
  if (applyNext.length === 0) {
    lines.push('Nothing pending — every strong match has been actioned. Nice.');
  } else {
    for (const j of applyNext) {
      lines.push(bullet(`${jobLine(j)} → ${j.applyUrl ?? j.sourceUrl}`));
    }
  }

  return { title, body: lines.join('\n'), jobCount: jobs.length, tierCounts };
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

function trim(s: string, n = 120): string {
  const clean = (s ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > n ? `${clean.slice(0, n)}…` : clean;
}
