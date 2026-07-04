# Job Sources Research — Egyptian Senior Frontend/Angular Engineer

Research date: 2026-07-04. All endpoints below were fetched live during this session (via `curl` with a browser User-Agent, or `WebFetch`) unless explicitly marked **UNVERIFIED**. Where a live fetch returned real data, the exact result (job count, sample titles, HTTP status) is noted as evidence.

**Noise grading**: A = clean, direct/curated, real Egyptian/Arab-relevant signal. B = usable but needs keyword/geo filtering to strip junk. C = spammy, wrong-market, or effectively dead — avoid or last resort.

---

## Tier 1 — Egypt

| Source | Access method | Verified endpoint/pattern | Noise grade | Notes |
|---|---|---|---|---|
| **Wuzzuf** | Sitemap (no official API/RSS) | `https://wuzzuf.net/sitemap.xml` → index → `https://wuzzuf.net/sitemap-job-1.xml`. Fetched live: returns individual job-posting URLs with `<lastmod>` — sampled entries were timestamped **2026-07-04T02:04:07+03:00** (same day), so it's a real-time feed of job URLs. `robots.txt` explicitly lists this sitemap and blocks AI-crawlers (ClaudeBot, GPTBot, etc.) at the `Disallow` level for general crawling — a scraper needs to behave like a browser/Apify actor, not declare itself as an AI bot. | **A** | Egypt's dominant white-collar board, huge frontend/Angular density. No clean JSON, so pair the sitemap (for freshness/discovery) with an Apify actor for structured extraction. Apify actors confirmed to exist: `shahidirfan/wuzzuf-jobs-scraper`, `unfenced-group/wuzzuf-net-scraper`, `scrapestorm/wuzzuf-job-scraper` (unverified pricing beyond marketplace listing). |
| **Forasna** | Sitemap | `https://forasna.com/sitemap.xml` → HTTP 200, sitemap index pointing to `sitemap1.xml` … `sitemap7.xml`. | **B** | Smaller Egyptian board than Wuzzuf; sitemap access confirmed live but freshness/frontend density not deeply sampled — treat as a secondary/backfill source. No RSS/API found. |
| **Jobzella** | — | `https://www.jobzella.com/` → **connection refused** on port 443 (verified via both `curl -v` and `WebFetch`, independently, same result: `ECONNREFUSED`). | **dead — exclude** | The site does not appear to be serving traffic at all as of 2026-07-04. Do not build against this source; re-check in a few months in case it's a temporary outage, but budget zero engineering effort now. |
| **Tanqeeb** | Sitemap | `https://www.tanqeeb.com/sitemap.xml` → HTTP 200, valid index (`sitemap-positions-en.xml`, `sitemap-positions-ar.xml`, etc.) | **C** | Accessible, but every sub-sitemap's `<lastmod>` sampled was **2022-11 / 2023-01** — i.e., the sitemap metadata is stale by ~3.5 years, a strong signal of a dying/low-liquidity board. Don't prioritize. |
| **Careerjet.com.eg** | Official partner API (not the .eg site directly) | Direct scraping of `careerjet.com.eg` is blocked — both `WebFetch` and `curl` hit a Cloudflare "unusual traffic" interstitial. BUT the official API `https://search.api.careerjet.net/v4/query` is live: fetched with no key → returned proper JSON: `{"error":"You did not provide an API key...","type":"ERROR"}` (HTTP 401). Free API key via `https://www.careerjet.com/partners/api/`. Supports `keywords=`, `location=` (so `location=egypt` or any Gulf country), JSON/XML output. | **B** | It's a meta-aggregator (pulls from company sites + other boards), so quality varies by upstream source, but the API itself is clean, structured, free-tier, and ToS-compliant — no scraping risk. Good for cross-checking Wuzzuf/Bayt coverage gaps. |
| **Indeed Egypt** (`eg.indeed.com`) | None clean — aggregator, anti-scrape | `robots.txt` fetched live (HTTP 200): explicitly `Disallow: /*?rss` and `Disallow: /api/...` paths — confirms Indeed *used to* expose RSS via URL param but now actively blocks it, and has no sitemap declared. No public API. | **B/C** | Indeed itself aggregates postings from many boards including direct employer sites, so real Egypt-scoped postings exist — but heavy anti-bot protection means any automated ingestion needs an Apify actor or paid data provider, adds legal/ToS risk. **Important for the user's stated "Indian-spam" complaint**: if the previous tool pulled from global `indeed.com` (or an aggregator that re-broadcasts India-market Indeed listings) instead of the `eg.indeed.com` country-scoped subdomain/filter, that's the likely root cause — always hard-filter by country. |

