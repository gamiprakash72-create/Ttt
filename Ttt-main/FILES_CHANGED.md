# Files changed (relative to the supplied ZIP)

## App code
- `js/cloud.js` (rewritten auth/UI parts): Email + Password sign up / sign in / forgot password / reset password / sign out, mandatory-login gate (`PFTCloud.gate()`), session re-check at startup, e-mail-link handling, different-account protection, error mapping. Removed: mobile fields, synthetic e-mail, recovery codes, "Continue without cloud" (only reachable when `requireLogin:false`). Encrypted sync/backup code unchanged.
- `js/cloud-core.js`: removed the mobile helpers; added `normEmail`, `checkPassword`.
- `config.js`: now documents the public config; ships empty (no credentials).
- `scripts/load-env.js` (new): reads `.env` / environment, validates, refuses secret keys.
- `scripts/build.js`, `scripts/make-standalone.js`: use `SUPABASE_URL`, `SUPABASE_ANON_KEY`, optional `APP_URL`; removed `PFT_MOBILE_EMAIL_DOMAIN`; `.env*` never copied to `dist/`.
- `.env.example`, `.gitignore` (new).
- `package.json`: removed `test:v140`, added `test:auth`; description updated.
- Rebuilt outputs: `standalone.html`, `dist-standalone/*`, `dist/*`.
- `js/app.js`, `index.html`, `css/`, `sw.js`: **unchanged** (UI, theme, charts, reports, calculations untouched).

## SQL
- `supabase/schema.sql`: now the clean final schema (per-user RLS, no owner gate, no mobile objects).
- `supabase/migrations/005_email_password_auth.sql` (new): per-user RLS, drops mobile objects, adds `pft_change_login_email()`.
- `supabase/migrations/002_132_notes_and_stale_guard.sql`: unchanged.
- Removed: `supabase/migrations/003_mobile_login.sql`, `004_mobile_email_login.sql`, `supabase/optional-block-signups.sql`.

## Tests
- New: `tests/email-auth-browser-test.js` (124 checks), `tests/no-gate.js` (harness for the old suites), `tests/sql/assertions-005.sql`, `tests/sql/legacy/*` (old schema + 003/004 kept only as fixtures for the upgrade test).
- Rewritten: `tests/supabase-live-test.js` (e-mail + RLS, for your real project), `tests/mock-supabase.js` (e-mail auth, recover, resend, reset, confirm modes), `tests/sql/run-sql-tests.sh`, `tests/sql/assertions.sql` (works for owner-only and per-user schemas).
- Converted to e-mail login helpers / harness: `tests/browser-test.js`, `v132-browser-test.js`, `v133-browser-test.js`, `v135-browser-test.js`, `notes-browser-test.js`, `master-ledger-browser-test.js`, `financial-audit-test.js`, `input-edge-test.js`, `pdf-standalone-test.js`, `pwa-netlify-test.js`, `storage-test.js` (one `require('./no-gate.js')` line, plus the mobile-to-email changes in browser/v132/v133).
- `tests/unit.test.js`: 3 tests added. Removed: `tests/v140-mobile-login-test.js`, `tests/last-v140-results.json`.

## Docs
- New: `SUPABASE_SETUP.md`, `TESTING_REPORT.md`, `MANUAL_TASKS.md`, `FILES_CHANGED.md`.
- Updated: `README.md`, `DEPLOY.md`, `CHANGELOG.md`. Removed: `SETUP-MOBILE-LOGIN.md`, `TESTING-REPORT-MOBILE-LOGIN.md`.
- Older historical reports (`REPORT*.md`, `TEST-REPORT-*.md`, `PROGRESS.md`) are left as they were; any mobile-login wording in them is outdated.

## Connection fix
- `js/cloud.js`: error classification, Test connection, timeout, key checks, session validation
- `scripts/set-config.js` (new), `tests/connection-diagnostics-test.js` (new), `tests/email-auth-browser-test.js` (message text), `package.json` (`test:conn`)
- `CONNECTION_FIX_REPORT.md` (new)
- Update 2: `js/cloud.js` (preview/viewer detection), `tests/connection-diagnostics-test.js` (+2 checks), `CONNECTION_FIX_REPORT.md`
