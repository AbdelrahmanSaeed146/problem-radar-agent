# Local Run Guide

Personal Problem Radar Agent is a **private, local-first** tool. Everything runs
on your machine. There is no login, no cloud, no multi-user, and nothing is
deployed. You can clone it and run your own copy.

## Requirements

- Node.js ≥ 20.10 (developed on Node 22)
- npm

## First run (dashboard-first, no credentials needed)

```bash
npm install
npm run dashboard
```

Then open **http://localhost:4317**.

With **no credentials at all**, the app still works: every source falls back to
an offline mock so you can click around, run a **mock scan**, and see classified
problems immediately.

The typical flow:

1. `npm run dashboard`
2. Open http://localhost:4317
3. Go to **Credentials / Settings**, enter Reddit + NaraRouter keys (optional at first)
4. Go to **Sources**
5. Click **Run daily (mock)** to see it work offline, or **Real run** on a source once its credentials are set
6. Review results in **Problems** → filter, sort, open details, set status/notes
7. Generate a **Weekly Memo** for insights

## The dashboard pages

- **Problems** — every classified problem. Filter (source, status, score, date, product type, keyword, has-evidence, problems/rejected), sort, and open a detail drawer with the score breakdown, evidence quote, original text, and status/notes actions.
- **Sources** — status of every source (ready / needs credentials / disabled), last run, and **Run** buttons (mock always; real when configured). Also the **Run daily scan** control.
- **Manual Import** — paste text (Google Alerts, Facebook, Maps/product reviews) → it’s classified and scored like any other source.
- **Weekly Memo** — generate an insights memo from your stored data (no AI key or Telegram required).
- **Runs** — history of every run with counts and errors.
- **Reports** — daily reports and weekly memos, with sent/unsent status.
- **Settings** — manage all credentials + feature flags, test connections, and run scans.

## Mock vs. real

- **Mock run** — always available for any source. Fully offline, uses bundled fixtures, spends nothing. Great for trying the app or developing.
- **Real run** — available only when a source’s credentials/flags are set. Uses the live provider.

## Where data lives

- SQLite database: `data/problem-radar.db` (git-ignored). Change with `DATABASE_URL`.
- Local settings/secrets (from the Settings page): `data/local-settings.json` and `data/local-secrets.json` (both git-ignored).

## CLI commands (all still work)

```bash
npm run build         # compile TypeScript
npm run lint          # eslint
npm run test          # vitest
npm run migrate       # apply DB migrations
npm run dashboard     # start the local dashboard (http://localhost:4317)
npm run dev           # dashboard with auto-reload

npm run run:daily     # run the daily pipeline from the CLI
npm run run:weekly    # generate the weekly memo from the CLI
npm run test:ai       # test the AI provider (mock fallback if no key)
npm run test:reddit   # test Reddit (mock fallback if no creds)
npm run test:telegram # test Telegram (optional)
```

Add `-- --mock` to force offline, `-- --real` to force live, `-- --hours=N` for
the look-back window (e.g. `npm run run:daily -- --mock --hours=48`).

## Changing the port

Set `DASHBOARD_PORT` (default `4317`) in `.env`, or in the Settings file. Example:

```bash
DASHBOARD_PORT=5000 npm run dashboard
```

## Safety notes

- No secret is ever printed in logs or returned to the browser in full (only masked previews).
- Apify never runs automatically and is excluded from the daily scan — see `SOURCES_GUIDE.md`.
- Telegram is optional and never blocks a run.
