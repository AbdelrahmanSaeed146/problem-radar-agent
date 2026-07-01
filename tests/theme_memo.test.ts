import { describe, it, expect } from 'vitest';
import { deriveThemeKey, themeLabel } from '../src/util/theme.js';
import { clusterByTheme, buildWeeklyMemo } from '../src/reports/weeklyMemo.js';
import type { MemoData, MemoProblem } from '../src/storage/dashboardRepo.js';

function problem(over: Partial<MemoProblem> = {}): MemoProblem {
  return {
    source: 'reddit',
    sourceUrl: 'https://example.com/x',
    subreddit: 'smallbusiness',
    title: 'x',
    themeKey: 'unthemed',
    targetUser: 'freelancers',
    problemSummary: 'manual invoicing wastes hours',
    finalScore: 8,
    painScore: 8,
    moneySignalScore: 7,
    productType: ['service'],
    manualMvp: 'sheet + whatsapp',
    nextAction: 'interview 5 users',
    status: 'new',
    ...over,
  };
}

describe('deriveThemeKey', () => {
  it('is stable regardless of word order', () => {
    const a = deriveThemeKey('freelancers', 'invoicing is a manual painful process');
    const b = deriveThemeKey('freelancers', 'painful manual invoicing process');
    expect(a).toBe(b);
    expect(a).not.toBe('unthemed');
  });

  it('returns unthemed for empty/stopword-only input', () => {
    expect(deriveThemeKey(null, null)).toBe('unthemed');
    expect(deriveThemeKey('the a of', 'to for with')).toBe('unthemed');
  });

  it('themeLabel prettifies the key', () => {
    expect(themeLabel('invoicing-manual')).toBe('Invoicing / Manual');
    expect(themeLabel('unthemed')).toBe('Unthemed');
  });
});

describe('clusterByTheme', () => {
  it('groups by theme and orders recurring themes first', () => {
    const problems = [
      problem({ themeKey: 'invoicing-manual', finalScore: 9 }),
      problem({ themeKey: 'invoicing-manual', finalScore: 7 }),
      problem({ themeKey: 'attendance-tracking', finalScore: 8 }),
    ];
    const clusters = clusterByTheme(problems);
    expect(clusters[0]?.themeKey).toBe('invoicing-manual');
    expect(clusters[0]?.count).toBe(2);
    expect(clusters[0]?.topProblem.finalScore).toBe(9);
  });
});

describe('buildWeeklyMemo', () => {
  it('renders all sections from data', () => {
    const data: MemoData = {
      problems: [
        problem({ themeKey: 'invoicing-manual', finalScore: 9 }),
        problem({ themeKey: 'invoicing-manual', finalScore: 8, targetUser: 'shops' }),
      ],
      statusCounts: { new: 1, saved: 1 },
    };
    const memo = buildWeeklyMemo(data, 'Africa/Cairo');
    expect(memo.title).toContain('Weekly Insights Memo');
    expect(memo.body).toContain('Top recurring problem themes');
    expect(memo.body).toContain('Best opportunities');
    expect(memo.body).toContain('Review activity');
    expect(memo.body).toContain('What to validate next');
    expect(memo.problemCount).toBe(2);
  });

  it('handles an empty DB gracefully', () => {
    const memo = buildWeeklyMemo({ problems: [], statusCounts: {} }, 'Africa/Cairo');
    expect(memo.problemCount).toBe(0);
    expect(memo.body).toContain('No classified problems yet');
  });
});
