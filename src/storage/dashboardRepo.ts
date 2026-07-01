/**
 * Read/review data access for the local dashboard (Phase 5).
 *
 * Separate from the pipeline's write-path `Repository` so dashboard queries
 * (list/filter/detail + human-review status) stay self-contained. All values are
 * decoded to clean JSON (engagement object, product_type array, booleans) before
 * leaving this layer so the frontend never parses embedded JSON strings.
 */
import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import type { FindingStatus } from '../types.js';

export const FINDING_STATUSES: FindingStatus[] = [
  'new',
  'saved',
  'rejected',
  'needs_interview',
  'tested',
  'dead',
];

export const SORT_KEYS = ['final_score', 'first_seen', 'pain', 'money', 'created'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

const SORT_SQL: Record<SortKey, string> = {
  // SQLite sorts NULLs first; DESC therefore places unscored items last — what we want.
  final_score: 'c.final_score DESC',
  first_seen: 's.first_seen_at DESC',
  pain: 'c.pain_score DESC',
  money: 'c.money_signal_score DESC',
  created: 'COALESCE(s.source_created_at, s.first_seen_at) DESC',
};

export type ProblemFilters = {
  source?: string;
  status?: FindingStatus;
  minScore?: number;
  from?: string; // ISO date (inclusive) on first_seen_at
  to?: string; // ISO date (inclusive) on first_seen_at
  productType?: string;
  keyword?: string;
  isProblem?: boolean;
  hasEvidence?: boolean;
  classifiedOnly?: boolean;
  sort?: SortKey;
  limit?: number;
  offset?: number;
};

type Classification = {
  id: string;
  isProblem: boolean;
  finalScore: number;
  painScore: number;
  moneySignalScore: number;
  urgencyScore: number;
  frequencySignalScore: number;
  soloFeasibilityScore: number;
  egyptFitScore: number;
  targetUser: string | null;
  problemSummary: string | null;
  currentBadSolution: string | null;
  possibleOffer: string | null;
  productType: string[];
  manualMvp: string | null;
  nextAction: string | null;
  rejectReason: string | null;
  evidenceQuote: string | null;
  themeKey: string | null;
  aiProvider: string;
  aiModel: string;
  classifiedAt: string;
};

export type ProblemListItem = {
  sourceItemId: string;
  source: string;
  sourceUrl: string;
  subreddit: string | null;
  title: string;
  snippet: string | null;
  language: string | null;
  sourceCreatedAt: string | null;
  firstSeenAt: string;
  engagement: Record<string, number> | null;
  classification: Classification | null;
  status: FindingStatus;
  notes: string | null;
  tags: string | null;
};

export type ProblemDetail = ProblemListItem & {
  body: string | null;
  commentsSample: string[];
  findingId: string | null;
};

type Row = Record<string, unknown>;

function num(v: unknown): number {
  return typeof v === 'number' ? v : Number(v ?? 0);
}
function str(v: unknown): string | null {
  return typeof v === 'string' ? v : v == null ? null : String(v);
}
function parseJson<T>(v: unknown, fallback: T): T {
  if (typeof v !== 'string' || v === '') return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

function mapClassification(r: Row): Classification | null {
  if (r.classification_id == null) return null;
  return {
    id: String(r.classification_id),
    isProblem: num(r.is_problem) === 1,
    finalScore: num(r.final_score),
    painScore: num(r.pain_score),
    moneySignalScore: num(r.money_signal_score),
    urgencyScore: num(r.urgency_score),
    frequencySignalScore: num(r.frequency_signal_score),
    soloFeasibilityScore: num(r.solo_feasibility_score),
    egyptFitScore: num(r.egypt_fit_score),
    targetUser: str(r.target_user),
    problemSummary: str(r.problem_summary),
    currentBadSolution: str(r.current_bad_solution),
    possibleOffer: str(r.possible_offer),
    productType: parseJson<string[]>(r.product_type, []),
    manualMvp: str(r.manual_mvp),
    nextAction: str(r.next_action),
    rejectReason: str(r.reject_reason),
    evidenceQuote: str(r.evidence_quote),
    themeKey: str(r.theme_key),
    aiProvider: String(r.ai_provider ?? ''),
    aiModel: String(r.ai_model ?? ''),
    classifiedAt: String(r.classified_at ?? ''),
  };
}

function mapListItem(r: Row): ProblemListItem {
  return {
    sourceItemId: String(r.source_item_id),
    source: String(r.source),
    sourceUrl: String(r.source_url),
    subreddit: str(r.subreddit),
    title: str(r.title) ?? '',
    snippet: str(r.snippet),
    language: str(r.language),
    sourceCreatedAt: str(r.source_created_at),
    firstSeenAt: String(r.first_seen_at),
    engagement: parseJson<Record<string, number> | null>(r.engagement, null),
    classification: mapClassification(r),
    status: (str(r.finding_status) as FindingStatus | null) ?? 'new',
    notes: str(r.finding_notes),
    tags: str(r.finding_tags),
  };
}

const SELECT_COLUMNS = `
  s.id AS source_item_id, s.source, s.source_url, s.subreddit, s.title, s.snippet,
  s.body, s.language, s.source_created_at, s.first_seen_at, s.engagement, s.raw_json,
  c.id AS classification_id, c.is_problem, c.final_score, c.pain_score,
  c.money_signal_score, c.urgency_score, c.frequency_signal_score,
  c.solo_feasibility_score, c.egypt_fit_score, c.target_user, c.problem_summary,
  c.current_bad_solution, c.possible_offer, c.product_type, c.manual_mvp,
  c.next_action, c.reject_reason, c.evidence_quote, c.theme_key, c.ai_provider, c.ai_model,
  c.classified_at,
  f.id AS finding_id, f.status AS finding_status, f.notes AS finding_notes,
  f.tags AS finding_tags
`;

// Latest classification + latest finding per source item.
const FROM_JOINS = `
  FROM source_items s
  LEFT JOIN classifications c ON c.id = (
    SELECT id FROM classifications WHERE source_item_id = s.id
    ORDER BY classified_at DESC LIMIT 1
  )
  LEFT JOIN findings f ON f.id = (
    SELECT id FROM findings WHERE source_item_id = s.id
    ORDER BY updated_at DESC LIMIT 1
  )
`;

export class DashboardRepo {
  constructor(private readonly db: Db) {}

  private buildWhere(f: ProblemFilters): { sql: string; params: Record<string, unknown> } {
    const conds: string[] = [];
    const params: Record<string, unknown> = {};

    if (f.source) {
      conds.push('s.source = @source');
      params.source = f.source;
    }
    if (f.status) {
      conds.push("COALESCE(f.status, 'new') = @status");
      params.status = f.status;
    }
    if (typeof f.minScore === 'number') {
      conds.push('c.final_score >= @minScore');
      params.minScore = f.minScore;
    }
    if (f.from) {
      conds.push('s.first_seen_at >= @from');
      params.from = f.from;
    }
    if (f.to) {
      conds.push('s.first_seen_at <= @to');
      params.to = f.to;
    }
    if (f.productType) {
      conds.push('c.product_type LIKE @productType');
      params.productType = `%"${f.productType}"%`;
    }
    if (f.keyword) {
      conds.push(
        '(s.title LIKE @kw OR s.body LIKE @kw OR c.problem_summary LIKE @kw OR c.evidence_quote LIKE @kw)',
      );
      params.kw = `%${f.keyword}%`;
    }
    if (typeof f.isProblem === 'boolean') {
      conds.push('c.is_problem = @isProblem');
      params.isProblem = f.isProblem ? 1 : 0;
    }
    if (f.hasEvidence) {
      conds.push("c.evidence_quote IS NOT NULL AND c.evidence_quote != ''");
    }
    if (f.classifiedOnly) {
      conds.push('c.id IS NOT NULL');
    }

    const sql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    return { sql, params };
  }

  listProblems(f: ProblemFilters = {}): { items: ProblemListItem[]; total: number } {
    const { sql: where, params } = this.buildWhere(f);
    const sortKey: SortKey = f.sort && SORT_KEYS.includes(f.sort) ? f.sort : 'final_score';
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
    const offset = Math.max(f.offset ?? 0, 0);

    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n ${FROM_JOINS} ${where}`).get(params) as { n: number }
    ).n;

    const rows = this.db
      .prepare(
        `SELECT ${SELECT_COLUMNS} ${FROM_JOINS} ${where}
         ORDER BY ${SORT_SQL[sortKey]}, s.first_seen_at DESC
         LIMIT @limit OFFSET @offset`,
      )
      .all({ ...params, limit, offset }) as Row[];

    return { items: rows.map(mapListItem), total };
  }

  getProblemDetail(sourceItemId: string): ProblemDetail | null {
    const r = this.db
      .prepare(`SELECT ${SELECT_COLUMNS} ${FROM_JOINS} WHERE s.id = @id`)
      .get({ id: sourceItemId }) as Row | undefined;
    if (!r) return null;
    const base = mapListItem(r);
    return {
      ...base,
      body: str(r.body),
      commentsSample: parseJson<{ commentsSample?: string[] }>(r.raw_json, {}).commentsSample ?? [],
      findingId: r.finding_id == null ? null : String(r.finding_id),
    };
  }

  /** Upsert the human-review status (and optional notes) for an item's finding. */
  setFindingStatus(
    sourceItemId: string,
    input: { status?: FindingStatus; notes?: string | null },
  ): ProblemDetail | null {
    const existing = this.db
      .prepare('SELECT id FROM findings WHERE source_item_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(sourceItemId) as { id: string } | undefined;

    const now = new Date().toISOString();

    if (existing) {
      const sets: string[] = ['updated_at = @updated_at'];
      const params: Record<string, unknown> = { id: existing.id, updated_at: now };
      if (input.status) {
        sets.push('status = @status');
        params.status = input.status;
      }
      if (input.notes !== undefined) {
        sets.push('notes = @notes');
        params.notes = input.notes;
      }
      this.db.prepare(`UPDATE findings SET ${sets.join(', ')} WHERE id = @id`).run(params);
    } else {
      const classification = this.db
        .prepare(
          'SELECT id FROM classifications WHERE source_item_id = ? ORDER BY classified_at DESC LIMIT 1',
        )
        .get(sourceItemId) as { id: string } | undefined;
      if (!classification) {
        throw new Error('Cannot set status: this item has not been classified yet.');
      }
      this.db
        .prepare(
          `INSERT INTO findings (id, source_item_id, classification_id, status, notes, created_at, updated_at)
           VALUES (@id, @source_item_id, @classification_id, @status, @notes, @now, @now)`,
        )
        .run({
          id: randomUUID(),
          source_item_id: sourceItemId,
          classification_id: classification.id,
          status: input.status ?? 'new',
          notes: input.notes ?? null,
          now,
        });
    }

    return this.getProblemDetail(sourceItemId);
  }

  /** Delete problems (source_items) + their classifications and findings. */
  deleteProblems(sourceItemIds: string[]): number {
    if (sourceItemIds.length === 0) return 0;
    const delFindings = this.db.prepare('DELETE FROM findings WHERE source_item_id = ?');
    const delClassifications = this.db.prepare('DELETE FROM classifications WHERE source_item_id = ?');
    const delItem = this.db.prepare('DELETE FROM source_items WHERE id = ?');
    const tx = this.db.transaction((ids: string[]) => {
      let deleted = 0;
      for (const id of ids) {
        delFindings.run(id); // children first (foreign_keys ON)
        delClassifications.run(id);
        deleted += delItem.run(id).changes;
      }
      return deleted;
    });
    return tx(sourceItemIds);
  }

  listRuns(limit = 100): Row[] {
    return this.db
      .prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Row[];
  }

  listReports(limit = 100): Row[] {
    return this.db
      .prepare(
        `SELECT id, report_type, run_id, title, sent_to_telegram, created_at, sent_at
         FROM reports ORDER BY created_at DESC LIMIT ?`,
      )
      .all(limit) as Row[];
  }

  getReport(id: string): Row | null {
    const r = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Row | undefined;
    return r ?? null;
  }

  /** Small overview counts for the dashboard header. */
  getStats(): {
    sourceItems: number;
    classifications: number;
    problems: number;
    reports: number;
    runs: number;
    lastRunAt: string | null;
  } {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    const lastRun = this.db
      .prepare('SELECT started_at FROM runs ORDER BY started_at DESC LIMIT 1')
      .get() as { started_at: string } | undefined;
    return {
      sourceItems: one('SELECT COUNT(*) AS n FROM source_items'),
      classifications: one('SELECT COUNT(*) AS n FROM classifications'),
      problems: one('SELECT COUNT(*) AS n FROM classifications WHERE is_problem = 1'),
      reports: one('SELECT COUNT(*) AS n FROM reports'),
      runs: one('SELECT COUNT(*) AS n FROM runs'),
      lastRunAt: lastRun?.started_at ?? null,
    };
  }

  /** Distinct sources present in the DB (for the source filter dropdown). */
  distinctSources(): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT source FROM source_items ORDER BY source')
      .all() as Array<{ source: string }>;
    return rows.map((r) => r.source);
  }

  /** Latest source_run per source key (drives the Sources page). */
  latestSourceRuns(): Record<string, SourceRunInfo> {
    const rows = this.db
      .prepare(
        `SELECT sr.* FROM source_runs sr
         WHERE sr.started_at = (
           SELECT MAX(started_at) FROM source_runs WHERE source = sr.source
         )`,
      )
      .all() as Row[];
    const out: Record<string, SourceRunInfo> = {};
    for (const r of rows) {
      out[String(r.source)] = {
        source: String(r.source),
        mode: String(r.mode ?? 'auto'),
        status: String(r.status),
        startedAt: String(r.started_at),
        finishedAt: str(r.finished_at),
        collected: num(r.collected_count),
        kept: num(r.kept_count),
        classified: num(r.classified_count),
        error: str(r.error_message),
        metadata: parseJson<Record<string, unknown> | null>(r.metadata, null),
      };
    }
    return out;
  }

  /** Data for the weekly memo: problems (+ status) and review-status counts. */
  getMemoData(sinceIso?: string): MemoData {
    const where = sinceIso ? 'AND c.classified_at >= @since' : '';
    const rows = this.db
      .prepare(
        `SELECT s.source, s.source_url, s.subreddit, s.title,
           c.theme_key, c.target_user, c.problem_summary, c.final_score,
           c.pain_score, c.money_signal_score, c.product_type, c.manual_mvp, c.next_action,
           COALESCE(f.status, 'new') AS status
         FROM classifications c
         JOIN source_items s ON s.id = c.source_item_id
         LEFT JOIN findings f ON f.id = (
           SELECT id FROM findings WHERE source_item_id = s.id ORDER BY updated_at DESC LIMIT 1
         )
         WHERE c.is_problem = 1 ${where}
         ORDER BY c.final_score DESC`,
      )
      .all(sinceIso ? { since: sinceIso } : {}) as Row[];

    const problems: MemoProblem[] = rows.map((r) => ({
      source: String(r.source),
      sourceUrl: String(r.source_url),
      subreddit: str(r.subreddit),
      title: str(r.title) ?? '',
      themeKey: str(r.theme_key) || 'unthemed',
      targetUser: str(r.target_user),
      problemSummary: str(r.problem_summary),
      finalScore: num(r.final_score),
      painScore: num(r.pain_score),
      moneySignalScore: num(r.money_signal_score),
      productType: parseJson<string[]>(r.product_type, []),
      manualMvp: str(r.manual_mvp),
      nextAction: str(r.next_action),
      status: String(r.status),
    }));

    const statusRows = this.db
      .prepare(
        `SELECT COALESCE(f.status,'new') AS status, COUNT(*) AS n
         FROM findings f GROUP BY COALESCE(f.status,'new')`,
      )
      .all() as Array<{ status: string; n: number }>;
    const statusCounts: Record<string, number> = {};
    for (const r of statusRows) statusCounts[r.status] = r.n;

    return { problems, statusCounts };
  }
}

export type SourceRunInfo = {
  source: string;
  mode: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  collected: number;
  kept: number;
  classified: number;
  error: string | null;
  metadata: Record<string, unknown> | null;
};

export type MemoProblem = {
  source: string;
  sourceUrl: string;
  subreddit: string | null;
  title: string;
  themeKey: string;
  targetUser: string | null;
  problemSummary: string | null;
  finalScore: number;
  painScore: number;
  moneySignalScore: number;
  productType: string[];
  manualMvp: string | null;
  nextAction: string | null;
  status: string;
};

export type MemoData = {
  problems: MemoProblem[];
  statusCounts: Record<string, number>;
};
