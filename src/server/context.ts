/**
 * Shared server context: one open DB connection plus the data-access, settings
 * and profile services the routes depend on.
 *
 * The dashboard is a long-running local process, so it keeps a single SQLite
 * connection open (WAL + a busy timeout so a concurrent CLI run doesn't error).
 */
import { getEnv, type Env } from '../config/validateEnv.js';
import { loadConfig, resetConfigCache, type AppConfig } from '../config/loadConfig.js';
import { openDb, type Db } from '../storage/db.js';
import { runMigrations } from '../storage/migrations.js';
import { Repository } from '../storage/repository.js';
import { DashboardRepo } from '../storage/dashboardRepo.js';
import { SettingsService } from '../settings/settingsService.js';
import { ProfileService } from '../profile/profileService.js';

export type RunState = {
  inProgress: boolean;
  startedAt: string | null;
  last: unknown | null;
};

export type ServerContext = {
  db: Db;
  repo: Repository;
  dash: DashboardRepo;
  settings: SettingsService;
  profile: ProfileService;
  baseEnv: Env;
  /** Validated env merged from defaults + .env + local settings/secrets. */
  resolveEnv(): Env;
  /** Re-read config files from disk (scoring/keywords/sources). */
  reloadConfig(): AppConfig;
  run: RunState;
};

export function createServerContext(): ServerContext {
  const baseEnv = getEnv();
  const db = openDb(baseEnv.DATABASE_URL);
  db.pragma('busy_timeout = 5000');
  runMigrations(db);

  const settings = new SettingsService();

  return {
    db,
    repo: new Repository(db),
    dash: new DashboardRepo(db),
    settings,
    profile: new ProfileService(),
    baseEnv,
    resolveEnv: () => settings.resolveEnv(),
    reloadConfig: () => {
      resetConfigCache();
      return loadConfig();
    },
    run: { inProgress: false, startedAt: null, last: null },
  };
}
