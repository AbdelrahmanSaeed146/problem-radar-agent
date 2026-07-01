/**
 * Dashboard JSON API (Phase 5–7).
 *
 * All routes are local-only and unauthenticated by design (single-user personal
 * tool). Secrets are never returned in the clear — the settings routes go
 * through SettingsService, which masks them.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import type { ServerContext } from './context.js';
import { runConnectionTest, type TestService } from './connectionTests.js';
import {
  FINDING_STATUSES,
  SORT_KEYS,
  type ProblemFilters,
  type SortKey,
} from '../storage/dashboardRepo.js';
import { SETTING_GROUPS, type FieldState } from '../settings/settingsService.js';
import {
  MANUAL_SOURCE_TYPES,
  runManualImport,
  type ManualSourceType,
} from '../sources/manual/manualImport.js';
import { buildClassifier, buildTelegram } from '../pipeline/clients.js';
import { runDashboardPipeline } from './runService.js';
import { buildSourceCatalog } from './sourceCatalog.js';
import { generateWeeklyMemo } from '../reports/weeklyMemo.js';
import { previewApifyActor } from '../sources/apify/apifyCollector.js';
import { sendReport } from '../reports/telegramClient.js';
import { logger } from '../util/logger.js';
import type { Env } from '../config/validateEnv.js';
import type { FindingStatus } from '../types.js';

const PRODUCT_TYPES = [
  'software',
  'saas',
  'template',
  'service',
  'physical_product',
  'digital_product',
  'local_service',
  'content_product',
];

const TEST_SERVICES: TestService[] = ['ai', 'reddit', 'telegram', 'apify'];

function qStr(v: unknown): string | undefined {
  if (typeof v === 'string' && v.trim() !== '') return v.trim();
  return undefined;
}
function qNum(v: unknown): number | undefined {
  const s = qStr(v);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}
function qBool(v: unknown): boolean | undefined {
  const s = qStr(v);
  if (s === undefined) return undefined;
  return ['1', 'true', 'yes', 'on'].includes(s.toLowerCase());
}

/** Wrap an async handler so rejections become 500s instead of crashing. */
function wrap(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };
}

function serviceStatus(env: Env) {
  return {
    ai: { configured: env.AI_API_KEY.trim() !== '', enabled: true },
    reddit: {
      configured: env.REDDIT_CLIENT_ID.trim() !== '' && env.REDDIT_CLIENT_SECRET.trim() !== '',
      enabled: env.ENABLE_REDDIT,
    },
    telegram: { configured: env.TELEGRAM_BOT_TOKEN.trim() !== '', enabled: env.ENABLE_TELEGRAM },
    apify: { configured: env.APIFY_TOKEN.trim() !== '', enabled: env.ENABLE_APIFY },
    manualImport: { configured: true, enabled: env.ENABLE_MANUAL_IMPORT },
    hackernews: { configured: true, enabled: env.ENABLE_HN },
    googleAlerts: { configured: true, enabled: env.ENABLE_GOOGLE_ALERTS },
  };
}

function parseFilters(req: Request): ProblemFilters {
  const status = qStr(req.query.status);
  const sort = qStr(req.query.sort);
  let from = qStr(req.query.from);
  let to = qStr(req.query.to);
  if (from && from.length === 10) from = `${from}T00:00:00.000Z`;
  if (to && to.length === 10) to = `${to}T23:59:59.999Z`;
  return {
    source: qStr(req.query.source),
    status:
      status && (FINDING_STATUSES as string[]).includes(status)
        ? (status as FindingStatus)
        : undefined,
    minScore: qNum(req.query.minScore),
    from,
    to,
    productType: qStr(req.query.productType),
    keyword: qStr(req.query.keyword),
    isProblem: qBool(req.query.isProblem),
    hasEvidence: qBool(req.query.hasEvidence),
    classifiedOnly: qBool(req.query.classifiedOnly),
    sort: sort && (SORT_KEYS as readonly string[]).includes(sort) ? (sort as SortKey) : undefined,
    limit: qNum(req.query.limit),
    offset: qNum(req.query.offset),
  };
}

