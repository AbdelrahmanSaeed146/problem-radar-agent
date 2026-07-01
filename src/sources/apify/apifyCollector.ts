/**
 * Apify collectors — one SourceCollector per actor, all PAID and OFF by default.
 *
 * A collector is `enabled` only when: ENABLE_APIFY (master) + the actor's flag +
 * an Apify token are all set. Even then it never runs on its own — it runs only
 * when the pipeline runner is explicitly told to run that source (an explicit
 * user click). Daily "run all" excludes paid collectors, so nothing here can
 * spend credits by accident.
 */
import type { Env } from '../../config/validateEnv.js';
import type { AppConfig } from '../../config/loadConfig.js';
import { logger } from '../../util/logger.js';
import type { CollectResult, SourceCollector, SourceCollectInput } from '../SourceCollector.js';
import { ApifyHttpClient, type ApifyClient } from './apifyClient.js';
import {
  APIFY_ACTORS,
  getActorConfig,
  getActorDef,
  type ApifyActorDef,
  type BuiltInput,
} from './actors.js';

export class ApifyCollector implements SourceCollector {
  readonly name: string;
  readonly source = 'apify' as const;
  readonly costClass = 'paid' as const;
  readonly enabled: boolean;

  constructor(
    private readonly def: ApifyActorDef,
    private readonly client: ApifyClient | undefined,
    enabled: boolean,
  ) {
    this.name = def.sourceName;
    this.enabled = enabled;
  }

  async collect(input: SourceCollectInput): Promise<CollectResult> {
    const empty = (errors: string[], costNote?: string): CollectResult => ({
      source: this.source,
      candidates: [],
      collected: 0,
      kept: 0,
      errors,
      costNote,
    });

    const cfg = getActorConfig(input.config.apifyActors, this.def.key);
    const built = this.def.buildInput(cfg);

    if (input.dryRun) {
      logger.info('Apify dry-run (no actor started)', { actor: this.def.sourceName });
      return { ...empty([], `dry-run: ${built.actorId}`), metadata: { preview: built } };
    }
    if (!this.client) {
      return empty(['Apify client not configured (missing APIFY_TOKEN).']);
    }
    if (!built.ready) {
      return empty([built.reason ?? 'Actor is not configured.']);
    }

    try {
      const { items, meta } = await this.client.runActor(built.actorId, built.input, {
        maxItems: built.maxItems,
      });
      const candidates = this.def.normalize(items, this.def.sourceName);
      logger.info('Apify collection done', {
        actor: this.def.sourceName,
        runId: meta.runId,
        items: items.length,
        kept: candidates.length,
      });
      return {
        source: this.source,
        candidates,
        collected: items.length,
        kept: candidates.length,
        errors: [],
        costNote: `apify:${meta.itemCount} items`,
        metadata: { ...meta },
      };
    } catch (err) {
      return empty([`Apify run failed: ${err instanceof Error ? err.message : String(err)}`]);
    }
  }
}

/** Build a collector for every Apify actor, each gated independently. */
export function makeApifyCollectors(env: Env, client?: ApifyClient): ApifyCollector[] {
  const hasToken = env.APIFY_TOKEN.trim() !== '';
  const resolved = client ?? (hasToken ? new ApifyHttpClient(env.APIFY_TOKEN) : undefined);
  return APIFY_ACTORS.map((def) => {
    const flagOn = env[def.flag] === true;
    const enabled = env.ENABLE_APIFY && flagOn && resolved !== undefined;
    return new ApifyCollector(def, resolved, enabled);
  });
}

/** Dry-run preview of the exact input a given Apify source would send. */
export function previewApifyActor(config: AppConfig, sourceName: string): BuiltInput | null {
  const def = getActorDef(sourceName);
  if (!def) return null;
  return def.buildInput(getActorConfig(config.apifyActors, def.key));
}
