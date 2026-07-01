/**
 * Lightweight problem-theme clustering (no embeddings yet).
 *
 * `deriveThemeKey` normalizes the target user + problem summary into a small,
 * stable bag of meaningful keywords and joins the top few. Similar problems
 * collapse to the same key, which the weekly memo uses to group recurring themes.
 * Deliberately simple and deterministic — good enough to surface clusters before
 * investing in real embeddings.
 */
const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'of',
  'to',
  'for',
  'in',
  'on',
  'at',
  'by',
  'with',
  'is',
  'are',
  'be',
  'being',
  'been',
  'this',
  'that',
  'these',
  'those',
  'it',
  'its',
  'as',
  'from',
  'how',
  'do',
  'you',
  'your',
  'they',
  'their',
  'them',
  'we',
  'our',
  'i',
  'my',
  'me',
  'people',
  'who',
  'can',
  'cant',
  'not',
  'no',
  'too',
  'have',
  'has',
  'need',
  'needs',
  'want',
  'using',
  'use',
  'used',
  'get',
  'getting',
  'about',
  'into',
  'when',
  'what',
  'where',
  'why',
  'problem',
  'problems',
  'issue',
  'issues',
  'help',
  'looking',
  'find',
  'really',
  'just',
  'like',
  'some',
  'any',
  'more',
  'most',
  'other',
  'than',
  'then',
  'there',
  'here',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9؀-ۿ\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/**
 * Derive a stable theme key from the human-meaningful fields. Returns 'unthemed'
 * when there is nothing usable. The key is a small set of sorted keywords so
 * order of words in the source doesn't matter.
 */
export function deriveThemeKey(
  targetUser: string | null | undefined,
  problemSummary: string | null | undefined,
): string {
  const tokens = [...tokenize(targetUser ?? ''), ...tokenize(problemSummary ?? '')];
  if (tokens.length === 0) return 'unthemed';

  // Count frequency, keep the most distinctive few, sort for stability.
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([w]) => w)
    .sort();

  return top.join('-') || 'unthemed';
}

/** Human-friendly label for a theme key. */
export function themeLabel(themeKey: string): string {
  if (!themeKey || themeKey === 'unthemed') return 'Unthemed';
  return themeKey
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' / ');
}
