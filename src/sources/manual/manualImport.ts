/**
 * Manual import (Phase 7).
 *
 * Egypt/Gulf signals often live outside any API: Google Alerts emails, copied
 * Facebook-group posts, Jumia/Noon/Maps reviews. This module turns pasted raw
 * text into normalized candidates and runs them through the SAME persist →
 * classify → score path as the automated sources — no external credentials
 * required (falls back to the mock classifier when no AI key is set).
 */
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../../config/loadConfig.js';
import type { AiClassifier } from '../../ai/AiClassifier.js';
import type { Repository } from '../../storage/repository.js';
import { classifyCandidates } from '../../pipeline/classify.js';
import { detectLanguage, makeContentHash, makeSnippet } from '../../util/text.js';
import type { ProblemCandidate, SourceKind } from '../../types.js';

export type ManualSourceType =
  'google_alerts' | 'facebook' | 'google_maps' | 'product_review' | 'other';

export const MANUAL_SOURCE_TYPES: Array<{ value: ManualSourceType; label: string }> = [
  { value: 'google_alerts', label: 'Google Alerts' },
  { value: 'facebook', label: 'Facebook manual capture' },
  { value: 'google_maps', label: 'Google Maps review' },
  { value: 'product_review', label: 'Product review' },
  { value: 'other', label: 'Other' },
];

export type ManualImportInput = {
  sourceType: ManualSourceType;
  url?: string;
  rawText: string;
  tags?: string;
  /** Split the pasted text into one candidate per blank-line-separated block. */
  splitEntries?: boolean;
};

export type ManualImportResult = {
  parsed: number;
  inserted: number;
  skippedDuplicates: number;
  classified: number;
  classifyErrors: number;
  reportable: number;
  candidateIds: string[];
};

const URL_RE = /(https?:\/\/[^\s)]+)/i;

function firstUrl(s: string): string | undefined {
  return s.match(URL_RE)?.[1];
}

function deriveTitle(block: string): string {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const titleLine = lines.find((l) => !/^https?:\/\//i.test(l)) ?? lines[0] ?? block;
  return titleLine.slice(0, 200);
}

/** Pure: turn the form input into normalized candidates (no DB, no AI). */
export function buildManualCandidates(
  input: ManualImportInput,
  nowIso: string,
): ProblemCandidate[] {
  const source: SourceKind = input.sourceType === 'google_alerts' ? 'google_alert' : 'manual';
  const split = input.splitEntries !== false;
  const blocks = (split ? input.rawText.split(/\n\s*\n+/) : [input.rawText])
    .map((b) => b.trim())
    .filter((b) => b.length > 0);

  const tags = (input.tags ?? '').trim();

  return blocks.map((block) => {
    const title = deriveTitle(block);
    const url = (input.url ?? '').trim() || firstUrl(block) || `manual:${input.sourceType}`;
    const bodyBase = block;
    const body = tags ? `${bodyBase}\n\n[tags: ${tags}]` : bodyBase;
    return {
      id: randomUUID(),
      source,
      sourceUrl: url,
      sourceCreatedAt: nowIso,
      firstSeenAt: nowIso,
      title,
      body,
      snippet: makeSnippet(body),
      subreddit: undefined,
      language: detectLanguage(block),
      engagement: undefined,
      contentHash: makeContentHash(source, title, url),
    } satisfies ProblemCandidate;
  });
}

export async function runManualImport(
  input: ManualImportInput,
  deps: { repo: Repository; classifier: AiClassifier; config: AppConfig; nowIso?: string },
): Promise<ManualImportResult> {
  const nowIso = deps.nowIso ?? new Date().toISOString();
  const candidates = buildManualCandidates(input, nowIso);

  if (candidates.length === 0) {
    return {
      parsed: 0,
      inserted: 0,
      skippedDuplicates: 0,
      classified: 0,
      classifyErrors: 0,
      reportable: 0,
      candidateIds: [],
    };
  }

  const { inserted, skipped } = deps.repo.insertSourceItems(candidates);

  // Classify only the items we just inserted (duplicates keep their old ids and
  // are left untouched). This avoids re-processing the wider backlog.
  const newIds = new Set(candidates.map((c) => c.id));
  const pending = deps.repo.getUnclassifiedCandidates().filter((c) => newIds.has(c.id));
  const { classified, classifyErrors, findings } = await classifyCandidates(pending, {
    repo: deps.repo,
    classifier: deps.classifier,
    config: deps.config,
  });

  return {
    parsed: candidates.length,
    inserted,
    skippedDuplicates: skipped,
    classified,
    classifyErrors,
    reportable: findings.length,
    candidateIds: candidates.map((c) => c.id),
  };
}
