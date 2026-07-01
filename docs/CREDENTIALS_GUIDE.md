# Credentials Guide

You manage all credentials from the **Credentials / Settings** page in the
dashboard — no need to edit `.env` by hand.

## Where credentials are stored

When you save from the Settings page, values are written to two **local,
git-ignored** files:

- `data/local-settings.json` — non-secret runtime settings + feature flags
- `data/local-secrets.json` — secrets (API keys / tokens)

Both are covered by the `data/*` rule in `.gitignore`, so they are never
committed. Real runs read from these files (merged over `.env` and built-in
defaults), so you never have to edit `.env` to change setup.

Precedence (highest wins): `defaults` < `.env` < `data/local-settings.json` < `data/local-secrets.json`.

### Security rules the app enforces

- Secrets are **never** returned to the browser in full — only a masked preview like `sk-••••abcd` and an `is set` flag.
- Secrets are **never** printed in logs.
- Saving a **blank** secret field keeps the existing value (so you don’t wipe a key by re-saving). Use **Clear** to remove one.
- Nothing is stored in browser localStorage.

## AI / NaraRouter (required for real classification)

| Field | Default |
|---|---|
| `AI_PROVIDER` | `nararouter` |
| `AI_BASE_URL` | `https://router.bynara.id/v1` |
| `AI_API_KEY` | _(your key)_ |
| `AI_MODEL` | `mimo-v2.5-free` |
| `AI_MAX_CANDIDATES_PER_RUN` | `10` |

Any OpenAI-compatible endpoint works — set `AI_BASE_URL` + `AI_API_KEY`
accordingly. Click **Test AI** to verify. Without a key, classification falls
back to the offline mock classifier.

## Reddit (required for the real Reddit source)

Create an app at https://www.reddit.com/prefs/apps (type "script" or "web"; we
use application-only OAuth — no username/password).

| Field | Notes |
|---|---|
| `REDDIT_CLIENT_ID` | from the app |
| `REDDIT_CLIENT_SECRET` | from the app |
| `REDDIT_USER_AGENT` | e.g. `personal-problem-radar/0.1 by <you>` |
| `MAX_POSTS_PER_SUBREDDIT` | default 15 |
| `MAX_COMMENTS_PER_POST` | default 3 |
| `ENABLE_COMMENTS_SAMPLE` | default true |
| `ENABLE_REDDIT` | default true |

Click **Test Reddit** to verify OAuth works.

## Telegram (optional — never blocks anything)

| Field | Notes |
|---|---|
| `TELEGRAM_BOT_TOKEN` | from @BotFather |
| `TELEGRAM_CHAT_ID` | your chat id |
| `ENABLE_TELEGRAM` | default false |

If disabled or missing, runs still complete and reports are stored (just not
sent). **Test Telegram** only runs when it’s enabled.

## Apify (optional — OFF by default, opt-in only)

| Field | Default |
|---|---|
| `APIFY_TOKEN` | _(empty)_ |
| `ENABLE_APIFY` (master) | false |
| `ENABLE_APIFY_GOOGLE_MAPS` | false |
| `ENABLE_APIFY_FACEBOOK_PUBLIC` | false |
| `ENABLE_APIFY_GOOGLE_TRENDS` | false |
| `ENABLE_APIFY_YOUTUBE` | false |
| `ENABLE_APIFY_PRODUCT_REVIEWS` | false |

An Apify actor runs only when **all** of these are true and you **explicitly
click Run**: `ENABLE_APIFY` on, the specific actor flag on, a token set, and the
actor input configured. **Test Apify** validates the token only (never runs an
actor, never spends credits). See `SOURCES_GUIDE.md`.

## Feature flags

`ENABLE_REDDIT`, `ENABLE_HN`, `ENABLE_GOOGLE_ALERTS`, `ENABLE_MANUAL_IMPORT`,
`ENABLE_APIFY`, `ENABLE_WEEKLY_MEMO`, `ENABLE_TELEGRAM`.

## Scoring thresholds

Report selection uses `config/scoring.json` (shown read-only on the Settings
page). Edit that file to change `minFinalScoreForReport`, `minPainScore`,
`minMoneySignalScore`, `maxDailyFindings`, or the weights.

## Avoid committing secrets

- `.env`, `data/local-secrets.json`, and `data/local-settings.json` are all git-ignored. **Never** force-add them.
- Only `.env.example` (placeholders only) is tracked.
- Prefer the Settings page over editing `.env`.
