/**
 * Dashboard run service — wires resolved settings + mock/real clients into the
 * pipeline runner. Mock mode injects offline clients for every source (safe,
 * free, no credentials); auto mode uses live clients where configured.
 */
import type { ServerContext } from './context.js';
import { buildMatcher, buildTelegram } from '../pipeline/clients.js';
import { getAllCollectors } from '../sources/registry.js';
import { MockRssClient } from '../sources/rss/rssClient.js';
import { MockGreenhouseClient } from '../sources/greenhouse/greenhouseClient.js';
import { MockLeverClient } from '../sources/lever/leverClient.js';
import { MockApifyClient } from '../sources/apify/apifyClient.js';
import { runPipeline, type RunnerSummary } from '../pipeline/runner.js';
import type { SourceCollector } from '../sources/SourceCollector.js';
import type { Env } from '../config/validateEnv.js';

function collectorsForMode(env: Env, mock: boolean): SourceCollector[] {
  if (mock) {
    return getAllCollectors(env, {
      rssClient: new MockRssClient(),
      greenhouseClient: new MockGreenhouseClient(),
      leverClient: new MockLeverClient(),
      apifyClient: new MockApifyClient(),
    });
  }
  return getAllCollectors(env);
}

export function runDashboardPipeline(
  ctx: ServerContext,
  opts: { mock: boolean; hours?: number; sourceNames?: string[]; includePaid?: boolean },
): Promise<RunnerSummary> {
  const env = ctx.resolveEnv();
  const config = ctx.reloadConfig();
  const matcher = buildMatcher(env, { mock: opts.mock });
  const telegram = buildTelegram(env, { mock: opts.mock });
  const collectors = collectorsForMode(env, opts.mock);
  const hours = opts.hours && opts.hours > 0 ? opts.hours : 48;
  const since = new Date(Date.now() - hours * 3600 * 1000);

  return runPipeline(
    {
      env,
      config,
      repo: ctx.repo,
      collectors,
      matcher,
      telegram,
      cvText: ctx.profile.getCvText(),
      preferences: ctx.profile.getPreferences(),
      since,
      mode: opts.mock ? 'mock' : 'auto',
    },
    { sourceNames: opts.sourceNames, includePaid: opts.includePaid },
  );
}
