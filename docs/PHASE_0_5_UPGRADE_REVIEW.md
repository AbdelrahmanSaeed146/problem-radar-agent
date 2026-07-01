# Phase 0.5 — Project Upgrade Review

**Date:** 2026-07-01
**Reviewer scope:** `Personal_Problem_Radar_Agent_Project_Plan (1).md` (source of truth) + the Phase 0 implementation in `problem-radar-agent/`.
**Status:** Review only. No AI classifier built. No production code changed. All proposals below are additive and gated; nothing forces a rewrite of the plan.

> **One-line verdict:** The plan is sound. The biggest practical risk is **source coverage** (Reddit alone barely touches Egypt/Gulf pain) and **classifier precision** (a free model will produce noise). The cheapest high-value upgrades are: build a thin **source-collector seam** now, **promote manual import** to early, make classification **evidence-grounded**, and **calibrate scoring from real data** instead of guessing. Phase 1 (AI classifier) is on the critical path and can start safely right after approval.

---

## 0. What I reviewed

- The full project plan (sections 0–22), especially: tech decisions, AI rules, scoring, DB schema, source list, and the phase order.
- The Phase 0 code actually on disk:
  - `src/types.ts` — `ProblemCandidate`, `ProblemClassification`, `ProductType`, status/run enums.
  - `src/storage/schema.ts` — `source_items`, `classifications`, `findings`, `runs`, `reports` (+ UNIQUE `content_hash`, indexes).
  - `src/storage/migrations.ts` — current "migration" = apply idempotent `CREATE TABLE IF NOT EXISTS`.
  - `src/config/validateEnv.ts` — env + feature flags (`ENABLE_REDDIT`, `ENABLE_HN`, `ENABLE_GOOGLE_ALERTS`, `ENABLE_APIFY`, `ENABLE_WEEKLY_MEMO`, `ENABLE_COMMENTS_SAMPLE`).
  - `src/config/loadConfig.ts` + `config/*.json` — keywords/exclude/sources/scoring.

Everything builds/lints/tests/migrates green. This review is about **what to add before scaling**, not fixing Phase 0.

---

## 1. Architecture improvements

### 1.1 Missing: a source-collector seam (build it now, it's cheap)

The plan has per-source *files* (`sources/reddit/...`, `sources/hackernews/...`) but **no common interface**. Without it, every new source re-invents collection, and the daily pipeline hard-codes Reddit. Introduce `SourceCollector` (see §3) and a registry. **Implement only Reddit + manual import behind it for the MVP** — but having the seam means adding HN/YouTube/Apify later is a small, isolated change instead of a refactor.

### 1.2 Missing: a "pre-AI heuristic score" stage

The plan says "filter and dedupe before AI" — good. Extend it: compute a cheap **`prefilterScore`** in code (keyword hits + engagement + money-lexicon hits) and send only the top `AI_MAX_CANDIDATES_PER_RUN` to the model. With a free model, **where you spend AI calls matters more than how many** you make. This keeps cost bounded and precision higher.

### 1.3 Reorder the pipeline slightly

Plan order: collect → filter → dedupe → classify. Recommended order:

```
collect (per enabled source, isolated)
 → normalize → ProblemCandidate (+ contentHash, language guess, engagement)
 → exclude-filter (drop obvious noise: politics/memes/jobs)
 → keyword-filter (HIGH RECALL + engagement escape hatch)
 → persist with INSERT OR IGNORE (dedupe at DB via UNIQUE content_hash)
 → select UNCLASSIFIED, rank by prefilterScore, cap to AI budget
 → classify (AI) → score (code) → cluster-dedupe top → select Top N
 → save report → send Telegram → mark sent
```

Two changes vs the plan: dedupe happens **at persistence** (already supported by the UNIQUE index), and we **rank before spending AI**.

### 1.4 Failure isolation + observability