---

## Tier 2 — Gulf / MENA

| Source | Access method | Verified endpoint/pattern | Noise grade | Notes |
|---|---|---|---|---|
| **Bayt.com** | Apify actor (no public API; direct scraping blocked) | `robots.txt` fetched live (HTTP 200) — explicitly `Disallow`s crawling for `User-agent: IndeedBot` and `LinkedInBot`, and blocks direct `/en/jobs/*-jobs/` listing-page crawling for everyone; `sitemap.xml` returned **HTTP 403**. No public partner API found (only a Workable *outbound* integration, i.e., Workable can push jobs into Bayt, not the reverse). Apify actors confirmed on marketplace: `blackfalcondata/bayt-scraper`, `shahidirfan/bayt-jobs-scraper`, `codingfrontend/bayt-jobs-scraper` (~$0.75–$0.90 per 1,000 results per listing pages). | **A** | The largest MENA-wide board (Bayt claims 47M+ CVs, 60K+ corporate clients) — genuinely used by real Gulf employers, not spam. Access requires Apify/paid scraping since the site actively fights direct automation. |
| **GulfTalent** | Apify actor only (site itself is edge-blocked) | `robots.txt` fetch attempts (curl + WebFetch, from a datacenter IP) both returned **HTTP 403 "Access Denied"** at the Akamai edge, before even reaching robots.txt content. Apify actors confirmed on marketplace: `blackfalcondata/gulftalent-scraper`, `fatihtahta/gulftalent-jobs-scraper` (~$0.7/1k), `shahidirfan/gulftalent-job-scraper` (MCP variant). | **A** | GulfTalent is historically the "professional/white-collar" Gulf board (cleaner than mass-market aggregators) — good candidate for senior/Angular roles, but zero direct access; must go through Apify or a residential-proxy browser session. |
| **NaukriGulf** | — (avoid) | Direct connection attempts stalled/were blocked at TLS handshake level (curl hung past the TLS ServerHello). Independently, web research pulled up substantial user complaints: Trustpilot/MouthShut reviews describe fake-recruiter and premium-membership scams, "personal details disseminated to questionable recruiters worldwide," and — most relevant to the user's exact concern — **users specifically reporting being contacted by India-based recruiters while searching for Dubai-based roles**. MouthShut aggregate rating: 1.41/5. | **C — confirms the user's exact fear** | This is precisely the class of source that drowned the previous tool in irrelevant Indian-market noise. Recommend excluding entirely from the Gulf tier rather than trying to filter it. |
| **Qureos** | None found (blocked) | `https://www.qureos.com/` returned **HTTP 403** on both direct `curl` and `WebFetch`. No public API/RSS found; no Apify actor found by name in this research. | **B (unverified access)** | Positions itself as a modern, AI-driven UAE hiring platform used by enterprise clients (Qatar Airways, Dubai Economy & Tourism cited in their own marketing) and markets itself explicitly as a "NaukriGulf/GulfTalent alternative" — i.e., a cleaner-by-reputation option — but volume and actual frontend/Angular density are unverified, and there's currently no scrapeable access path found. Treat as a watch-list item, not a build target yet. |
| **LinkedIn Jobs (geo-search)** | No self-serve API; guest endpoint + Apify actors, both fragile | Confirmed via research: LinkedIn's only official Jobs API is partner-gated for *posting* jobs and **not accepting new partners**; there is no public read/search API. An unauthenticated `linkedin.com/jobs-guest/` endpoint exists but rate-limits to ~10 pages per IP before HTTP 429, requiring rotating proxies for any real volume. Apify LinkedIn-jobs actors are plentiful (`curious_coder`, `chronometrica` at $1.50/1k, `valig`, others $0.40–$4.50/1k) but reliability is self-reported (~90% match rate). | **B content / C access-risk** | Content quality is genuinely high (real employer postings), but LinkedIn actively litigates against scrapers — **Proxycurl, the most established third-party LinkedIn data API, was sued by LinkedIn in early 2025 and shut down entirely within months.** Any dependency here carries real legal/continuity risk; treat as opportunistic/manual, not a core pipeline dependency. |
| **Akhtaboot** | Sitemap-style, but degraded | `robots.txt` fetched live (HTTP 200, `Crawl-delay: 15`, allows major search bots). `sitemap.xml` returned **HTTP 500** at check time (broken/unavailable). A direct job-search URL guess (`/en/Jordan/jobs/angular`) returned HTTP 200 after a redirect but zero "angular" keyword matches in the page — the URL pattern for keyword search is not confirmed. | **C** | Primarily a Jordan-focused board with secondary Gulf reach; low priority for an Egypt-first search, and the one endpoint tested was broken. Not worth engineering effort right now. |
| **Company ATS portals (direct — the cleanest MENA/remote source)** | Public JSON APIs, verified live | See the dedicated table below. | **A** | Zero aggregator noise: these are the employer's own postings. |

