# Connection error fix - report

**Status: NOT verified against your real Supabase project.** I could not reach `https://vkklcfuhilwdkbxxsjly.supabase.co` from my sandbox (the host is blocked there) and your publishable key was never given to me, so I did not use or invent one. Everything below was tested against local simulations only. I do not claim the problem is fixed for you; press **Test connection** in the new file to learn the real cause.

## Root cause
Confirmed in the code: every `TypeError` in the sign-in/sign-up flow was reported as "Cannot reach Supabase. Check your internet connection and try again." That includes a key pasted with a hidden space or line break, and bugs inside the app. So the message did not prove the network was down.

The real cause on your device is **unknown**. A browser only says "Failed to fetch" for all of these:
- no internet, VPN, firewall, antivirus, ad-blocker or school/work filter blocking `*.supabase.co`
- the Supabase project is paused (free tier pauses after inactivity) or deleted
- a mistyped Project URL
- a key containing a hidden character
- a CORS or browser-policy block

## What changed (`js/cloud.js`)
- Only a failed `fetch()` is reported as a network problem; other errors say "Unexpected error inside the app" and are logged to the console.
- The network message now lists likely causes and a technical details line (error, endpoint, page origin, online state, key type).
- New **Test connection** button on the sign-in and forgot-password screens. It checks the page origin, online state, key type, and `/auth/v1/settings`. It reports: key rejected (401/403), wrong URL (404), paused project (5xx), email provider or sign-up disabled, and "reachable but blocked by the browser (CORS)" vs "no connection at all".
- A 401/403 caused by a bad key now says the key was rejected, not "Incorrect e-mail or password".
- A 200 reply that is not a session (for example a wrong URL answering `{}`) is rejected with an explanation. Before, it was accepted as a login.
- Setup screen refuses keys with spaces, line breaks or odd characters.
- Request timeout (default 20 s, `requestTimeoutMs`) so it never spins forever.
- `Authorization: Bearer` is sent only for a signed-in user or a legacy JWT anon key. The publishable key goes in `apikey` only.
- `scripts/set-config.js` (new): bake the URL and key into a standalone file without touching the source.
- Unchanged: email + password only, mandatory login, signup, confirmation, forgot/reset, logout, all finance features, SQL, user data. No secret keys. No migrations rerun.

## Tests (all LOCAL / MOCK; none touch a real Supabase project)
| Suite | Result |
|---|---|
| unit | 96/96 |
| connection diagnostics (new; file:// and http://, DNS failure, 401 key, 503 paused, timeout, healthy, email disabled, offline, internal TypeError, headers, bad-key characters) | 20/20 |
| email auth browser (mock Supabase) | 124/124 |
| other browser/PWA/audit suites | all pass |
| `check:fresh` | OK |
| live test `npm run test:live` | NOT run |

Not covered: real browser CORS enforcement (the sandbox forces Chromium through a proxy, so I could not simulate it), so the CORS wording of Test connection is untested. GitHub Pages was not tested; only a plain `http://` origin and `file://` were.

## What to do now
1. Open the new `Personal-Finance-Tracker-standalone.html`, enter your Project URL and publishable key on the Setup screen (or run `node scripts/set-config.js standalone.html <URL> <KEY>`).
2. Press **Test connection** and read the result.
3. Open `https://vkklcfuhilwdkbxxsjly.supabase.co/auth/v1/health` in a browser tab. An answer (even an error JSON) means the host is reachable. Nothing or a timeout points to your network, or a paused project: check the Supabase dashboard and press Restore.
4. Check Authentication > Providers > Email is enabled, and add your page URL under Authentication > URL Configuration.
5. Run `npm run test:live` with your URL and key to get a real live test.

---
## Update 2: Android preview origin (appassets.androidplatform.net)
Your diagnostic showed: online = yes, URL and key recognised, `TypeError: Failed to fetch`, origin `appassets.androidplatform.net`, project healthy in the dashboard.

**Most likely root cause (strong evidence, not proof):** `appassets.androidplatform.net` is the fake address an Android WebView uses for files shown in an in-app preview or viewer. Those previews normally block connections to outside servers (a content-security rule of the host app, which the HTML file cannot override). A blocked request ends as `TypeError: Failed to fetch` while Supabase is perfectly healthy. Nothing in your key, URL or headers is implicated: the diagnostic recognised both, and the attached file's own code adds no restriction (it has no Content-Security-Policy that blocks requests).
I did **not** assume CORS: Supabase answers browsers with open CORS headers, and the project was never reachable from here to test.

**Fix:** the app now detects a preview/viewer origin (an `androidplatform.net` address, or a page inside a frame) and says so in the sign-in error and in Test connection, instead of the generic message. It cannot make a blocking preview allow the request. **To actually connect, save the HTML to the phone and open it in Chrome** (or host it on https, for example GitHub Pages or Netlify).

Note: the attached file has an EMPTY built-in config. The URL and key you enter live in that browser/preview's own storage. A new browser or viewer starts empty, so enter them again in Chrome, or bake them in with `scripts/set-config.js`.

**Tests this round (all local):** unit 96, connection suite 22/22 (new: preview origin simulated with a blocked request), email-auth 124/124, every other suite green, `check:fresh` OK.
**Live tests: NOT done.** My sandbox cannot reach `*.supabase.co` and I do not have your key. Health endpoint, real sign-up/login and session persistence on your project are unverified. Remaining step for you: open the file in Chrome, enter URL and key, press Test connection.

---
## Update 3: your screenshot
Opening `https://vkklcfuhilwdkbxxsjly.supabase.co` in your phone browser returned `{"error":"requested path is invalid"}`. That is Supabase's normal answer for the bare address (no API path), so it **proves your phone can reach the project over HTTPS and the project is up** (this is a real observation from your device, not something I tested). It rules out: wrong or misspelled URL, DNS, paused project, and a network/firewall block of supabase.co.

What it does not test is the Auth API or your key. The only remaining difference is the environment that showed "Failed to fetch": the in-app viewer (`appassets.androidplatform.net`). A page running in a normal Chrome tab can reach the same host. So the cause is the viewer blocking the page's outside requests, not the endpoint, URL or key. Auth endpoints used (`/auth/v1/signup`, `/token`, `/recover`, `/user`, `/logout`, `/settings`) and headers (`apikey`, plus `Authorization` only for a user token or legacy JWT key) were re-read and are correct.

Changes: only the Test connection text (it now lists `requested path is invalid` as a sign the server is reachable). Nothing else was needed.

Tests: connection suite 22/22, email-auth 124/124 (one run in five had 2 timing-related failures that did not repeat in 4 reruns), `check:fresh` OK. All local/mock. **Not verified live:** sign-up, login, session and logout on your project. Do that in Chrome: save the file, open it from Downloads in Chrome, enter URL + key, press Test connection.

Also: the old text "Cannot reach Supabase. Check your internet connection" exists only in older files. If you still see it, you are running an older copy.
