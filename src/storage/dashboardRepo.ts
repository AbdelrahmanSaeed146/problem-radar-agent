/**
 * Read/review data access for the local dashboard.
 *
 * Separate from the pipeline's write-path `Repository` so dashboard queries
 * (list/filter/detail + human-review status) stay self-contained. All values are
 * decoded to clean JSON (tags array, reasons/red_flags arrays, booleans) before
 * leaving this layer so the frontend never parses embedded JSON strings.
 */
import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import type { FindingStatus } from '../types.js';

export const FINDING_STATUSES: FindingStatus[] = [
  'new',
  'saved',
  'applied',
  'interviewing',
  'rejected',
  'dead',
];

export const SORT_KEYS = ['final_score', 'match_score', 'first_seen', 'created'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

const SORT_SQL: Record<SortKey, string> = {
  // SQLite sorts NULLs first; DESC therefore places unmatched items last — what we want.
  final_score: 'm.final_score DESC',
  match_score: 'm.match_score DESC',
  first_seen: 's.first_seen_at DESC',
  created: 'COALESCE(s.source_created_at, s.first_seen_at) DESC',
};

export type JobFilters = {
  source?: string;
  status?: FindingStatus;
  minScore?: number;
  from?: string; // ISO date (inclusive) on first_seen_at
  to?: string; // ISO date (inclusive) on first_seen_at
  workMode?: string;
  tier?: number;
  keyword?: string;
  matchedOnly?: boolean;
  sort?: SortKey;
  limit?: number;
  offset?: number;
};

type Match = {
  id: string;
  matchScore: number;
  geoTier: number;
  workMode: string;
  finalScore: number;
  reasons: string[];
  redFlags: string[];
  applyUrl: string | null;
  aiProvider: string;
  aiModel: string;
  matchedAt: string;
};

export type JobListItem = {
  sourceItemId: string;
  source: string;
  sourceUrl: string;
  applyUrl: string | null;
  company: string | null;
  location: string | null;
  title: string;
  snippet: string | null;
  tags: string[];
  workModeRaw: string | null;
  salary: string | null;
  language: string | null;
  sourceCreatedAt: string | null;
  firstSeenAt: string;
  match: Match | null;
  status: FindingStatus;
  notes: string | null;
  reviewTags: string | null;
};

export type JobDetail = JobListItem & {
  description: string | null;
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

function mapMatch(r: Row): Match | null {
  if (r.match_id == null) return null;
  return {
    id: String(r.match_id),
    matchScore: num(r.match_score),
    geoTier: num(r.geo_tier),
    workMode: String(r.match_work_mode ?? 'unknown'),
    finalScore: num(r.final_score),
    reasons: parseJson<string[]>(r.reasons, []),
    redFlags: parseJson<string[]>(r.red_flags, []),
    applyUrl: str(r.match_apply_url),
    aiProvider: String(r.ai_provider ?? ''),
    aiModel: String(r.ai_model ?? ''),
    matchedAt: String(r.matched_at ?? ''),
  };
}

function mapListItem(r: Row): JobListItem {
  return {
    sourceItemId: String(r.source_item_id),
    source: String(r.source),
    sourceUrl: String(r.source_url),
    applyUrl: str(r.apply_url),
    company: str(r.company),
    location: str(r.location),
    title: str(r.title) ?? '',
    snippet: str(r.snippet),
    tags: parseJson<string[]>(r.tags, []),
    workModeRaw: str(r.work_mode),
    salary: str(r.salary),
    language: str(r.language),
    sourceCreatedAt: str(r.source_created_at),
    firstSeenAt: String(r.first_seen_at),
    match: mapMatch(r),
    status: (str(r.finding_status) as FindingStatus | null) ?? 'new',
    notes: str(r.finding_notes),
    reviewTags: str(r.finding_tags),
  };
}

const SELECT_COLUMNS = `
  s.id AS source_item_id, s.source, s.source_url, s.apply_url, s.company, s.location,
  s.title, s.snippet, s.description, s.tags, s.work_mode, s.salary, s.language,
  s.source_created_at, s.first_seen_at,
  m.id AS match_id, m.match_score, m.geo_tier, m.work_mode AS match_work_mode,
  m.final_score, m.reasons, m.red_flags, m.apply_url AS match_apply_url,
  m.ai_provider, m.ai_model, m.matched_at,
  f.id AS finding_id, f.status AS finding_status, f.notes AS finding_notes,
  f.tags AS finding_tags
`;

// Latest match + latest finding per source item.
const FROM_JOINS = `
  FROM source_items s
  LEFT JOIN job_matches m ON m.id = (
    SELECT id FROM job_matches WHERE source_item_id = s.id
    ORDER BY matched_at DESC LIMIT 1
  )
  LEFT JOIN findings f ON f.id = (
    SELECT id FROM findings WHERE source_item_id = s.id
    ORDER BY updated_at DESC LIMIT 1
  )
`;

export class DashboardRepo {
  constructor(private readonly db: Db) {}

  private buildWhere(f: JobFilters): { sql: string; params: Record<string, unknown> } {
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
      conds.push('m.final_score >= @minScore');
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
    if (f.workMode) {
      conds.push('m.work_mode = @workMode');
      params.workMode = f.workMode;
    }
    if (typeof f.tier === 'number') {
      conds.push('m.geo_tier = @tier');
      params.tier = f.tier;
    }
    if (f.keyword) {
      conds.push(
        '(s.title LIKE @kw OR s.company LIKE @kw OR s.description LIKE @kw OR s.location LIKE @kw)',
      );
      params.kw = `%${f.keyword}%`;
    }
    if (f.matchedOnly) {
      conds.push('m.id IS NOT NULL');
    }

    const sql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    return { sql, params };
  }

  listJobs(f: JobFilters = {}): { items: JobListItem[]; total: number } {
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

  getJobDetail(sourceItemId: string): JobDetail | null {
    const r = this.db
      .prepare(`SELECT ${SELECT_COLUMNS} ${FROM_JOINS} WHERE s.id = @id`)
      .get({ id: sourceItemId }) as Row | undefined;
    if (!r) return null;
    const base = mapListItem(r);
    return {
      ...base,
      description: str(r.description),
      findingId: r.finding_id == null ? null : String(r.finding_id),
    };
  }

  /** Upsert the human-review status (and optional notes) for an item's finding. */
  setFindingStatus(
    sourceItemId: string,
    input: { status?: FindingStatus; notes?: string | null },
  ): JobDetail | null {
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
      const match = this.db
        .prepare(
          'SELECT id FROM job_matches WHERE source_item_id = ? ORDER BY matched_at DESC LIMIT 1',
        )
        .get(sourceItemId) as { id: string } | undefined;
      if (!match) {
        throw new Error('Cannot set status: this job has not been matched yet.');
      }
      this.db
        .prepare(
          `INSERT INTO findings (id, source_item_id, match_id, status, notes, created_at, updated_at)
           VALUES (@id, @source_item_id, @match_id, @status, @notes, @now, @now)`,
        )
        .run({
          id: randomUUID(),
          source_item_id: sourceItemId,
          match_id: match.id,
          status: input.status ?? 'new',
          notes: input.notes ?? null,
          now,
        });
    }

    return this.getJobDetail(sourceItemId);
  }

  /** Delete jobs (source_items) + their matches and findings. */
  deleteJobs(sourceItemIds: string[]): number {
    if (sourceItemIds.length === 0) return 0;
    const delFindings = this.db.prepare('DELETE FROM findings WHERE source_item_id = ?');
    const delMatches = this.db.prepare('DELETE FROM job_matches WHERE source_item_id = ?');
    const delItem = this.db.prepare('DELETE FROM source_items WHERE id = ?');
    const tx = this.db.transaction((ids: string[]) => {
      let deleted = 0;
      for (const id of ids) {
        delFindings.run(id); // children first (foreign_keys ON)
        delMatches.run(id);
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
    matches: number;
    strongMatches: number;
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
      matches: one('SELECT COUNT(*) AS n FROM job_matches'),
      strongMatches: one('SELECT COUNT(*) AS n FROM job_matches WHERE final_score >= 55'),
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

  /** Data for the weekly memo: matched jobs (+ status) and review-status counts. */
  getMemoData(sinceIso?: string): MemoData {
    const where = sinceIso ? 'AND m.matched_at >= @since' : '';
    const rows = this.db
      .prepare(
        `SELECT s.source, s.source_url, s.company, s.location, s.title,
           m.match_score, m.geo_tier, m.work_mode, m.final_score,
           m.reasons, m.apply_url,
           COALESCE(f.status, 'new') AS status
         FROM job_matches m
         JOIN source_items s ON s.id = m.source_item_id
         LEFT JOIN findings f ON f.id = (
           SELECT id FROM findings WHERE source_item_id = s.id ORDER BY updated_at DESC LIMIT 1
         )
         WHERE 1 = 1 ${where}
         ORDER BY m.final_score DESC`,
      )
      .all(sinceIso ? { since: sinceIso } : {}) as Row[];

    const jobs: MemoJob[] = rows.map((r) => ({
      source: String(r.source),
      sourceUrl: String(r.source_url),
      company: str(r.company),
      location: str(r.location),
      title: str(r.title) ?? '',
      matchScore: num(r.match_score),
      geoTier: num(r.geo_tier),
      workMode: String(r.work_mode ?? 'unknown'),
      finalScore: num(r.final_score),
      reasons: parseJson<string[]>(r.reasons, []),
      applyUrl: str(r.apply_url),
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

    return { jobs, statusCounts };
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

export type MemoJob = {
  source: string;
  sourceUrl: string;
  company: string | null;
  location: string | null;
  title: string;
  matchScore: number;
  geoTier: number;
  workMode: string;
  finalScore: number;
  reasons: string[];
  applyUrl: string | null;
  status: string;
};

export type MemoData = {
  jobs: MemoJob[];
  statusCounts: Record<string, number>;
};
