/**
 * Write-path data access for the job hunter.
 *
 * Responsibilities: persist normalized job postings (deduped by content_hash),
 * look up existing hashes, query unmatched postings for the AI matcher, persist
 * matches, and track runs.
 *
 * Notes:
 *  - Dedup is enforced at the DB layer (UNIQUE content_hash) + INSERT OR IGNORE,
 *    so repeated runs never create duplicates.
 *  - Tags are stored as a JSON array in `source_items.tags`.
 */
import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import type {
  GeoTier,
  JobMatch,
  JobPosting,
  Language,
  ReportType,
  RunType,
  SourceKind,
  WorkMode,
} from '../types.js';

export type RunStatus = 'running' | 'success' | 'error';

type SourceItemRow = {
  id: string;
  source: string;
  source_url: string;
  apply_url: string | null;
  source_created_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  title: string | null;
  company: string | null;
  location: string | null;
  work_mode: string | null;
  description: string | null;
  snippet: string | null;
  tags: string | null;
  salary: string | null;
  language: string | null;
  content_hash: string;
  status: string;
};

function parseTags(json: string | null): string[] | undefined {
  if (!json) return undefined;
  try {
    const arr = JSON.parse(json) as unknown;
    if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === 'string');
  } catch {
    /* ignore malformed tags */
  }
  return undefined;
}

function rowToJob(r: SourceItemRow): JobPosting {
  return {
    id: r.id,
    source: r.source as SourceKind,
    sourceUrl: r.source_url,
    applyUrl: r.apply_url ?? undefined,
    sourceCreatedAt: r.source_created_at ?? undefined,
    firstSeenAt: r.first_seen_at,
    title: r.title ?? '',
    company: r.company ?? undefined,
    location: r.location ?? undefined,
    workModeRaw: (r.work_mode as WorkMode | null) ?? undefined,
    description: r.description ?? undefined,
    snippet: r.snippet ?? undefined,
    tags: parseTags(r.tags),
    salary: r.salary ?? undefined,
    language: (r.language as Language | null) ?? undefined,
    contentHash: r.content_hash,
  };
}

export class Repository {
  constructor(private readonly db: Db) {}

  /** Insert postings, ignoring any whose content_hash already exists. */
  insertJobs(items: JobPosting[]): { inserted: number; skipped: number } {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO source_items
        (id, source, source_url, apply_url, source_created_at, first_seen_at, last_seen_at,
         title, company, location, work_mode, description, snippet, tags, salary,
         language, raw_json, content_hash, status)
      VALUES
        (@id, @source, @source_url, @apply_url, @source_created_at, @first_seen_at, @last_seen_at,
         @title, @company, @location, @work_mode, @description, @snippet, @tags, @salary,
         @language, @raw_json, @content_hash, @status)
    `);

    let inserted = 0;
    const tx = this.db.transaction((rows: JobPosting[]) => {
      const now = new Date().toISOString();
      for (const j of rows) {
        const info = stmt.run({
          id: j.id,
          source: j.source,
          source_url: j.sourceUrl,
          apply_url: j.applyUrl ?? null,
          source_created_at: j.sourceCreatedAt ?? null,
          first_seen_at: j.firstSeenAt || now,
          last_seen_at: now,
          title: j.title ?? null,
          company: j.company ?? null,
          location: j.location ?? null,
          work_mode: j.workModeRaw ?? null,
          description: j.description ?? null,
          snippet: j.snippet ?? null,
          tags: j.tags && j.tags.length > 0 ? JSON.stringify(j.tags) : null,
          salary: j.salary ?? null,
          language: j.language ?? null,
          raw_json: null,
          content_hash: j.contentHash,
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

  /** Postings that have no match yet (for the AI matcher). */
  getUnmatchedJobs(limit?: number): JobPosting[] {
    const base = `
      SELECT s.*
      FROM source_items s
      LEFT JOIN job_matches m ON m.source_item_id = s.id
      WHERE m.id IS NULL AND s.status != 'rejected'
      ORDER BY s.first_seen_at DESC
    `;
    const rows = (
      limit !== undefined
        ? this.db.prepare(`${base} LIMIT ?`).all(limit)
        : this.db.prepare(base).all()
    ) as SourceItemRow[];
    return rows.map(rowToJob);
  }

  /** Total number of stored postings (diagnostics/reporting). */
  countSourceItems(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM source_items').get() as { n: number };
    return row.n;
  }

  /** Persist a match for a job posting. Returns the match id. */
  insertMatch(input: {
    sourceItemId: string;
    match: JobMatch;
    finalScore: number;
    geoTier: GeoTier;
    aiProvider: string;
    aiModel: string;
    aiRawJson?: string | null;
  }): string {
    const id = randomUUID();
    const m = input.match;
    this.db
      .prepare(
        `INSERT INTO job_matches
          (id, source_item_id, matched_at, match_score, geo_tier, work_mode, final_score,
           reasons, red_flags, apply_url, ai_provider, ai_model, ai_raw_json)
         VALUES
          (@id, @source_item_id, @matched_at, @match_score, @geo_tier, @work_mode, @final_score,
           @reasons, @red_flags, @apply_url, @ai_provider, @ai_model, @ai_raw_json)`,
      )
      .run({
        id,
        source_item_id: input.sourceItemId,
        matched_at: new Date().toISOString(),
        match_score: m.match_score,
        geo_tier: input.geoTier,
        work_mode: m.work_mode,
        final_score: input.finalScore,
        reasons: JSON.stringify(m.reasons),
        red_flags: JSON.stringify(m.red_flags),
        apply_url: m.apply_url,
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
