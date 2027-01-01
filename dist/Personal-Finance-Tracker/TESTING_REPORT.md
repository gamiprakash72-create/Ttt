# TESTING REPORT: Email + Password login conversion

Date: 2026-12-19. Environment: Linux container, Node, Chromium (Playwright), PostgreSQL 16 (local).

## Read this first: what kind of test each result is
| Kind | What it proves | What it does NOT prove |
|---|---|---|
| **LOCAL / MOCK** (JS suites) | The app's own logic: login gate, forms, validation, messages, session storage / refresh, logout, reset-link handling, per-account separation, what is sent over the wire. The network is `tests/mock-supabase.js`, a hand-written imitation of Supabase Auth + PostgREST. | That a real Supabase project accepts these calls, delivers e-mails, honours redirect URLs, or enforces RLS. |
| **LOCAL POSTGRES** (SQL suites) | The SQL files run on real PostgreSQL 16 and the RLS policies isolate users, using a small stub of the `auth` schema and `auth.uid()`. | Supabase's own `auth` internals (GoTrue tables), roles and grants may differ. It is **not Supabase**. |
| **LIVE Supabase** | Real project behaviour. | **NOT RUN. No Supabase project or credentials were available. Nothing in this report is a live pass.** |

`tests/supabase-live-test.js` is ready for you to run against your project (`npm run test:live`); it was only dry-run against the mock to validate the script itself (24/24 against the mock, which says nothing about Supabase).

## Summary
| Suite | Kind | Result |
|---|---|---|
| Unit tests (`npm run test:unit`) | local | **96 passed, 0 failed** (incl. 3 new e-mail / password helper tests) |
| Email-auth browser suite (`npm run test:auth`, new) | local / mock | **124 passed, 0 failed** |
| SQL suites A-E (`npm run test:sql`) | local PostgreSQL | **108 assertions passed, 0 failed** |
| Existing feature suites, run with the test-only switch `requireLogin:false` (see note) | local / mock | browser 41, notes 52, master ledger 8, audit 28, input-edge 16, v132 cloud 104, v133 storage 109, v135 83, pdf 17, PWA/Netlify 117: **all passed, 0 failed** |
| `npm run check:fresh` (dist and standalone match source) | local | passed |
| **Live Supabase suite** | LIVE | **NOT RUN** |

Note on the existing suites: they were written for a local-first app that opens the dashboard directly. Login is now mandatory by default, so they run through `tests/no-gate.js`, which forces the documented config switch `requireLogin:false` in the test browser only. That keeps their ~600 financial / offline / layout checks meaningful. The mandatory-login behaviour itself is tested only by the new suite, which does **not** use that switch. Their login helpers were converted from mobile number to e-mail (`#c-email`, e-mail test users).
The shipped default is `requireLogin` = true (fail-safe: only an explicit `false` disables it; `scripts/build.js` warns loudly if `REQUIRE_LOGIN=false` is used).

