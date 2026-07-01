# Personal Problem Radar Agent

A **private, local-first** market-research tool. It collects posts/comments from
online sources (Reddit first), filters and deduplicates them, asks an AI to
classify which ones are **real, monetizable problems**, scores them, and sends a
daily **Top 5** report to Telegram.

It is **not** a SaaS, not a product, and has **no dashboard**. It is a personal
research assistant you run on your own machine. Anyone can clone it and run their
own copy locally with their own keys.

> The tool does not make money by itself. It tells you where to dig. The money
> comes from interviews, manual MVP tests, and pre-selling a solution.

---

## Status

This repo is being built **phase by phase** (see
`../Personal_Problem_Radar_Agent_Project_Plan (1).md`).

- ✅ **Phase 0 — Project setup** (this commit): TypeScript/Node project,
  configs, env validation, SQLite schema + migrations, logger, tests.
- ⬜ Phase 1 — AI classifier (NaraRouter, OpenAI-compatible) + Zod validation
- ⬜ Phase 2 — Reddit collector
- ⬜ Phase 3 — Storage + deduplication
- ⬜ Phase 4 — Daily pipeline → Telegram Top 5
- ⬜ Later — weekly memo, Google Alerts import, HN, etc.

---

## Requirements

- **Node.js 20 LTS or 22 LTS** (developed on Node 22). Check with `node -v`.
- npm 10+.

`better-sqlite3` ships prebuilt binaries for these Node LTS versions, so you do
**not** need a C/C++ build toolchain on a normal setup.

---

## Quick start

```bash
# 1. install dependencies
npm install

# 2. create your local secrets file (never committed)
cp .env.example .env          # macOS/Linux
# Copy-Item .env.example .env # Windows PowerShell

# 3. create the local SQLite database
npm run migrate

# 4. sanity-check the build + tests
npm run build
npm run lint
npm test
```

After Phase 0 there are no live integrations yet — `npm run migrate` creating
`data/problem-radar.db` plus green build/lint/test is the milestone.

---

## npm scripts

| Script                 | What it does                                              |
| ---------------------- | -------------------------------------------------------- |
| `npm run build`        | Type-check + compile TypeScript to `dist/`               |
| `npm run typecheck`    | Type-check only (no emit)                                |
| `npm run lint`         | ESLint over `src`                                        |
| `npm run format`       | Prettier write                                           |
| `npm test`             | Run vitest smoke tests once                              |
| `npm run migrate`      | Create/upgrade the SQLite database                       |
| `npm run test:ai`      | _(Phase 1)_ send one sample post to the AI classifier    |
| `npm run test:reddit`  | _(Phase 2)_ fetch real Reddit posts                      |
| `npm run test:telegram`| _(Phase 4)_ send a test Telegram message                 |
| `npm run run:daily`    | _(Phase 4)_ full daily pipeline                          |
| `npm run run:weekly`   | _(Phase 7)_ weekly opportunity memo                      |

Scripts marked _(Phase N)_ are wired but their command files arrive in that phase.

---

## Project layout (so far)

```
problem-radar-agent/
  config/                 # hand-editable JSON (no rebuild needed)
    keywords.json
    exclude-keywords.json
    sources.json
    scoring.json
  data/                   # local SQLite db lives here (git-ignored)
  src/
    config/
      validateEnv.ts      # env loading + Zod validation
      loadConfig.ts       # config/*.json loading + validation
    storage/
      db.ts               # SQLite connection
      schema.ts           # table definitions
      migrations.ts       # `npm run migrate` entrypoint
    util/
      logger.ts           # tiny leveled logger
    types.ts              # shared domain types
  tests/                  # vitest smoke tests
  .env.example            # copy to .env (never commit .env)
```

---

## Configuration

Tweak behavior by editing the JSON files in `config/` — no recompile required:

- `keywords.json` — Arabic/English include keywords for the pre-AI filter.
- `exclude-keywords.json` — noise to drop early (politics, memes, jobs…).
- `sources.json` — which subreddits to scan and per-source limits.
- `scoring.json` — score weights and reporting thresholds.

Runtime secrets and limits live in `.env` (see `.env.example`).

---

## Security

- **Never commit `.env`** — it is git-ignored. Only `.env.example` (no secrets)
  is tracked.
- The local SQLite database under `data/` is git-ignored.
- Author identities are stored only as a hash (`author_hash`), never raw
  usernames. Store the minimum needed (source, url, title/snippet, summary,
  scores, status, timestamps).
- No private/authenticated scraping. Reddit is accessed via its official API.