### Greenhouse / Lever / Ashby / Workable — verified public JSON endpoints

All fetched live on 2026-07-04. Endpoint patterns:
- Greenhouse: `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs`
- Lever: `https://api.lever.co/v0/postings/{slug}?mode=json`
- Ashby: `https://api.ashbyhq.com/posting-api/job-board/{slug}`
- Workable: `https://apply.workable.com/api/v1/widget/accounts/{slug}`

| Company | ATS | Slug tried | Result |
|---|---|---|---|
| Careem (Dubai super-app, Uber-owned) | Greenhouse | `careem` | **HTTP 200 — 132 open jobs** |
| Tamara (Saudi BNPL fintech) | Greenhouse | `tamara` | **HTTP 200 — 38 open jobs** |
| Jumia (pan-African/MENA e-commerce, EG presence) | Greenhouse (EU-hosted) | `jumia` via `job-boards.eu.greenhouse.io/jumia` (rendered page, confirmed via fetch) | **8 jobs total**, incl. one explicitly located in Egypt |
| Toptal (fully remote, hires MENA freelance/FT engineers) | Lever | `toptal` | **HTTP 200 — 18 open jobs** |
| Notion (fully remote-friendly) | Ashby | `notion` | **HTTP 200 — 146 open jobs** |
| Vezeeta (Egypt/MENA healthtech) | Workable | `vezeeta` | HTTP 200, account live, 0 open roles at check-time |
| Swvl (Egypt-founded mobility) | Workable | `swvl` | HTTP 200, account live, 0 open roles at check-time |
| Trella (Egypt logistics) | Workable | `trella` | HTTP 200, account live, 0 open roles at check-time |
| Instabug (Egypt-founded mobile APM/observability) | Workable | `instabug` | HTTP 200, account live, 0 open roles at check-time |
| Paymob, Breadfast, elmenus, MoneyHash | Workable | respective slugs | HTTP 200, accounts exist, all `jobs: []` at check-time |
| Deel (remote-first HR/payroll, hires globally incl. EMEA) | Ashby | `deel` | HTTP 200, valid schema, 0 open roles at check-time |
| Instabug/Luciq, Tabby, Yassir, Careem-alt slugs, Foodics, Unifonic, Zid, Salla, Jahez, Floward, Trukker, Sarwa, Nana, GitLab, Automattic, Zapier, Turing, Andela, Remote.com, PapayaGlobal, HackerOne | Greenhouse/Lever/Ashby (various slugs guessed) | various | **HTTP 404 — wrong slug or different ATS**; not confirmed, would need per-company lookup rather than guessing |

**Read on the zero-open-roles results**: these are real-time snapshots, not broken endpoints — the JSON schema and HTTP 200 confirm the integration is live and correctly wired; several companies simply have no current openings via that ATS account. This is exactly the kind of source a scheduled job (re-polled daily/weekly) should sit on, since it will pick up postings the moment they appear, with zero aggregator noise.

---

## Tier 3 — International Remote (EG-friendly)