## Your requested tests
Legend: **M** = mock/local browser test (passed). **P** = local PostgreSQL (passed). **LIVE** = not run, needs you.

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Email signup | PASS (M) | valid sign-up signs in then asks for the encryption passphrase; request body is exactly `{email,password}` (trimmed, lower-case); invalid e-mail, mobile number in the e-mail field, short password, password = e-mail, mismatch, sign-ups disabled, weak-password (server) all refused with clear messages; "Confirm email" ON path: confirmation notice, sign-in blocked until confirmed ("not confirmed yet"), Resend works, sign-in works after confirming. LIVE: not run. |
| 2 | Email login | PASS (M) | any-case / padded e-mail accepted; lands on Home; empty fields, missing password messages; Supabase unreachable gives a friendly message; works on index.html, standalone over http and standalone over file://. LIVE: not run. |
| 3 | Incorrect password | PASS (M) | "Incorrect e-mail or password", no session stored, no dashboard; unknown e-mail returns the **identical** message (no account enumeration); repeated failures trigger a temporary lock; password never written to storage. |
| 4 | Duplicate email | PASS (M) | refused with "already exists" for both Supabase behaviours: confirm OFF (`user_already_exists`) and confirm ON (look-alike user with empty `identities`). LIVE: the live script checks both; not run. |
| 5 | Forgot password | PASS (M) | request goes to `/auth/v1/recover` with `redirect_to` = the app; known and unknown e-mail give the same message; empty e-mail refused; rate-limit (429) and mail-not-configured (500) give helpful messages. **E-mail delivery itself: NOT TESTED (needs real Supabase + SMTP).** |
| 6 | Password reset | PASS (M) | the e-mail link (`#access_token=...&type=recovery`) opens "Reset your password"; token is removed from the address bar and never stored as a session; short / mismatch / same-as-old refused; success returns to login (not auto-logged in); new password works, old does not; the same link used twice is refused; expired link (`#error=otp_expired`) shows a clear message. **Real Supabase link / redirect-URL behaviour: NOT TESTED.** |
| 7 | Session persistence after refresh | PASS (M) | refresh keeps the dashboard open; works when Supabase is unreachable (offline-first); expired access token refreshed silently; stored session holds tokens + e-mail, never the password; a session whose user was deleted is dropped at startup. |
| 8 | Logout | PASS (M) | returns to the login screen; session removed from storage; refresh stays on login; forced render shows no data; server session revoked; sign-in again restores the same local data intact. |
| 9 | Dashboard protection | PASS (M) | with no config: "Setup needed", no dashboard; with config and no session: only the login form; deep links `?tab=daily/review/set`, forcing every tab via `render()`, and pre-seeded local data all show nothing while signed out; `service_role` / `sb_secret` keys and non-Supabase URLs refused. Note: protection is of the **UI**. Local data stays in the browser's own storage (see limits). |
| 10 | User-specific data access | PASS (M) | account A's data never appears for B (other device); A's cloud rows unchanged by B; a direct REST read with B's token returns only B's rows; anon key alone gets 401. **On the mock only.** |
| 11 | RLS security checks | PASS (P) / LIVE not run | local PostgreSQL: per-user policies, B cannot read / update / delete A's rows, spoofed `user_id` is overwritten by the trigger, anon has no access, owner-only legacy schema still refuses outsiders, migration 005 is idempotent. **Not verified on a real Supabase project.** |
| 12 | Existing project tests | PASS | all suites above green; failures that appeared during the change (mobile login helpers, welcome screen text, passphrase step) were fixed in tests/app code. |

## Additional checks (all passed)
- Source scan: no mobile / phone / OTP / recovery-code identifiers remain in code (comments excluded); obsolete files removed; migration 005 mentions old mobile objects only in `drop` statements; no real-looking keys or project URLs in source; `service_role` appears in the frontend only in the "refuse a secret key" check.
- Shared device: a different account signing in on a device holding someone else's data is stopped ("different account"), nothing is uploaded, backup download offered, erase requires typing ERASE; the original owner's cloud data is untouched and restores on a new device.
- Existing local data (pre-update install) is **not erased**: after login it opens, then backs up to the signed-in account once the passphrase is entered.
- Layout: login and forgot screens fit a 360 px phone without horizontal scroll. Screenshots: `screenshots/150-*.png`.
- SQL scenarios: A fresh install; B upgrade from 1.3.0; C 1.3.5 + mobile migrations 003/004 then 005 twice; D owner-only 1.3.5 then 005; E clean install then 005. `pft_change_login_email` keeps user id, password hash and financial rows, is not callable by `anon` / `authenticated`.

## Known limits / not tested
1. **Nothing was run against a live Supabase project.** Real e-mail delivery, SMTP, Site URL / Redirect URL configuration, the real GoTrue error codes (the app matches both codes and message text, modelled on documented behaviour) and the real `auth` schema effects of `pft_change_login_email` still need your check (MANUAL_TASKS.md).
2. Client-side gate only protects the screen. Anyone with access to the device's browser profile can read its local storage; this is inherent to an offline-first web app. Cloud data is protected by RLS and by client-side encryption.
3. A signed-in user on a device that has no stored passphrase key lands on the dashboard with a "locked" banner (cloud sync paused until the passphrase is entered); an empty new device is held at the passphrase screen. This is deliberate so a forgotten passphrase never locks someone out of data already on their device.
4. Installing packages was not possible here (network off); no new dependencies were added.
