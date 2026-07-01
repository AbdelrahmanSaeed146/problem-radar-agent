/**
 * Data access for the radar.
 *
 * Phase 3 responsibilities: persist normalized candidates (deduped by
 * content_hash), look up existing hashes, query unclassified candidates for the
 * future AI pipeline, and track runs.
 *
 * Notes:
 *  - Dedup is enforced at the DB layer (UNIQUE content_hash) and we use
 *    INSERT OR IGNORE, so repeated runs never create duplicates.
 *  - Engagement is stored as JSON in `source_items.engagement`.
 *  - The collected comment sample (not a first-class column) is preserved in
 *    `raw_json` so the classifier can use it later, keeping stored data minimal.
 */
import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import { deriveThemeKey } from '../util/theme.js';
import type {
  Language,
  ProblemCandidate,
  ProblemClassification,
  ReportType,
  RunType,
  SourceKind,
} from '../types.js';

export type RunStatus = 'running' | 'success' | 'error';

type SourceItemRow = {
  id: string;
  source: string;
  source_url: string;
  source_created_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  title: string | null;
  body: string | null;
  snippet: string | null;
  subreddit: string | null;
  language: string | null;
  engagement: string | null;
  raw_json: string | null;
  content_hash: string;
  status: string;
};

function parseEngagement(json: string | null): ProblemCandidate['engagement'] | undefined {
  if (!json) return undefined;
  try {
    return JSON.parse(json) as ProblemCandidate['engagement'];
  } catch {
    return undefined;
  }
}

