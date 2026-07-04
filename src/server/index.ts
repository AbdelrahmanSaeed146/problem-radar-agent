/**
 * Local dashboard server.
 *
 * Run with: `npm run dashboard` (or `npm run dev` for auto-reload).
 *
 * Serves the static frontend from `public/` and a JSON API under `/api`. It is
 * local-only and unauthenticated by design — a single-user personal tool. It
 * never makes external calls on startup; live provider calls happen only when
 * you trigger a run or a connection test from the UI.
 */
import express, {
  type NextFunction,
  type Request,
  type Response,
  type ErrorRequestHandler,
} from 'express';
import { resolve } from 'node:path';
import { createServerContext } from './context.js';
import { createApiRouter } from './routes.js';
import { logger } from '../util/logger.js';

function main(): void {
  const ctx = createServerContext();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' })); // headroom for base64 CV uploads

  app.use('/api', createApiRouter(ctx));

  const publicDir = resolve(process.cwd(), 'public');
  app.use(express.static(publicDir));

  // SPA fallback for any non-API GET (defensive — the app uses hash routing).
  app.get(/^\/(?!api\/).*/, (_req: Request, res: Response) => {
    res.sendFile(resolve(publicDir, 'index.html'));
  });

  const errorHandler: ErrorRequestHandler = (
    err: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    logger.error('API error', { error: err instanceof Error ? err.message : String(err) });
    if (res.headersSent) return;
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error' });
  };
  app.use(errorHandler);

  const port = ctx.baseEnv.DASHBOARD_PORT;
  app.listen(port, () => {
    logger.info('Job Hunter dashboard running', { url: `http://localhost:${port}` });
    // Plain, copy-pasteable line for the terminal.
    console.log(`\n  Job Hunter dashboard → http://localhost:${port}\n`);
  });
}

main();