- Each collector and each classification must fail **independently** (plan already says this for AI; extend to collectors). Wrap each in try/catch, continue on error, record partial failure.
- The `runs` table tracks totals but **not per-source** breakdown. Recommend a lightweight per-source stat (see §8). You want to see "Reddit: 120 collected / 18 kept / 0 errors; HN: 0 (disabled)".

### 1.5 Migration runner is too naive for what's coming

Current `migrations.ts` only does `CREATE TABLE IF NOT EXISTS`. The schema changes in §8 need **`ALTER TABLE ADD COLUMN`**, which is not idempotent on its own. Add a tiny `schema_migrations(version, applied_at)` table + an ordered list of migration steps, each guarded (check `pragma table_info` before adding a column). Small change now, saves pain later. **Not blocking Phase 1.**

### 1.6 Cross-cutting utilities to add (small)

- `fetchWithRetry` (exponential backoff) for Reddit / NaraRouter / Apify.
- Consistent time handling: **store UTC ISO**, format to `Africa/Cairo` only for Telegram display.
- A `dryRun` flag honored by every collector (critical for Apify — see §4).

### 1.7 Simplifications / things to NOT build yet

- No DB adapter abstraction yet (SQLite is fine; add Postgres only when going cloud).
- No dashboard, no Gmail OAuth, no Supabase in MVP.
- Don't implement collectors you won't run — define the interface, implement Reddit + manual import only.

---

## 2. Source strategy

Classification of every requested source. **Discovery** = finds new pain; **Validation** = confirms money/demand for a pain you already found.

| Source | Classification | Role | Why / Notes |
|---|---|---|---|
| **Reddit API** | **MVP source** | Discovery | Official, free, structured. Strong for English/global SaaS & workflow pain; weak-to-moderate for Egypt/Gulf (r/Egypt, r/AskEgypt are small + English-leaning). First automated source — keep it. |
| **Hacker News (Algolia)** | **Phase 2 source** | Discovery | Free, no auth, trivial API. Great for "Ask HN alternatives to…", manual-process & billing/workflow pain. Best second automated source. |
| **Google Alerts** | **Manual/semi-manual (promote to early)** | Discovery | Free, broad web reach incl. niche complaints/news. Start as **manual import**; later **RSS delivery** (no Gmail needed). Cheap way to widen coverage. |
| **Apify** | **Phase 2+ collector layer, opt-in only** | Discovery (for hard sources) | Costs credits. Never default. A transport for Maps/reviews/FB-public/YouTube, not the engine. |
| **Google Trends** | **Validation source** (Phase 3+) | Validation | Use to size demand for a found problem. Not a pain source — do not discover from it. |
| **Meta Ad Library** | **Validation source** (Phase 3+) | Validation | If others advertise a solution → money + competition exist. Manual or Apify, on-demand per candidate. Not discovery. |
| **YouTube comments** | **Phase 2/3 source** | Discovery | Rich complaints under tutorials/reviews ("how do I…", "this doesn't work"). Prefer the **official YouTube Data API** (free quota) over Apify. Good for Arabic creators' audiences. Flag `ENABLE_YOUTUBE`. |
| **Google Maps reviews** | **Phase 3 source (via Apify, opt-in)** | Discovery (local) | **Highest-value local-service signal** for Egypt/Gulf: clinics, gyms, salons, repair, restaurants. 1–2★ reviews = unmet needs with a known buyer + location. Apify cost; keep volumes low. |
| **Product reviews (Amazon/Jumia/Noon)** | **Phase 3 source (via Apify, opt-in)** | Discovery (physical) | 1★ reviews = physical/digital product gaps. **Jumia/Noon** especially relevant locally. ToS-sensitive → use safe/supported actors, low volume. |
| **Manual Facebook group capture** | **Manual source only** | Discovery (local) | A LOT of Egypt SMB pain lives here. **Paste text/snippets → manual import.** Never automate. Genuinely high value. |
| **Public Facebook pages/groups via Apify** | **Avoid for now** (revisit later, strictly opt-in, public-only) | Discovery | ToS/legal/reliability risk. Only with a safe, supported, **public-only** actor, low volume, explicitly enabled. Default: off. |