function parseCommentsSample(rawJson: string | null): string[] | undefined {
  if (!rawJson) return undefined;
  try {
    const parsed = JSON.parse(rawJson) as { commentsSample?: unknown };
    if (Array.isArray(parsed.commentsSample)) {
      return parsed.commentsSample.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    /* ignore malformed raw_json */
  }
  return undefined;
}

function rowToCandidate(r: SourceItemRow): ProblemCandidate {
  return {
    id: r.id,
    source: r.source as SourceKind,
    sourceUrl: r.source_url,
    sourceCreatedAt: r.source_created_at ?? undefined,
    firstSeenAt: r.first_seen_at,
    title: r.title ?? '',
    body: r.body ?? undefined,
    snippet: r.snippet ?? undefined,
    commentsSample: parseCommentsSample(r.raw_json),
    subreddit: r.subreddit ?? undefined,
    language: (r.language as Language | null) ?? undefined,
    engagement: parseEngagement(r.engagement),
    contentHash: r.content_hash,
  };
}

export class Repository {
  constructor(private readonly db: Db) {}

  /** Insert candidates, ignoring any whose content_hash already exists. */
  insertSourceItems(items: ProblemCandidate[]): { inserted: number; skipped: number } {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO source_items
        (id, source, source_url, source_created_at, first_seen_at, last_seen_at,
         title, body, snippet, author_hash, subreddit, language, engagement,
         raw_json, content_hash, status)
      VALUES
        (@id, @source, @source_url, @source_created_at, @first_seen_at, @last_seen_at,
         @title, @body, @snippet, @author_hash, @subreddit, @language, @engagement,
         @raw_json, @content_hash, @status)
    `);

    let inserted = 0;
    const tx = this.db.transaction((rows: ProblemCandidate[]) => {
      const now = new Date().toISOString();
      for (const c of rows) {
        const rawJson =
          c.commentsSample && c.commentsSample.length > 0
            ? JSON.stringify({ commentsSample: c.commentsSample })
            : null;
        const info = stmt.run({
          id: c.id,
          source: c.source,
          source_url: c.sourceUrl,
          source_created_at: c.sourceCreatedAt ?? null,
          first_seen_at: c.firstSeenAt || now,
          last_seen_at: now,
          title: c.title ?? null,
          body: c.body ?? null,
          snippet: c.snippet ?? null,
          author_hash: null,
          subreddit: c.subreddit ?? null,
          language: c.language ?? null,
          engagement: c.engagement ? JSON.stringify(c.engagement) : null,
          raw_json: rawJson,
          content_hash: c.contentHash,
          status: 'new',
        });
        if (info.changes > 0) inserted += 1;
      }
    });
    tx(items);

    return { inserted, skipped: items.length - inserted };
  }

  /** Return the subset of the given hashes that already exist in the DB. */
  findExistingByContentHash(hashes: string[]): Set<string> {
    const existing = new Set<string>();
    if (hashes.length === 0) return existing;
    const CHUNK = 400;
    for (let i = 0; i < hashes.length; i += CHUNK) {
      const chunk = hashes.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.db
        .prepare(`SELECT content_hash FROM source_items WHERE content_hash IN (${placeholders})`)
        .all(...chunk) as Array<{ content_hash: string }>;
      for (const r of rows) existing.add(r.content_hash);
    }
    return existing;
  }

  /** Candidates that have no classification yet (for the future AI pipeline). */
  getUnclassifiedCandidates(limit?: number): ProblemCandidate[] {
    const base = `
      SELECT s.*
      FROM source_items s
      LEFT JOIN classifications c ON c.source_item_id = s.id
      WHERE c.id IS NULL AND s.status != 'rejected'
      ORDER BY s.first_seen_at DESC
    `;
    const rows = (
      limit !== undefined
        ? this.db.prepare(`${base} LIMIT ?`).all(limit)
        : this.db.prepare(base).all()
    ) as SourceItemRow[];
    return rows.map(rowToCandidate);
  }

  /** Total number of stored source items (diagnostics/reporting). */
  countSourceItems(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM source_items').get() as { n: number };
    return row.n;
  }

  /** Persist a classification for a source item. Returns the classification id. */
  insertClassification(input: {
    sourceItemId: string;
    classification: ProblemClassification;
    finalScore: number;
    aiProvider: string;
    aiModel: string;
    aiRawJson?: string | null;
  }): string {
    const id = randomUUID();
    const c = input.classification;
    const themeKey = deriveThemeKey(c.target_user, c.problem_summary);
    this.db
      .prepare(
        `INSERT INTO classifications
          (id, source_item_id, classified_at, is_problem, pain_score, money_signal_score,
           urgency_score, frequency_signal_score, solo_feasibility_score, egypt_fit_score,
           final_score, target_user, problem_summary, current_bad_solution, possible_offer,
           product_type, manual_mvp, next_action, reject_reason, evidence_quote, theme_key,
           ai_provider, ai_model, ai_raw_json)
         VALUES
          (@id, @source_item_id, @classified_at, @is_problem, @pain, @money,
           @urgency, @freq, @solo, @egypt,
           @final, @target_user, @problem_summary, @current_bad_solution, @possible_offer,
           @product_type, @manual_mvp, @next_action, @reject_reason, @evidence_quote, @theme_key,
           @ai_provider, @ai_model, @ai_raw_json)`,
      )
      .run({
        id,
        source_item_id: input.sourceItemId,
        classified_at: new Date().toISOString(),
        is_problem: c.is_problem ? 1 : 0,
        pain: c.pain_score,
        money: c.money_signal_score,
        urgency: c.urgency_score,
        freq: c.frequency_signal_score,
        solo: c.solo_feasibility_score,
        egypt: c.egypt_fit_score,
        final: input.finalScore,
        target_user: c.target_user,
        problem_summary: c.problem_summary,
        current_bad_solution: c.current_bad_solution,
        possible_offer: c.possible_offer,
        product_type: JSON.stringify(c.product_type),
        manual_mvp: c.manual_mvp,
        next_action: c.next_action,
        reject_reason: c.reject_reason,
        evidence_quote: c.evidence_quote,
        theme_key: themeKey,
        ai_provider: input.aiProvider,
        ai_model: input.aiModel,
        ai_raw_json: input.aiRawJson ?? null,
      });
    return id;
  }

  /** Record a per-source collection run (drives the Sources page). Returns id. */
  recordSourceRun(input: {
    source: string;
    runId: string | null;
    mode: 'mock' | 'auto';
    status: RunStatus;
    startedAt: string;
    finishedAt: string;
    collected?: number;
    kept?: number;
    classified?: number;
    error?: string | null;
    metadata?: unknown;
  }): string {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO source_runs
          (id, source, run_id, mode, started_at, finished_at, status,
           collected_count, kept_count, classified_count, error_message, metadata)
         VALUES
          (@id, @source, @run_id, @mode, @started_at, @finished_at, @status,
           @collected, @kept, @classified, @error, @metadata)`,
      )
      .run({
        id,
        source: input.source,
        run_id: input.runId,
        mode: input.mode,
        started_at: input.startedAt,
        finished_at: input.finishedAt,
        status: input.status,
        collected: input.collected ?? 0,
        kept: input.kept ?? 0,
        classified: input.classified ?? 0,
        error: input.error ?? null,
        metadata: input.metadata == null ? null : JSON.stringify(input.metadata),
      });
    return id;
  }

  /** Create a report row (unsent). Returns its id. */
  createReport(input: {
    reportType: ReportType;
    runId: string | null;
    title: string;
    body: string;
  }): string {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO reports (id, report_type, run_id, title, body, sent_to_telegram, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(id, input.reportType, input.runId, input.title, input.body, new Date().toISOString());
    return id;
  }

  /** Mark a report as delivered to Telegram. */
  markReportSent(reportId: string): void {
    this.db
      .prepare('UPDATE reports SET sent_to_telegram = 1, sent_at = ? WHERE id = ?')
      .run(new Date().toISOString(), reportId);
  }

  /** Start a run; returns its id. */
  createRun(runType: RunType): string {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO runs (id, run_type, started_at, status) VALUES (?, ?, ?, ?)')
      .run(id, runType, new Date().toISOString(), 'running');
    return id;
  }

  /** Finalize a run with status + counts. */
  finishRun(
    id: string,
    opts: {
      status: RunStatus;
      collected?: number;
      filtered?: number;
      classified?: number;
      reported?: number;
      error?: string | null;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE runs
         SET finished_at = ?, status = ?, collected_count = ?, filtered_count = ?,
             classified_count = ?, reported_count = ?, error_message = ?
         WHERE id = ?`,
      )
      .run(
        new Date().toISOString(),
        opts.status,
        opts.collected ?? 0,
        opts.filtered ?? 0,
        opts.classified ?? 0,
        opts.reported ?? 0,
        opts.error ?? null,
        id,
      );
  }
}
