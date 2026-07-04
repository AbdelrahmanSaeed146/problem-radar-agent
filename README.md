# Personal Job Hunter Agent

A **private, local-first** job-hunting tool. It scans job feeds (RSS/JSON, public
Greenhouse/Lever boards, optional paid Apify scrapers), deduplicates postings,
asks an AI to **match each posting against your CV + preferences**, ranks the
results on a **geo-tier ladder** (Egypt → Gulf/MENA → international/remote), and
sends a daily **Top N job matches** report to Telegram — with a local dashboard
for review, apply-tracking, and configuration.

It is **not** a SaaS and does **not** auto-apply. It finds and ranks; you apply.

---

## How it works

```
config/sources.json ──▶ collectors (rss / greenhouse / lever / apify)
                          │  normalize → JobPosting, keyword gate, dedup (URL+title hash)
                          ▼
                     SQLite (data/job-hunter.db)
                          │  unmatched postings
                          ▼
                AI matcher (CV text + preferences + posting)
                          │  { match_score, geo_tier, work_mode, reasons[], red_flags[], apply_url }
                          ▼
            final rank = match_score × tier weight + keyword boost   (config/scoring.json)
                          │
                          ├──▶ dashboard (Jobs page, review statuses: saved/applied/interviewing…)
                          └──▶ Telegram daily "Top N job matches"
```

## Requirements

- **Node.js 20 LTS or 22 LTS** (`node -v`), npm 10+.
- No API keys needed to try it: without an `AI_API_KEY` the offline **MockMatcher**
  runs, and the free feeds need no credentials.

## Setup

```bash
npm install
cp .env.example .env          # optional — everything also works from the dashboard Settings page
npm run migrate               # creates data/job-hunter.db
npm run dashboard             # http://localhost:4317
```

Then in the dashboard:

1. **Profile & CV** — upload your CV (PDF/DOCX/TXT/MD; text is extracted locally
   into `data/profile.json`, git-ignored) and set preferences: target roles,
   seniority, accepted work modes (remote/onsite/hybrid), and the locations
   ladder (tier 1 Egypt, tier 2 Gulf/MENA, tier 3 international/remote).
2. **Settings** — add an AI key (any OpenAI-compatible endpoint; NaraRouter
   `https://router.bynara.id/v1` is the default `AI_BASE_URL`), and optionally
   Telegram + Apify credentials.
3. **Sources** — run the daily scan, or run any single source.

CLI equivalents:

```bash
npm run run:daily             # collect → match → rank → report (live where keys exist, mock otherwise)
npm run run:daily -- --mock   # fully offline end-to-end (fixture feeds + MockMatcher)
npm run run:weekly            # deterministic weekly memo (no AI needed)
npm run test:ai               # one sample posting through the matcher
npm run test:telegram         # send a test message
```

## Sources (config-driven — no code changes)

All feeds live in **`config/sources.json`**:

- **`rss.feeds[]`** — generic RSS 2.0 or JSON feeds. The JSON parser is tolerant:
  it accepts bare arrays (RemoteOK) and `{jobs|results|data: [...]}` wrappers, so
  **Ashby** (`api.ashbyhq.com/posting-api/job-board/<slug>`) and **Workable**
  (`apply.workable.com/api/v1/widget/accounts/<slug>`) boards work as plain
  `"type": "json"` feeds. Seeded (per `docs/JOB-SOURCES-RESEARCH.md` Grade-A set):
  RemoteOK, WeWorkRemotely front-end RSS, Himalayas, Notion + Deel (Ashby),
  Instabug + Vezeeta (Workable).
- **`greenhouse.boards[]`** — public Greenhouse board slugs (seeded: `careem`, `tamara`).
- **`lever.boards[]`** — public Lever board slugs (seeded: `toptal`).
- **`apify`** — paid actors (LinkedIn Jobs, Wuzzuf, Bayt, Indeed-EG), **OFF by
  default**, spend-guarded: they need `ENABLE_APIFY` + the per-actor flag + a
  token, and even then run only when you explicitly click Run — never in the
  daily scan. Actor ids/inputs live in `config/apify.json`.

**To add a source**: append a feed object or board slug to `config/sources.json`.
That's it — the collectors read the config at run time.

Filtering knobs:

- `config/keywords.json` — include keywords (role/stack relevant, EN + AR).
- `config/exclude-keywords.json` — noise to drop before any AI call
  (commission-only, wrong stacks, no-sponsorship boards…).
- `config/scoring.json` — the geo-tier ladder (country lists + weights), boost
  keywords (Arabic/Egyptian-relevant + stack terms), report threshold, Top N.

## Storage & privacy

- Everything is local: SQLite at `DATABASE_URL` (default `data/job-hunter.db`).
- `data/` is git-ignored: DB, `profile.json` (CV text + preferences),
  `local-settings.json`, `local-secrets.json`.
- Secrets are never returned to the frontend in the clear and never logged.
- Dedup is enforced at the DB layer: `UNIQUE(content_hash)` where the hash is
  `source + normalized title + normalized URL`.

## Tests

```bash
npm test        # vitest — collectors (fixtures), matcher schema, geo-tier scoring,
                # CV extraction, storage/dedup, end-to-end pipeline with mocks
npm run build   # tsc
```

## Non-goals

Auto-apply, scraping behind logins, multi-user. LinkedIn/Wuzzuf/Bayt access goes
through Apify actors (opt-in, paid) rather than fragile direct scraping.
