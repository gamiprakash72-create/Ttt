# 1.3.6 — Automatic local save and weekly cloud sync

- Financial data is automatically saved to IndexedDB shortly after changes settle (debounced), rather than waiting for the user to press Manual Save.
- Encrypted cloud sync is checked every 15 minutes and runs when the last successful sync is at least 7 days old, while the app is open, signed in and online.
- The app checks for overdue sync on startup, when returning to the tab, and when the device comes back online. A closed browser cannot run a timer; overdue sync resumes on the next open.
- Manual Save, Manual Backup, Restore and Sync Now remain available.
- Automatic saving pauses for potentially destructive record removals, cross-tab save conflicts, migration states, restored backups or local storage failures; Manual Save remains the explicit confirmation path.
- Browser-level background sync while the app is fully closed is not available in this implementation.

# Changelog

## Manual save only (service worker 1.3.6)
- Auto save, save-time read-back verification, automatic save retry, automatic cloud sync and automatic cloud backup are removed.
- New buttons on every screen: **Manual Save**, **Manual Backup**, **Manual Restore**. Data is stored only when Manual Save is pressed; a restore or statement import stays on screen until then.
- Manual Save asks first when it would remove stored records, replace them with a restored backup, or overwrite data saved by another tab.
- "Sync now" requires saved data and asks first; old cloud backups are no longer pruned automatically.
- Exception: "Erase this device's data" (different account, type ERASE) still writes at once.
- Older tests that expect auto save / auto sync need updating.

## Email + Password login update (replaces the mobile-login update)
- Cloud sign-in is now Supabase **Email + Password only**, and it is **mandatory**: no dashboard page renders without a signed-in session; no "Continue without cloud".
- New: Create account (e-mail + password + confirm), Sign in, **Forgot password** (Supabase reset e-mail), **Reset password** screen (opened from the e-mail link), session re-check at startup, Sign out -> login screen, "Change password by e-mail" in Settings.
- Works with "Confirm email" ON (recommended; the app tells the user to confirm and can resend) or OFF.
- Separate accounts on one device are kept apart: a different account signing in on a device that holds someone else's data is stopped (download a backup, or erase it, first); nothing is uploaded into the wrong account.
- Removed: mobile-number fields/validation, synthetic `<digits>@domain` e-mails, recovery codes, `PFT_MOBILE_EMAIL_DOMAIN`, migrations 003 and 004 and `optional-block-signups.sql`.
- SQL: `supabase/schema.sql` is now the clean final schema (per-user RLS). Existing projects run `supabase/migrations/005_email_password_auth.sql` (per-user RLS, drops the mobile objects, adds `pft_change_login_email()` to move an existing account to a real e-mail in place). Financial data is never touched.
- Config: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (+ optional `APP_URL`) from the environment or `.env`; `config.js` ships empty (no credentials in source).

## Mobile-login update (on top of 1.3.5): cloud login is now Mobile number + Password
- Changed ONLY the cloud sign-in: email+password -> mobile number + password (create account with confirm password, show/hide password, sign out, remembered session, duplicate numbers refused, forgot password via a one-time recovery code; no SMS/OTP/paid service). See SETUP-MOBILE-LOGIN.md.
- New `supabase/migrations/003_mobile_login.sql` (per-user Row Level Security, recovery code functions, `pft_link_mobile` for the existing account). No financial data is read, moved or deleted.
- Files touched: js/cloud.js, supabase/*, tests (mock + 3 suites adapted, new v140 suite and SQL assertions), docs, rebuilt dist/ and standalone.html. No other app code changed.

## 1.3.5 revision 3 (2026-12-15): PWA / Netlify verification and input checks (no financial-rule changes)
- Added `tests/pwa-netlify-test.js` (117 checks): manifest, icon pixel sizes, service-worker file list vs dist/, every file referenced by index.html is precached, headers, no secret key in dist/, dist/standalone.html byte-identical to root standalone.html, and a real Chromium run that registers the service worker, goes OFFLINE, reloads and opens the app shell. Negative control confirmed it fails on a wrong icon size and a missing precache file.
- Added `tests/input-edge-test.js` (16 checks): negative, zero, empty, text, 1e12 amounts are refused and nothing is stored; 0.01 / 12.345 / 1234567.89 stored without float damage; empty date never stored empty; month boundary; pending entries not in approved totals.
- Changed `scripts/build.js`: `dist/` (the Netlify publish folder) no longer contains `screenshots/` or the .md report files. They stay in the ZIP.
- content:// : cannot be fixed from inside a page (the browser gives such a page no storage). The app detects it, says so, and points to standalone.html / the https site. Unchanged.

## 1.3.5 revision 2 (2026-12-15): verification and test-infrastructure fixes (no feature changes)
- Fixed: the three migration test suites depended on old project folders outside the ZIP, so their migration checks silently did not run. Real legacy releases are now shipped in `tests/fixtures/` (pinned by SHA-256); v132 now runs 103/103, v133 109/109.
- Fixed: `npm test` rebuilt `standalone.html` only AFTER the suites that load it, so they could test a stale build. `pretest` now builds first; new `npm run check:fresh` (scripts/check-fresh.js) fails when dist/, dist-standalone/ or standalone.html differ from the current source.
- Fixed: the upgrade marker said `from 1.3.4` for any older data; now `<=1.3.4`.
- Added tests: independent financial oracle (tests/financial-audit-test.js, 28 checks, integer-paise arithmetic), real previous-release IndexedDB migration + backup-file restore (v135), reconciliation-history preservation, fixture integrity.
- SQL row-level-security tests now run (PostgreSQL 16 available): all assertions pass for fresh install and upgrade. This is local PostgreSQL with an auth stub, NOT Supabase.

# 1.3.5
- Added: Daily Entry tab (default Notes screen), daily totals, date history with filters/search, edit and confirmed delete.
- Added: Pending / Approved / Rejected status, Review screen (approve all valid entries of a month, reject, reopen to correct), audit trail on every entry.
- Added: daily, weekly and monthly reports (approved entries only); Home "Today" card with pending count.
- Added: Statements lists manual bank transactions; Settings > Data check; cloud card says NOT CONFIGURED when no Supabase project is set.
- Added: first-run safety copy of the 1.3.4 Notes (no records rewritten); PWA shortcuts.
- Changed: Notes header title is "Notes"; the 1.3.4 entry screen is the "Month" sub-tab; rejected entries never take part in approval or bank matching.
- Fixed: budget-notification browser test (it asked headless Chromium for notifications it can never show; it now checks the app's own call).
- Unchanged by design: all financial rules, bank-statement matching, storage layout (IndexedDB v3), Supabase schema.
- Old test suites were adapted only for the renamed header and the Notes tab opening on Daily (see TEST-REPORT-1.3.5.md).

# 1.3.4
- Settings: Test Storage button (temporary key only), IndexedDB status, browser info, last save failure.
- Saving: up to 2 delayed retries for temporary transaction errors (the retry path has no dedicated test).
- index.html: missing-file message now explains Android content://.
- standalone.html now also written at the project root.
Older history: CHANGES.txt

## Connection diagnostics
- Network errors are no longer reported for non-network failures; added Test connection, request timeout, key validation, session validation, `scripts/set-config.js`.
