/**
 * Load and validate the JSON config files in `config/`.
 *
 * Configs live OUTSIDE `src` on purpose: they are meant to be edited by hand
 * (job feeds, keywords, geo-tier weights) without recompiling. They are read at
 * runtime from `${CONFIG_DIR}` (defaults to `<cwd>/config`).
 *
 * Sources are fully config-driven: adding a new RSS/JSON feed or a Greenhouse/
 * Lever board slug in sources.json needs NO code change.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

export const KeywordsSchema = z.object({
  include: z.object({
    ar: z.array(z.string()).default([]),
    en: z.array(z.string()).default([]),
  }),
});

export const ExcludeKeywordsSchema = z.object({
  exclude: z.array(z.string()).default([]),
});

/** One RSS/JSON job feed. `type` selects the parser (RSS 2.0 XML vs JSON list). */
export const RssFeedSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['rss', 'json']),
  url: z.string().url(),
  /** Optional tag hints applied to every item from this feed. */
  tags: z.array(z.string()).default([]),
});

export const SourcesSchema = z
  .object({
    rss: z
      .object({
        enabled: z.boolean(),
        feeds: z.array(RssFeedSchema).default([]),
      })
      .optional(),
    greenhouse: z
      .object({
        enabled: z.boolean(),
        boards: z.array(z.string()).default([]),
      })
      .optional(),
    lever: z
      .object({
        enabled: z.boolean(),
        boards: z.array(z.string()).default([]),
      })
      .optional(),
    apify: z
      .object({
        enabled: z.boolean(),
        actors: z.array(z.string()).default([]),
      })
      .optional(),
  })
  // Allow a leading "_comment" key (JSON has no comments) and forward-compat keys.
  .passthrough();

/** One geo tier: a display weight plus the country/city needles that map to it. */
export const TierSchema = z.object({
  weight: z.number(),
  countries: z.array(z.string()).default([]),
});

export const ScoringSchema = z.object({
  tiers: z.object({
    tier1: TierSchema, // Egypt
    tier2: TierSchema, // Gulf / MENA
    tier3: TierSchema, // international / remote (default)
  }),
  /** Arabic/Egyptian-relevant + role/tech terms that boost the final rank. */
  boostKeywords: z.array(z.string()).default([]),
  boostPerKeyword: z.number().default(2),
  maxBoost: z.number().default(12),
  /** A job needs a final score at/above this (0–100) to make the report. */
  minMatchScoreForReport: z.number(),
  maxDailyFindings: z.number().int().positive(),
  maxWeeklyFindings: z.number().int().positive(),
});

/** Per-actor Apify config: actorId plus arbitrary actor-specific params. */
export const ApifyActorsSchema = z.record(z.string(), z.record(z.string(), z.unknown()));

export type Keywords = z.infer<typeof KeywordsSchema>;
export type ExcludeKeywords = z.infer<typeof ExcludeKeywordsSchema>;
export type RssFeed = z.infer<typeof RssFeedSchema>;
export type Sources = z.infer<typeof SourcesSchema>;
export type Scoring = z.infer<typeof ScoringSchema>;
export type ApifyActorsConfig = z.infer<typeof ApifyActorsSchema>;

export type AppConfig = {
  keywords: Keywords;
  exclude: ExcludeKeywords;
  sources: Sources;
  scoring: Scoring;
  apifyActors: ApifyActorsConfig;
};

function configDir(): string {
  return process.env.CONFIG_DIR ?? resolve(process.cwd(), 'config');
}

function readJsonFile<S extends z.ZodTypeAny>(fileName: string, schema: S): z.infer<S> {
  const fullPath = resolve(configDir(), fileName);
  let text: string;
  try {
    text = readFileSync(fullPath, 'utf8');
  } catch {
    throw new Error(`Could not read config file: ${fullPath}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new Error(`Config file is not valid JSON: ${fullPath}\n${(err as Error).message}`);
  }

  const result = schema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid config in ${fileName}:\n${issues}`);
  }
  return result.data;
}

/** Read an OPTIONAL config file; return `fallback` if it's absent. */
function readJsonFileOptional<S extends z.ZodTypeAny>(
  fileName: string,
  schema: S,
  fallback: z.infer<S>,
): z.infer<S> {
  if (!existsSync(resolve(configDir(), fileName))) return fallback;
  return readJsonFile(fileName, schema);
}

let cached: AppConfig | undefined;

/** Load + validate all config files (memoized). */
export function loadConfig(): AppConfig {
  if (cached) return cached;
  const config: AppConfig = {
    keywords: readJsonFile('keywords.json', KeywordsSchema),
    exclude: readJsonFile('exclude-keywords.json', ExcludeKeywordsSchema),
    sources: readJsonFile('sources.json', SourcesSchema),
    scoring: readJsonFile('scoring.json', ScoringSchema),
    apifyActors: readJsonFileOptional('apify.json', ApifyActorsSchema, {}),
  };
  cached = config;
  return config;
}

/** Clear the memoized config (useful in tests). */
export function resetConfigCache(): void {
  cached = undefined;
}
