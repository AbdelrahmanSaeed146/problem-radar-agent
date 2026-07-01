# Final QA Checklist

Use this to verify the app end-to-end. It works with **no credentials** (mock
mode) and gets progressively more capable as you add keys.

## 0. Build & tests

```bash
npm install
npm run build     # ✅ compiles
npm run lint      # ✅ no errors
npm run test      # ✅ all tests pass
```

## 1. Dashboard starts

- [ ] `npm run dashboard` → open http://localhost:4317
- [ ] Sidebar shows Problems, Sources, Manual Import, Weekly Memo, Runs, Reports, Settings

## 2. No-credentials (mock) path

- [ ] **Sources** → **Run daily (mock)** completes; summary shows collected/kept/classified
- [ ] **Problems** lists classified items; filters/sort work
- [ ] Open a problem → detail drawer shows score breakdown, evidence quote, original text
- [ ] Change **status** (saved / needs_interview / …) and **save notes** → persists
- [ ] **Runs** shows the run; **Reports** shows a daily report
- [ ] **Manual Import** → paste text → items appear in Problems
- [ ] **Weekly Memo** → Generate → memo renders with themes + opportunities

## 3. Credentials (Settings)

- [ ] Save AI + Reddit values; secrets show masked (`sk-••••abcd`), never in full
- [ ] Re-open Settings → secrets still masked; blank re-save keeps them
- [ ] **Clear** removes a secret
- [ ] `data/local-secrets.json` and `data/local-settings.json` exist and are git-ignored (`git check-ignore` lists them)

## 4. Connection tests (user-triggered only)

- [ ] **Test AI** — with a key: succeeds; without: clear "no key" message (no crash)
- [ ] **Test Reddit** — with creds: OAuth ok; without: clear message
- [ ] **Test Telegram** — only when enabled; otherwise skipped cleanly
- [ ] **Test Apify** — only when enabled + token; validates token only (no actor run)

## 5. Real runs (once creds exist)

- [ ] With Reddit creds → **Sources → Reddit → Real run** collects live posts
- [ ] With AI key → items are classified by NaraRouter (check `ai_provider` in detail)
- [ ] With both → **Run daily (auto)** produces real classified problems in the dashboard

## 6. Apify safety (must all hold)

- [ ] Apify sources show **disabled** by default
- [ ] Apify is **absent** from the daily-scan results (paid never auto-runs)
- [ ] **Preview input** shows the actor input without running
- [ ] A real Apify run requires master flag + actor flag + token + configured input + explicit click (with a credit warning)

## 7. Telegram is optional

- [ ] Runs complete and reports are stored even with Telegram disabled/misconfigured

## 8. Errors are visible in the UI

- [ ] A failed action shows a toast + inline message (not only console/logs)
- [ ] Sources with missing credentials show a clear reason

## CLI equivalents (optional)

```bash
npm run test:reddit -- --real
npm run test:ai -- --real
npm run run:daily -- --real --hours=48
npm run run:weekly
npm run test:telegram -- --real   # only if Telegram configured
```

## Definition of done

With no credentials, mock mode works. With AI + Reddit keys, a real run produces
classified problems visible in the dashboard. Telegram stays optional; Apify
stays opt-in and cannot spend credits by accident. Build/lint/tests pass and no
secrets are committed.
