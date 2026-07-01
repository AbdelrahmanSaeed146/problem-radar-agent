# Sources Guide

All sources feed the same pipeline:

```
collect → persist (dedupe by content hash) → classify (AI) → score → dashboard
```

Manage and run them from the **Sources** page. Each source shows its status
(ready / needs credentials / disabled), last run, and run buttons.

## Reddit (free)

Application-only OAuth over public data. Reads configured subreddits
(`config/sources.json` → `reddit.subreddits`), applies the date window +
include/exclude keyword filters, samples a few top comments, and normalizes to
candidates.

- Enable: `ENABLE_REDDIT` + Reddit client id/secret (see `CREDENTIALS_GUIDE.md`).
- Run: **Sources → Reddit → Real run**, or include it in **Run daily scan**.

## Hacker News (free, optional)

Uses the free HN Algolia search (`search_by_date`) — no credentials. Searches
the queries in `config/sources.json` → `hackernews.queries`, drops items outside
the date window and any matching an exclude keyword, then normalizes.

- Enable: `ENABLE_HN=true`.
- Errors on a single query are non-fatal — the run continues.

## Manual Import (free)

For signals with no API — Google Alerts digests, copied Facebook-group posts,
Google Maps / Jumia / Noon / product reviews. Paste text on the **Manual
Import** page:

1. Choose a **source type**: Google Alerts, Facebook manual capture, Google Maps review, Product review, Other.
2. Optionally add a **source URL** and **tags**.
3. Paste the **raw text**. "Split on blank lines" makes one candidate per block (good for Alerts digests).
4. Import → items are deduped, classified, scored, and appear in **Problems**.

No credentials required — uses the mock classifier if no AI key is set. Duplicate
pastes are skipped (content-hash dedupe).

**Google Alerts** and **Facebook / reviews** are handled here — there is **no
automated private Facebook scraping**.

## Apify (paid, optional, OFF by default)

Apify actors are the only **paid** sources. They are disabled by default and
**cannot run by accident**.

An actor runs **only** when all of these are true and you explicitly click Run:

1. `ENABLE_APIFY` (master switch) is on
2. the specific actor flag is on (e.g. `ENABLE_APIFY_GOOGLE_MAPS`)
3. an `APIFY_TOKEN` is set
4. the actor input is configured (`config/apify.json`)
5. you click **Real run** on that source (a confirmation warns you it spends credits)

Extra guarantees:

- The **daily scan never includes paid sources** — Apify runs only as an explicit single-source run.
- **Test Apify** validates the token only (GET `/users/me`); it never starts an actor.
- **Preview input** (Sources → an Apify source) shows the exact input that *would* be sent, without running anything.
- Each real run stores metadata: actor id, run id, dataset id, item count, status, started/finished.

### Configuring actors (`config/apify.json`)

Each actor has its own id + params (distinct input per actor). Defaults are
placeholders — set the actor id and the required inputs, then the source becomes
"ready":

| Source | Needs |
|---|---|
| `apify_google_maps` | `queries` |
| `apify_facebook_public` | `pageUrls` (PUBLIC pages/groups only) |
| `apify_google_trends` | `terms` |
| `apify_youtube` | `videoUrls` |
| `apify_product_reviews` | `productUrls` |

If a required input is missing, the Sources page shows a clear "not configured"
message instead of running. Real-world actor output shapes vary — the
normalizers are tolerant, but you may need to adjust actor ids/inputs for your
chosen actors.

## Telegram (optional notification)

Not a collector — a delivery layer for reports/memos. Configure + test it in
**Settings**. It never blocks a run: if it fails or is disabled, the report is
still saved.

## Running everything

- **Run daily scan** (Sources page or Settings) — all enabled **free** sources → classify → score → build report.
- **Single-source run** — collect + classify just that source. Results appear in **Problems** immediately.
- **Mock run** — always available, fully offline, spends nothing.