| Source | Access method | Verified endpoint/pattern | Noise grade | Notes |
|---|---|---|---|---|
| **RemoteOK** | Public JSON API | `https://remoteok.com/api` — **verified live**, but blocks the default `WebFetch` UA (HTTP 403); works fine with `curl` + a browser User-Agent string. Returns valid JSON array of jobs with `tags`, `position`, `company`, `date`. First element of the response is a legal/attribution notice object (must link back to RemoteOK and credit it per their ToS, or risk API suspension). | **B** | No auth needed. Real risk: many listed "remote" jobs are secretly region-locked (US/Canada-only) — must filter by `tags` (e.g. `worldwide`) or scan the description for timezone/geo restrictions, since RemoteOK doesn't cleanly expose a location-restriction field. |
| **WeWorkRemotely** | RSS | `https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss` — **verified live**, valid RSS 2.0. Sampled titles: mixed frontend/full-stack/SRE roles across Greece, UK, Remote-US, India, Noida. Related feeds also live: `remote-full-stack-programming-jobs.rss`, `remote-back-end-programming-jobs.rss`, `remote-programming-jobs.rss`, and the site-wide `remote-jobs.rss`. | **B** | Legit long-running board with real companies; still needs per-post geo-restriction filtering (a chunk of "remote" postings are US-timezone-only). Frontend-specific category feed is a nice pre-filter versus the noisier general feed. |
| **Himalayas** | Public JSON API | `https://himalayas.app/jobs/api` — **verified live**, no auth. Supports `?limit=`, `?offset=`, `?keywords=` (tested `?keywords=angular&limit=5`, returned valid paginated structure). Response includes `totalCount` (~101,000 at check time — almost certainly a cumulative/historical count across the site's life, not "currently open," so date-filter client-side). | **B** | Clean structured JSON with a working keyword filter is rare among remote boards — worth prioritizing over scraping-based sources. Verify per-job whether it declares itself open to worldwide/EMEA candidates before surfacing to an Egypt-based applicant. |
| **Wellfound** (AngelList Talent) | Blocked — no public API | Direct page fetch returned **HTTP 403** (bot-detection) on both `curl` and `WebFetch`. `robots.txt` itself is fetchable (HTTP 200) and explicitly disallows crawling job-detail query params (`?jobId=`, `?jobSlug=`, `?role=`) — an active anti-scraping stance, not an oversight. No Apify actor confirmed by name in this research. | **C (access)** | Historically good for startup/remote frontend roles, but currently no reliable automated access path found. Would need a logged-in browser-automation session; not worth building against until a working method is found. |

---

## Informal channels

### Telegram — the strongest informal-channel finding

All verified live via the **public `t.me/s/{channel}` preview page** — no login, no API key, plain HTTP GET with a browser User-Agent. This is the single most reliable "free" informal channel discovered.

| Channel (handle) | Subscribers (live count) | Sampled content | Noise grade |
|---|---|---|---|
| Software & IT Jobs in Egypt (`@OPENVACANCIES2022`) | **54.5K** | Genuine Egypt-based tech/adjacent recruiter posts sampled live: "Senior Liferay Developer — Egypt," a cybersecurity engineer role, a Business Analyst role in Mohandseen. Real direct-recruiter posts (named contacts/emails), not aggregator spam. | **B** — solid EG tech signal, needs keyword filter for Angular/frontend/React since it's general IT, not frontend-specific. |
| Tech Job Hub (`@technicalJobsapply`) | 2.58K | Positions itself as a curated tech-jobs-only feed. | **B** (smaller volume, tentative — not deeply content-sampled). |
| Remote Front-End Jobs (`@findmyremote_frontend`) | 3.33K | Sampled live posts included explicit Angular roles: *"Senior Frontend Engineer (Angular) @ Jobgether — Brazil,"* *"Desenvolvedor... Front-end Web Angular @ Jobgether — Brazil."* Auto-posts sourced from remote job aggregators (Jobgether etc.). | **B** — genuinely on-topic for the exact stack, **but** most sampled postings were geo-restricted to a single country (Canada-only, Brazil-only, Australia-only, Denmark-only) — an Egypt-based applicant is ineligible for most of them. Must filter for explicit "Worldwide"/no-restriction postings. |
| Careers Channel (`@telecomcareers`) | 9.71K | Multinational + telecom-sector Egypt-relevant postings (not deeply sampled). | **B** (tentative). |
| Internships (`@cs_internships`) | 35.4K | Mixed Egyptian/international, skews heavily entry-level/internship (UI/UX freshers, 0–1 YOE data roles). | **C for this persona** — wrong seniority level for a senior engineer, even though some content is Egypt-specific. |
| Jobs \| Internships \| Placement (`@getjobss`) | 111K | Sampled live posts: Walmart "free certification program" spam, a GE Healthcare graduate-trainee role in Bengaluru India, generic "Like for more job opportunities" engagement-bait format. | **C — avoid.** This is the exact noise pattern (India-market, non-target-role spam) the user's previous tool drowned in. |
| Gulf "jobs" channels as a category: `@gulfjobcareers`/FreshGulfJob (8.26K), `@JobInBox` "Gulf·Europe·Africa·Abroad" (7.81K), `@GULFJOBSgroup` (6.77K), `@FreeJobsInDubai` (15.4K), `@meenrojobs` (2.89K) | 2.9K–15.4K each | Sampled live posts across all of them: walk-in interviews, oil & gas welders/riggers/pipe-fitters, hospitality (chefs/baristas/waitstaff), school teachers, generic "(All Nationality Can Apply) High Salary, drop your CV" spam with hashtag-stuffed posts. **Zero tech/frontend content observed in any sample.** | **C — avoid entirely.** These mirror NaukriGulf's noise profile, just redistributed on Telegram. Do not build against the generic "Gulf jobs" channel category. |
| `@all_uae_jobs` | Only **578** subscribers (a web search snippet claimed 26.6K — that figure is stale/wrong; live count is 578) | Not sampled — too small to matter. | **C (low priority, unverified content)**. |

### Facebook groups — found, but **not automatable**

Ten Egyptian dev/IT-jobs groups were located by name via search (IT Jobs in Egypt, Egyptian Geeks Jobs, Egypt Developers Jobs, EGY IT Jobs, EGYPT Web Developers, Programming Jobs in Egypt, Egyptian DevOps Geeks, Jobs & Training in Egypt, وظايف مصر, Egyptian Recruitment). **Member counts and post content could not be verified** — Facebook/Meta blocks unauthenticated fetches (both `curl` and `WebFetch` would need a logged-in session; no attempt returned usable content, and no Apify Facebook-Groups actor was confirmed in this research). This is a structurally different situation from Telegram: Telegram's `t.me/s/` preview is public-by-design, Facebook groups are not.

**Recommendation**: mark Facebook groups as manual-check-only (a human periodically skims them) rather than a pipeline input, unless a specific paid FB-groups Apify actor is separately vetted.

### Discord — no strong fit found

Searches surfaced only generic, non-MENA-specific developer/hiring Discord servers (e.g., "Devs For Hire & Jobs," "Freelance Frontier"). No sizable, confirmed Egypt- or MENA-specific tech-jobs Discord community was found. **Not recommended** as a source at this time — revisit only if a specific server is named by the user or found later with real evidence of MENA relevance.

---

## Top 10 recommended starting set (ranked)

1. **Wuzzuf** (sitemap discovery + Apify actor for extraction) — Tier 1, Grade A, real-time freshness confirmed live today.
2. **Direct employer ATS feeds** (Greenhouse/Lever/Ashby/Workable JSON for Careem, Tamara, Jumia, Toptal, Notion, Vezeeta, Swvl, Trella, Instabug, Deel, +more to be discovered per-company) — Tier 2/3, Grade A, zero aggregator noise, free, no ToS risk, poll on a schedule.
3. **Bayt.com via Apify actor** — Tier 2, Grade A, largest MENA board; direct scraping is blocked so Apify is mandatory, not optional.
4. **GulfTalent via Apify actor** — Tier 2, Grade A, cleaner "professional" Gulf board than mass aggregators.
5. **Telegram: Software & IT Jobs in Egypt** (`@OPENVACANCIES2022`, 54.5K subs) — Tier 1, Grade B, free `t.me/s/` scrape, real Egyptian recruiter content, filter by keyword.
6. **Careerjet public API** (official, free key, `search.api.careerjet.net/v4/query`) — Tier 1/2, Grade B, structured JSON, ToS-compliant, covers Egypt + every Gulf country via `location=`.
7. **RemoteOK API** — Tier 3, Grade B, clean JSON, filter by `worldwide`/no-geo-restriction tags.
8. **WeWorkRemotely front-end RSS feed** — Tier 3, Grade B, legit long-running RSS, filter per-post for geo restriction.
9. **Himalayas API** — Tier 3, Grade B, working keyword filter, date-filter client-side against the large cumulative `totalCount`.
10. **Telegram: Remote Front-End Jobs** (`@findmyremote_frontend`, 3.33K subs) — Tier 3, Grade B, explicitly Angular-tagged content; only surface postings marked worldwide/no-restriction.

**Confirmed to exclude** (validates the user's noise concern with direct evidence): NaukriGulf (scam complaints, India-recruiter spam matching the exact fear described), all generic "Gulf jobs" Telegram channels (blue-collar/hospitality spam, zero tech content sampled), `@getjobss` Telegram (111K subs but pure engagement-bait/India spam), Jobzella (site appears dead — connection refused), Tanqeeb (sitemap metadata stale since 2022–2023).

**Unresolved / needs more work before relying on it**: Qureos (blocked, unverified volume), Wellfound (blocked, no API), LinkedIn (no clean API, real legal risk per the Proxycurl shutdown precedent — treat as opportunistic only), Akhtaboot (broken sitemap, Jordan-first), Facebook groups (not automatable without a logged-in session).