export function createApiRouter(ctx: ServerContext): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/stats', (_req, res) => {
    res.json(ctx.dash.getStats());
  });

  router.get('/meta', (_req, res) => {
    res.json({
      sources: ctx.dash.distinctSources(),
      findingStatuses: FINDING_STATUSES,
      sortKeys: SORT_KEYS,
      productTypes: PRODUCT_TYPES,
      manualSourceTypes: MANUAL_SOURCE_TYPES,
      services: serviceStatus(ctx.resolveEnv()),
    });
  });

  // ---- Problems -----------------------------------------------------------
  router.get('/problems', (req, res) => {
    const filters = parseFilters(req);
    const { items, total } = ctx.dash.listProblems(filters);
    res.json({ items, total, limit: filters.limit ?? 50, offset: filters.offset ?? 0 });
  });

  router.get('/problems/:id', (req, res) => {
    const detail = ctx.dash.getProblemDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.json(detail);
  });

  router.patch('/problems/:id/status', (req, res) => {
    const body = (req.body ?? {}) as { status?: string; notes?: string | null };
    if (body.status !== undefined && !(FINDING_STATUSES as string[]).includes(body.status)) {
      res.status(400).json({ error: `Invalid status. Allowed: ${FINDING_STATUSES.join(', ')}` });
      return;
    }
    try {
      const detail = ctx.dash.setFindingStatus(req.params.id, {
        status: body.status as FindingStatus | undefined,
        notes: body.notes,
      });
      if (!detail) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.json(detail);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Bulk-delete problems (source items + their classifications/findings).
  router.post('/problems/delete', (req, res) => {
    const ids = (req.body as { ids?: unknown })?.ids;
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) {
      res.status(400).json({ error: 'Body must be { ids: string[] }.' });
      return;
    }
    const deleted = ctx.dash.deleteProblems(ids as string[]);
    res.json({ deleted });
  });

  router.delete('/problems/:id', (req, res) => {
    const deleted = ctx.dash.deleteProblems([req.params.id ?? '']);
    res.json({ deleted });
  });

  // ---- Runs & Reports -----------------------------------------------------
  router.get('/runs', (_req, res) => {
    res.json({ runs: ctx.dash.listRuns() });
  });

  router.get('/reports', (_req, res) => {
    res.json({ reports: ctx.dash.listReports() });
  });

  router.get('/reports/:id', (req, res) => {
    const report = ctx.dash.getReport(req.params.id);
    if (!report) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.json(report);
  });

  // ---- Settings -----------------------------------------------------------
  router.get('/settings', (_req, res) => {
    const fields = ctx.settings.getFieldStates();
    const groups = SETTING_GROUPS.map((g) => ({
      ...g,
      fields: fields.filter((f: FieldState) => f.group === g.key),
    }));
    const env = ctx.resolveEnv();
    res.json({
      groups,
      scoring: ctx.reloadConfig().scoring,
      services: serviceStatus(env),
    });
  });

  router.post('/settings', (req, res) => {
    const patch = (req.body ?? {}) as Record<string, unknown>;
    const result = ctx.settings.save(patch);
    logger.info('Settings saved', {
      settings: result.savedSettings,
      secretsChanged: result.savedSecrets.length, // count only — never the values
    });
    res.json({ ok: true, ...result, fields: ctx.settings.getFieldStates() });
  });

  router.post('/settings/clear-secret', (req, res) => {
    const key = qStr((req.body as { key?: string })?.key);
    if (!key) {
      res.status(400).json({ error: 'Missing key' });
      return;
    }
    const cleared = ctx.settings.clearSecret(key);
    res.json({ ok: true, cleared, fields: ctx.settings.getFieldStates() });
  });

  // ---- Connection tests (user-triggered only) -----------------------------
  router.post(
    '/test/:service',
    wrap(async (req, res) => {
      const service = req.params.service as TestService;
      if (!TEST_SERVICES.includes(service)) {
        res.status(400).json({ error: `Unknown service. Allowed: ${TEST_SERVICES.join(', ')}` });
        return;
      }
      const result = await runConnectionTest(service, ctx.resolveEnv());
      res.json(result);
    }),
  );

  // ---- Sources catalog ----------------------------------------------------
  router.get('/sources', (_req, res) => {
    const env = ctx.resolveEnv();
    const config = ctx.reloadConfig();
    const sources = buildSourceCatalog(env, config, ctx.dash.latestSourceRuns());
    res.json({ sources, runInProgress: ctx.run.inProgress });
  });

  // Dry-run preview of the exact input an Apify actor would send (no run).
  router.get('/apify/preview/:source', (req, res) => {
    const preview = previewApifyActor(ctx.reloadConfig(), req.params.source);
    if (!preview) {
      res.status(404).json({ error: 'Unknown Apify source.' });
      return;
    }
    res.json(preview);
  });

  // ---- Run the full daily pipeline (all enabled FREE sources) --------------
  router.post(
    '/run/daily',
    wrap(async (req, res) => {
      if (ctx.run.inProgress) {
        res.status(409).json({ error: 'A run is already in progress.' });
        return;
      }
      const body = (req.body ?? {}) as { mode?: string; hours?: number };
      const mock = body.mode === 'mock';
      ctx.run.inProgress = true;
      ctx.run.startedAt = new Date().toISOString();
      try {
        const summary = await runDashboardPipeline(ctx, { mock, hours: body.hours });
        ctx.run.last = { at: new Date().toISOString(), mode: mock ? 'mock' : 'auto', summary };
        res.json({ mode: mock ? 'mock' : 'auto', summary });
      } finally {
        ctx.run.inProgress = false;
      }
    }),
  );

  // ---- Run a single source ------------------------------------------------
  router.post(
    '/run/source/:name',
    wrap(async (req, res) => {
      if (ctx.run.inProgress) {
        res.status(409).json({ error: 'A run is already in progress.' });
        return;
      }
      const name = req.params.name;
      if (!name) {
        res.status(400).json({ error: 'Missing source name.' });
        return;
      }
      const body = (req.body ?? {}) as { mode?: string; hours?: number };
      const mock = body.mode === 'mock';
      ctx.run.inProgress = true;
      ctx.run.startedAt = new Date().toISOString();
      try {
        const summary = await runDashboardPipeline(ctx, {
          mock,
          hours: body.hours,
          sourceNames: [name],
          includePaid: true, // a single-source run may target a paid (Apify) source
        });
        ctx.run.last = { at: new Date().toISOString(), mode: mock ? 'mock' : 'auto', summary };
        res.json({ mode: mock ? 'mock' : 'auto', source: name, summary });
      } finally {
        ctx.run.inProgress = false;
      }
    }),
  );

  // ---- Generate the weekly memo (no AI / Telegram required) ----------------
  router.post(
    '/run/weekly',
    wrap(async (req, res) => {
      const env = ctx.resolveEnv();
      const body = (req.body ?? {}) as { days?: number; send?: boolean };
      const sinceIso =
        typeof body.days === 'number' && body.days > 0
          ? new Date(Date.now() - body.days * 86_400_000).toISOString()
          : undefined;
      const { reportId, memo } = generateWeeklyMemo({
        dash: ctx.dash,
        repo: ctx.repo,
        tz: env.TZ,
        sinceIso,
      });
      let telegramSent = false;
      if (body.send) {
        try {
          await sendReport(buildTelegram(env, {}), memo.body);
          ctx.repo.markReportSent(reportId);
          telegramSent = true;
        } catch (err) {
          logger.warn('Weekly memo not sent (optional)', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      res.json({
        reportId,
        title: memo.title,
        body: memo.body,
        themeCount: memo.themeCount,
        problemCount: memo.problemCount,
        telegramSent,
      });
    }),
  );

  // ---- Manual import ------------------------------------------------------
  router.post(
    '/import',
    wrap(async (req, res) => {
      const env = ctx.resolveEnv();
      if (!env.ENABLE_MANUAL_IMPORT) {
        res.status(403).json({ error: 'Manual import is disabled in settings.' });
        return;
      }
      const body = (req.body ?? {}) as {
        sourceType?: string;
        url?: string;
        rawText?: string;
        tags?: string;
        splitEntries?: boolean;
        mode?: string;
      };
      const rawText = (body.rawText ?? '').trim();
      if (rawText === '') {
        res.status(400).json({ error: 'rawText is required.' });
        return;
      }
      const allowed = MANUAL_SOURCE_TYPES.map((t) => t.value);
      const sourceType = (allowed as string[]).includes(body.sourceType ?? '')
        ? (body.sourceType as ManualSourceType)
        : 'other';

      const classifier = buildClassifier(env, { mock: body.mode === 'mock' });
      const config = ctx.reloadConfig();
      const result = await runManualImport(
        {
          sourceType,
          url: body.url,
          rawText,
          tags: body.tags,
          splitEntries: body.splitEntries,
        },
        { repo: ctx.repo, classifier, config },
      );
      res.json(result);
    }),
  );

  return router;
}
