/**
 * Apify access behind a small interface (real HTTP vs mock).
 *
 * SAFETY: creating a client never runs anything. Actors run ONLY when a caller
 * explicitly invokes `runActor` — which only happens on an explicit user action
 * with ENABLE_APIFY + the actor flag + a token (all enforced upstream in the
 * collector/registry). Token validation (`validateToken`) hits GET /users/me and
 * never starts an actor, so it never spends credits. Tokens are sent in the
 * Authorization header and never logged.
 */
import { logger } from '../../util/logger.js';

export type ApifyRunMeta = {
  actorId: string;
  runId: string | null;
  datasetId: string | null;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  itemCount: number;
};

export interface ApifyClient {
  validateToken(): Promise<{ ok: boolean; username?: string; error?: string }>;
  runActor(
    actorId: string,
    input: unknown,
    opts?: { maxItems?: number; timeoutMs?: number },
  ): Promise<{ items: unknown[]; meta: ApifyRunMeta }>;
}

const BASE = 'https://api.apify.com/v2';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class ApifyHttpClient implements ApifyClient {
  constructor(private readonly token: string) {
    if (!token) throw new Error('Apify requires APIFY_TOKEN.');
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' };
  }

  async validateToken(): Promise<{ ok: boolean; username?: string; error?: string }> {
    try {
      const res = await fetch(`${BASE}/users/me`, { headers: this.headers() });
      if (!res.ok) return { ok: false, error: `users/me: ${res.status}` };
      const json = (await res.json()) as { data?: { username?: string } };
      return { ok: true, username: json.data?.username };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async runActor(
    actorId: string,
    input: unknown,
    opts: { maxItems?: number; timeoutMs?: number } = {},
  ): Promise<{ items: unknown[]; meta: ApifyRunMeta }> {
    const path = actorId.replace('/', '~');
    const timeoutMs = opts.timeoutMs ?? 180_000;
    const maxItems = opts.maxItems ?? 100;

    // 1) Start the actor run.
    const startRes = await fetch(`${BASE}/acts/${path}/runs`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(input ?? {}),
    });
    if (!startRes.ok) {
      const body = await startRes.text().catch(() => '');
      throw new Error(`Apify run start ${startRes.status} for ${actorId}: ${body.slice(0, 160)}`);
    }
    const started = (await startRes.json()) as {
      data?: { id?: string; defaultDatasetId?: string; status?: string; startedAt?: string };
    };
    const runId = started.data?.id ?? null;
    const datasetId = started.data?.defaultDatasetId ?? null;
    let status = started.data?.status ?? 'RUNNING';
    const startedAt = started.data?.startedAt ?? new Date().toISOString();
    logger.info('Apify actor started', { actorId, runId });

    // 2) Poll until terminal or timeout.
    const deadline = Date.now() + timeoutMs;
    let finishedAt: string | null = null;
    while (runId && !isTerminal(status)) {
      if (Date.now() > deadline) {
        status = 'TIMED-OUT-LOCAL';
        break;
      }
      await sleep(3000);
      const poll = await fetch(`${BASE}/actor-runs/${runId}`, { headers: this.headers() });
      if (!poll.ok) break;
      const pj = (await poll.json()) as { data?: { status?: string; finishedAt?: string } };
      status = pj.data?.status ?? status;
      finishedAt = pj.data?.finishedAt ?? null;
    }

    // 3) Fetch dataset items (best-effort).
    let items: unknown[] = [];
    if (datasetId) {
      const itemsRes = await fetch(
        `${BASE}/datasets/${datasetId}/items?clean=true&limit=${maxItems}`,
        { headers: this.headers() },
      );
      if (itemsRes.ok) {
        const parsed = (await itemsRes.json()) as unknown;
        if (Array.isArray(parsed)) items = parsed;
      }
    }

    return {
      items,
      meta: {
        actorId,
        runId,
        datasetId,
        status,
        startedAt,
        finishedAt,
        itemCount: items.length,
      },
    };
  }
}

function isTerminal(status: string): boolean {
  return ['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(status);
}

/** Offline mock — returns canned generic items. Used in tests and mock runs. */
export class MockApifyClient implements ApifyClient {
  validateToken(): Promise<{ ok: boolean; username?: string; error?: string }> {
    return Promise.resolve({ ok: true, username: 'mock-user' });
  }

  runActor(
    actorId: string,
    _input: unknown,
    _opts?: { maxItems?: number; timeoutMs?: number },
  ): Promise<{ items: unknown[]; meta: ApifyRunMeta }> {
    const items: unknown[] = [
      {
        title: 'Senior Angular Developer',
        company: 'Gulf Fintech Co',
        location: 'Riyadh, Saudi Arabia',
        description: 'Angular 17 + TypeScript, hybrid work, relocation package available.',
        url: 'https://example.com/jobs/1',
        salary: 'SAR 25k–35k',
      },
      {
        title: 'Frontend Engineer (Angular)',
        company: 'Cairo SaaS',
        location: 'Cairo, Egypt',
        description: 'Build our dashboard with Angular, RxJS and NgRx. Onsite in Maadi.',
        url: 'https://example.com/jobs/2',
      },
    ];
    return Promise.resolve({
      items,
      meta: {
        actorId,
        runId: 'mock-run',
        datasetId: 'mock-dataset',
        status: 'SUCCEEDED',
        startedAt: '1970-01-01T00:00:00.000Z',
        finishedAt: '1970-01-01T00:00:05.000Z',
        itemCount: items.length,
      },
    });
  }
}