**Takeaway for the Egypt/Gulf goal:** Reddit + HN skew global/English. The sources that actually hit local pain are **manual FB capture, Google Maps reviews, and Jumia/Noon reviews**. So: keep Reddit first (it's free and easy), but **promote manual import early** and treat Maps/reviews as the first Apify collectors when you opt in.

---

## 3. Source adapter design

A single thin interface; collectors only **fetch + normalize**. All filtering, dedup, scoring, and persistence stay centralized and shared.

```ts
// src/sources/SourceCollector.ts
import type { ProblemCandidate, SourceKind } from '../types.js';
import type { AppConfig } from '../config/loadConfig.js';

export interface SourceCollectInput {
  since: Date;              // only items newer than this (daily window)
  config: AppConfig;        // keywords, sources, limits
  dryRun: boolean;          // true = no network spend / no Apify credits; log intent only
  maxItems?: number;        // hard cap for safety
}

export interface CollectResult {
  source: SourceKind;
  candidates: ProblemCandidate[];
  collected: number;        // raw fetched
  errors: string[];         // non-fatal, per-item or per-query
  costNote?: string;        // 'free' | 'apify: ~120 results' | 'youtube quota: 3 units'
}

export interface SourceCollector {
  readonly name: string;        // 'reddit' | 'hackernews' | 'google_alert' | 'youtube' | 'apify:gmaps' ...
  readonly source: SourceKind;  // maps to ProblemCandidate.source
  readonly enabled: boolean;    // resolved from env flags
  readonly costClass: 'free' | 'quota' | 'paid'; // for budgeting/guardrails
  collect(input: SourceCollectInput): Promise<CollectResult>;
}
```

**Registry** decides what runs:

```ts
// src/sources/registry.ts
export function getEnabledCollectors(env: Env, config: AppConfig): SourceCollector[] {
  const all = [
    makeRedditCollector(env, config),       // ENABLE_REDDIT
    makeHackerNewsCollector(env, config),    // ENABLE_HN
    makeManualImportCollector(env, config),  // ENABLE_MANUAL_IMPORT (command-driven)
    makeYouTubeCollector(env, config),       // ENABLE_YOUTUBE (official API)
    ...makeApifyCollectors(env, config),     // ENABLE_APIFY + per-collector sub-flags
  ];
  return all.filter((c) => c.enabled);
}
```

**Feature-flag mapping (each source behind a flag):**

| Collector | Flag(s) | Default |
|---|---|---|
| Reddit | `ENABLE_REDDIT` | `true` |
| Hacker News | `ENABLE_HN` | `false` |
| Manual import (Google Alerts text, FB capture) | `ENABLE_MANUAL_IMPORT` | `false` (run via command) |
| Google Alerts (later automated RSS) | `ENABLE_GOOGLE_ALERTS` | `false` |
| YouTube (official API) | `ENABLE_YOUTUBE` | `false` |
| Google Trends (validation) | `ENABLE_TRENDS` | `false` |
| Apify (master kill-switch) | `ENABLE_APIFY` | `false` |
| Apify: Google Maps | `ENABLE_APIFY` **and** `APIFY_ENABLE_GMAPS` | `false` |
| Apify: product reviews | `ENABLE_APIFY` **and** `APIFY_ENABLE_REVIEWS` | `false` |
| Apify: FB public | `ENABLE_APIFY` **and** `APIFY_ENABLE_FB_PUBLIC` | `false` |
| Apify: YouTube (fallback) | `ENABLE_APIFY` **and** `APIFY_ENABLE_YOUTUBE` | `false` |

> **Proposed env additions** (not yet wired — for Phase 1+ approval): `ENABLE_YOUTUBE`, `ENABLE_TRENDS`, `ENABLE_MANUAL_IMPORT`, and the `APIFY_ENABLE_*` sub-flags. All default **false**. Apify collectors require **both** the master flag and their sub-flag → credits can never be spent by accident.

Collectors are deliberately **thin**: they do not classify, do not write to the report, and do not own the keyword filter. That keeps every source uniform and testable with a `MockCollector` (mirrors the `MockClassifier` idea).

---

## 4. Apify strategy

**Principle: Apify is a collector layer, never the engine, never on by default.**

### Hard rules (enforced in code)
1. **Off by default.** `ENABLE_APIFY=false` and every `APIFY_ENABLE_*` sub-flag `false`. Both must be true for an actor to run.
2. **Never auto-run in `run:daily` by default.** Apify collectors run only via an explicit command, e.g. `npm run collect:apify -- --collector=gmaps --query="عيادة اسنان القاهرة"`. (They may join the daily run only if the user explicitly opts them in.)
3. **Per-actor input templates** — one JSON template per actor under `config/apify/`, each matching that actor's real input shape. **No single generic input shape.**
4. **Dry-run + caps everywhere.** Every template sets a low `maxItems`; `dryRun` logs the would-be input and exits without spending credits.
5. **Log estimated vs actual result counts** per run.
6. **Persist run metadata**: actor name, run id, dataset id, item count, cost note (see `apify_runs` table in §8).
7. **Safety**: public data only; **no private FB groups, no login automation**; pick maintained, ToS-respecting actors.

### Template layout

```
config/apify/
  gmaps-reviews.json     # Google Maps reviews actor input
  product-reviews.json   # Amazon/Jumia/Noon reviews actor input
  youtube-comments.json  # YouTube comments actor input
  fb-public.json         # Public FB pages actor input (opt-in, public only)
  trends.json            # Google Trends actor input (validation)
```

Example (`gmaps-reviews.json`, conceptual — exact keys depend on the chosen actor):

```json
{
  "actorId": "<chosen-maps-reviews-actor>",
  "maxItems": 60,
  "input": {
    "searchStringsArray": ["{{query}}"],
    "language": "ar",
    "maxReviews": 50,
    "reviewsSort": "newest",
    "onlyDataFromSearchPage": false
  }
}
```

A single `ApifyClient` wrapper: pick template by collector name → merge runtime overrides (`{{query}}`, `maxItems`) → if `dryRun`, log and stop → else run actor, wait, fetch dataset, map items → `ProblemCandidate[]`, and write an `apify_runs` row. **All scoring stays in our code** — Apify only delivers raw items.

### Apify collector priority (when you opt in)
1. **Google Maps reviews** (local-service goldmine for Egypt/Gulf).
2. **Product reviews (Jumia/Noon/Amazon)** (physical-product gaps).
3. **YouTube comments** (only if the official API is insufficient).
4. **FB public pages** (last, only if a safe/supported public-only actor exists).

---

## 5. Google Alerts strategy

**Start manual/semi-manual; automate via RSS later (skip Gmail OAuth).**

### MVP (manual import)
- You create Google Alerts for chosen queries and either copy the email/results or use the alert digest.
- Paste content into `imports/google-alerts.txt` (git-ignored).
- Run: `npm run import:manual -- ./imports/google-alerts.txt`
- Parser extracts entries (title, URL, snippet). Support three shapes:
  1. Google Alert **email** blocks (recognizable title/link/snippet structure),
  2. pasted **RSS/Atom** XML,
  3. plain lines like `Title — https://url`.
- Normalize → `ProblemCandidate` with `source='google_alert'`, `contentHash` from `url + normalized title`.
- Dedup via `INSERT OR IGNORE`, then run through the **same** classifier pipeline.

### Later (semi-automated, only if simple/safe)
- Google Alerts supports **"Deliver to: RSS feed."** Fetch that RSS URL directly on a schedule — **no Gmail, no OAuth, no scraping.** This is simpler and safer than email integration. Gate behind `ENABLE_GOOGLE_ALERTS` once added.
- **Do not** build Gmail OAuth in the MVP.

This is the single cheapest way to broaden beyond Reddit, so I recommend promoting it (see §9).

---

## 6. Problem quality improvements

Goal: surface **real, monetizable, solo-feasible** problems — never invent ideas. The plan already has the right AI fields; the upgrade is to make them **robust, evidence-grounded, and partly code-assisted** (code corroborates the AI so a weak free model can't drift).

- **Money Signal Detector** — keep AI `money_signal_score`, plus a **code lexicon booster**: currency/pay cues (`$`, `EGP`, `جنيه`, `ريال`, "I pay", "subscription", "بدفع", "اشتراك", "كل شهر", "كلفني", "خسرت فلوس"). If AI says "no money signal" but lexicon fires (or vice-versa), flag for review. Money is the #1 predictor — treat disagreement as signal, not noise.
- **Bad Existing Solution Detector** — AI `current_bad_solution` + cues for manual workarounds (`Excel`, `WhatsApp`, `notebook/دفتر`, `بعملها يدوي`, "ورقة وقلم", "Google Sheet"). A real workaround means they already "pay" (in time) for a bad solution → strong opportunity.
- **Solo Feasibility Score** — AI score **plus a code complexity blocklist** that penalizes regulated/capital-heavy domains (medical devices, lending/fintech licensing, hardware manufacturing, anything needing big inventory). An unbuildable high-pain problem is useless to a solo founder.
- **Manual MVP Suggestion** — force the prompt to output a **concrete, 7-day-testable** action (Sheet + WhatsApp + Form + QR, etc.). Reject vague ("build an app").
- **Egypt/Gulf Fit Score** — AI score fed by a **code language detector** (Arabic vs English vs franco-Arabic) and local cues (WhatsApp-first, cash, local cities/brands). Language is detected in code and passed to the model, not guessed by it.
- **Anti-Idea Filter (critical)** — the agent must **never fabricate** a problem. Require an **`evidence_quote`** field: the model must quote/point to the exact text supporting the problem. If it can't ground the claim in the source, drop it. Also drop generic venting with no identifiable buyer. This is what keeps it a *research agent*, not an idea generator.
- **Physical Product Opportunity Detector** — `product_type` already includes `physical_product`/`digital_product`. Detector fires when product_type is physical/digital **and** money signal **and** repeated complaints — fed strongly by reviews sources (Jumia/Noon/Amazon/Maps).
- **Weekly Opportunity Memo** — group last 7 days by **target_user + theme**, AI summarizes top recurring pains + 1–3 concrete next actions. Depends on a theme key (see §8).
- **Problem Clustering (later)** — embeddings to group semantically similar problems → real recurrence detection (the actual value of the weekly memo). For MVP, approximate with normalized `target_user` + keyword overlap (`theme_key`); add vector clustering in a later phase.

**Meta-improvement — two-stage classification (recommended, optional):**
- **Stage A (cheap):** "Is this a real, specific problem with a buyer? yes/no + 1 line" over many candidates.
- **Stage B (full):** full scored schema only for Stage-A passes.
This stretches a free model's budget and lifts precision. Can be added in Phase 1 or deferred — flag it.

---

## 7. Scoring improvements

Current formula:

```ts
finalScore =
  pain_score * 0.25 +
  money_signal_score * 0.25 +
  urgency_score * 0.15 +
  frequency_signal_score * 0.10 +
  solo_feasibility_score * 0.15 +
  egypt_fit_score * 0.10;
```

**Assessment: keep it as the default — it's reasonable and already configurable in `config/scoring.json` (good).** But three observations:

1. **`frequency_signal_score` is noisy per post.** Recurrence is best measured **across the dataset** (clustering / weekly layer), not from a single post. Per-post frequency is mostly the model guessing. → Lower its weight; let the weekly memo own recurrence.
2. **`solo_feasibility` and `money` arguably deserve more.** For *you* (solo, low budget), an unbuildable or unmonetizable problem is worthless regardless of pain. → Nudge money and feasibility up.
3. **`egypt_fit` as additive at 0.10** mildly biases ranking but can also suppress good global/digital opportunities you could serve remotely. Consider treating it as a **small bonus/multiplier** rather than a core additive term — but only after you see real data.

**Optional alternative weighting (calibrate, don't hard-commit):**

```ts
pain 0.25, money 0.30, solo_feasibility 0.20, egypt_fit 0.10, urgency 0.10, frequency 0.05
```

**The real recommendation is process, not numbers:** for the first 1–2 weeks, **store every classification including rejected ones and all sub-scores**, then set weights/thresholds from the actual score distribution. Guessing thresholds (`minFinalScore=7`, `pain≥6`, `money≥5`) before seeing data is the thing to avoid.

Also add two **gate** improvements (independent of weights):
- **Anti-idea gate:** drop findings whose `evidence_quote` is empty/ungrounded, even if scored high.
- **Cluster-dedupe the Top N:** don't let the daily Top 5 be five rewordings of the same problem.

Keep the hard floors (`is_problem === true`, pain/money minimums) — they're good.

---

## 8. Data model improvements

Current tables cover the **single-source MVP** well. Gaps appear for multi-source, Apify, manual imports, the weekly memo, and recurrence. Proposed changes — **only the genuinely needed ones**:

| Need | Covered today? | Proposed change |
|---|---|---|
| Multiple sources | ✅ `source_items.source` | none |
| Saved/rejected findings | ✅ `findings.status` | none |
| Dedup across runs | ✅ UNIQUE `content_hash` | none |
| Reports/weekly storage | ✅ `reports` | none |
| **Engagement-based ranking + escape hatch** | ❌ | **Add `source_items.engagement TEXT`** (JSON: upvotes/comments/rating). Powers prefilter ranking and the "popular post bypasses keyword filter" rule. |
| **Weekly recurrence / clustering** | ❌ | **Add `classifications.theme_key TEXT`** (nullable) now (cheap, normalized target_user+theme); add a `clusters` table + embeddings later. |
| **Apify run traceability + cost** | ❌ | **Add `apify_runs` table** (actor name, run id, dataset id, item count, cost note, created_at). Add nullable `source_items.collector_run_id` to link items to the run. |
| **Per-source run observability** | ⚠️ totals only | **Optional:** `run_collector_stats(run_id, source, collected, kept, errors)`. Non-blocking; could also be JSON on `runs`. |
| Manual import batches | ⚠️ implicit | Minor: store batch id in `raw_json`; a dedicated column is not needed yet. |

**Proposed new table:**

```sql
CREATE TABLE IF NOT EXISTS apify_runs (
  id TEXT PRIMARY KEY,
  actor_name TEXT NOT NULL,
  apify_run_id TEXT,
  dataset_id TEXT,
  collector TEXT NOT NULL,      -- 'gmaps' | 'reviews' | ...
  requested_max INTEGER,
  result_count INTEGER,
  cost_note TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL
);
```

**Migration mechanics:** these are `ALTER TABLE ADD COLUMN` + a new table, which the current "apply schema" runner can't do idempotently. Pair this with the **`schema_migrations` version table + guarded ALTERs** from §1.5. **None of this is needed for Phase 1** — land it in Phase 3 (storage) where it belongs.

---

## 9. Implementation phases — updated build order

Same constraints as the plan (no dashboard, no SaaS, no multi-user, no login, no Firebase, no private scraping, no Apify spend by default). Changes vs the original order are marked.

| Phase | What | Change vs plan |
|---|---|---|
| **1** | **AI Classifier** — `AiClassifier` iface, `NaraRouterClassifier`, `MockClassifier`, Zod schema, retry-on-bad-JSON, **evidence_quote grounding**, optional two-stage; `test:ai`. | Enhanced (evidence + optional two-stage) |
| **2** | **Reddit collector behind the `SourceCollector` seam** + language detect + engagement capture; `test:reddit`. | **Seam-first** |
| **3** | **Storage + dedupe + prefilter + run tracking** + schema adds (`engagement`, `theme_key`, `apify_runs`) + **migration-version runner**. | Schema/migration upgrade |
| **4** | **Daily pipeline → Telegram Top 5** + anti-idea gate + cluster-dedupe of Top N. | Enhanced gating |
| **5** | **Manual import** (Google Alerts text + manual FB capture) through the same pipeline. | **Promoted** (plan had this at Phase 8) |
| **6** | **Hacker News (Algolia)** collector — second free automated source. | Moved up slightly |
| **7** | **Weekly memo** (group by `theme_key`). | Same |
| **8** | **Local scheduling** (Windows Task Scheduler / cron). Supabase/Postgres only if/when you go cloud. | **Local-first** instead of GH Actions cron |
| **9** | **Apify adapter layer** (opt-in, per-actor templates, `apify_runs`): Maps reviews → product reviews → YouTube → FB public. | Structured + safety rules |
| **10** | **Validation sources** (Google Trends, Meta Ad Library) as **on-demand "validate this finding"** commands. | **Separated from discovery** |
| **11** | **Embeddings clustering** for true recurrence. | New, explicit |
| **12** | **Optional dashboard** — only after 2 weeks of useful reports. | Same (deferred) |

Rationale for the three real reorderings: **(5) manual import promoted** because that's how you actually reach Egypt/Gulf pain cheaply; **(8) local scheduling** because the plan itself notes GH Actions can't persist SQLite and you want local-first; **(10) validation split out** because Trends/Ad Library confirm money — they don't find pain.

---

## 10. Final recommendation

### Build first (the smallest loop that produces real value)
1. **Phase 1 — AI Classifier** (NaraRouter + Mock + Zod + retry + **evidence grounding**).
2. **Phase 2 — Reddit behind the `SourceCollector` interface** (+ language + engagement).
3. **Phase 3 — Storage/dedupe/prefilter + schema adds + migration-version runner.**
4. **Phase 4 — Daily pipeline → Telegram Top 5** (anti-idea gate + cluster-dedupe).
5. **Phase 5 — Manual import** (Google Alerts text + FB capture) right after — it's where local pain shows up.

### Delay (all behind flags, off by default)
HN, YouTube, Apify (Maps/reviews/FB-public), Google Trends, Meta Ad Library, embeddings clustering, Supabase/Postgres, dashboard.

### Avoid
- Private Facebook group scraping; any login automation.
- Gmail OAuth in the MVP (use Alerts **RSS** later instead).
- GitHub Actions cron with SQLite (use local scheduling).
- A single generic Apify input shape; Apify spend by default.
- Using AI for anything but classification/summarization.
- Treating Google Trends / Meta Ad Library as discovery sources.
- Inventing problems — every finding must be evidence-grounded.

### Does the original plan need changes?
**No rewrite — additive only.** Concrete edits to fold in over the coming phases:
1. Add the `SourceCollector` seam + extra feature flags (`ENABLE_YOUTUBE`, `ENABLE_TRENDS`, `ENABLE_MANUAL_IMPORT`, `APIFY_ENABLE_*`).
2. Promote manual import; split validation sources from discovery; default to local scheduling.
3. Minor schema adds (`engagement`, `theme_key`, `apify_runs`) + a migration-version runner.
4. Evidence-grounded classification (`evidence_quote`) + optional two-stage.
5. Keep the scoring formula, but **calibrate from real data** (store rejected + all sub-scores first).

### Can Phase 1 start safely?
**Yes.** The AI classifier is independent of the source seam and the schema additions (those land in Phase 2/3). It is on the critical path and unblocks everything downstream. The only Phase-1 enhancement I recommend baking in from the start is the **`evidence_quote` field** in the Zod schema/prompt (cheap to add now, painful to retrofit).

### Exact next phase after this review
**Phase 1 — AI Classifier**, pending your approval — built per the plan plus: `evidence_quote` grounding in the schema/prompt, and (your call) the optional two-stage cheap/full split.

---

*End of Phase 0.5 review. Awaiting approval before implementing Phase 1.*
