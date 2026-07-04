# Job Hunter Conversion — Spec (Ahmed, 2026-07-04)

Convert this problem-radar into a **personal job hunter** on branch `job-hunter`. Keep the architecture (sources → filter → AI → score → SQLite → Telegram + dashboard); swap the domain. Never commit to master.

## Core changes
1. **Profile & CV**: dashboard page — upload CV (PDF/docx → extracted text via `pdf-parse`/`mammoth`), plus preferences: target roles, seniority, work modes (remote/onsite/hybrid — all selectable), locations ladder. Stored in data/ (gitignored) like existing local-settings pattern.
2. **Sources become job feeds** behind the existing SourceCollector interface:
   - `rss`: generic RSS/JSON collector (config-driven URLs) — seed with RemoteOK API (remote, filter EG-friendly), WeWorkRemotely RSS.
   - `greenhouse`/`lever`: public JSON boards (config: company slugs list).
   - `apify`: keep the existing Apify source plumbing; config for LinkedIn jobs / Wuzzuf / Bayt actors (OFF by default, spend-guarded like current ENABLE_APIFY pattern).
   - Sources are config-driven (config/sources.json) so a research agent's source list can be added WITHOUT code changes.
3. **AI matcher** (replaces problem classifier): given CV text + preferences + job posting → JSON: {match_score 0-100, geo_tier, work_mode, reasons[], red_flags[], apply_url}. Zod-validated like current schema. Model-agnostic (existing OpenAI-compatible client, keep NaraRouter default but document any base URL).
4. **Geo-tier scoring ladder** (config/scoring.json): tier1 Egypt, tier2 Gulf/MENA (SA, AE, QA, KW, BH, OM, JO), tier3 international/remote. Final rank = match_score weighted by tier (configurable weights). Arabic/Egyptian-relevant boost keywords; EXCLUDE list for noise (visa-sponsorship-less Indian boards etc.) in config/exclude-keywords.json.
5. **Telegram report**: reuse client; format = daily "Top N job matches": title, company, location+mode, tier badge, match %, one-line why, apply link. testTelegram command stays.
6. **Dedup**: existing hash-dedup on source_items reused (job URL+title).
7. **README**: rewrite honestly for the job hunter (setup, env, sources, how to add a source via config).

## Non-goals
Auto-apply, scraping behind logins locally, multi-user. Don't break existing tests — adapt them; all tests must pass at the end.

## Acceptance
`npm run build` + `npm test` green; migrate ok; dashboard renders profile page; `run:daily` with mock AI + one live free source (RemoteOK) produces ranked jobs in DB and (if enabled) a Telegram message.
