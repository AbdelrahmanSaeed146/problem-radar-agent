/**
 * Load and validate the JSON config files in `config/`.
 *
 * Configs live OUTSIDE `src` on purpose: they are meant to be edited by hand
 * (subreddits, keywords, scoring thresholds) without recompiling. They are read
 * at runtime from `${CONFIG_DIR}` (defaults to `<cwd>/config`).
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

export const SourcesSchema = z.object({
  reddit: z.object({
    enabled: z.boolean(),
    subreddits: z.array(z.string()),
    sort: z.string().default('new'),
    timeRange: z.string().default('day'),
    maxPostsPerSubreddit: z.number().int().positive().default(30),
    maxCommentsPerPost: z.number().int().nonnegative().default(5),
  }),
  hackernews: z
    .object({
      enabled: z.boolean(),
      queries: z.array(z.string()).default([]),
    })
    .optional(),
  googleAlerts: z
    .object({
      enabled: z.boolean(),
      mode: z.string().default('manual-import'),
    })
    .optional(),
  apify: z
    .object({
      enabled: z.boolean(),
      actors: z.array(z.string()).default([]),
    })
    .optional(),
});

export const ScoringSchema = z.object({
  weights: z.object({
    pain_score: z.number(),
    money_signal_score: z.number(),
    urgency_score: z.number(),
    frequency_signal_score: z.number(),
    solo_feasibility_score: z.number(),
    egypt_fit_score: z.number(),
  }),
  minFinalScoreForReport: z.number(),
  minPainScore: z.number(),
  minMoneySignalScore: z.number(),
  maxDailyFindings: z.number().int().positive(),
  maxWeeklyFindings: z.number().int().positive(),
});

/** Per-actor Apify config: actorId plus arbitrary actor-specific params. */
export const ApifyActorsSchema = z.record(z.string(), z.record(z.string(), z.unknown()));

export type Keywords = z.infer<typeof KeywordsSchema>;
export type ExcludeKeywords = z.infer<typeof ExcludeKeywordsSchema>;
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
