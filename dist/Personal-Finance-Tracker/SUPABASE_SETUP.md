# Supabase setup: Email + Password login

The app uses **Supabase Auth, Email + Password only**. There is no SMS, OTP, phone provider or paid service. Login is **mandatory**: the dashboard is never shown without a signed-in session.
You need a free Supabase project and about 15 minutes. Menu names in the Supabase dashboard move around from time to time; if one is not where described, use the dashboard search.

## 1. Create the project
1. https://supabase.com > New project. Choose a region near you and a strong database password (you will not need it in the app).
2. Wait until the project is ready.

## 2. Create the database table (SQL)
Open **SQL Editor > New query**, paste the whole of `supabase/schema.sql`, press **Run**. It is safe to run twice.
It creates `public.pft_records` with Row Level Security: every row belongs to one user (`user_id = auth.uid()`), so a signed-in user can only read / write / delete **their own** rows and the anon role can do nothing.

**Already have a project from an earlier release** (owner-only login or the mobile-number login)? Do **not** run `schema.sql` again. Instead run, in order, only what you have not run yet:
`supabase/migrations/002_132_notes_and_stale_guard.sql` (only if your project is older than 1.3.2), then `supabase/migrations/005_email_password_auth.sql`.
Take a backup first (app: Settings > Download backup). Migration 005 never touches `pft_records` rows. See step 8 for moving existing accounts to a real e-mail.

## 3. Turn on E-mail sign-in, turn off everything else
**Authentication > Sign In / Providers** (older dashboards: Authentication > Providers):
- **Email**: enabled. Keep **"Confirm email" ON** (recommended: it proves the address is real, which "Forgot password" needs). The app handles both settings.
- **Phone**: leave **disabled**. **Anonymous sign-ins**: leave disabled. No other provider is used.
- Make sure **"Allow new users to sign up"** is on (otherwise nobody can register).
- Optional: raise the minimum password length (the app itself requires 8 characters).

## 4. URL configuration (needed for the e-mail links)
**Authentication > URL Configuration**:
- **Site URL**: the https address where the app is hosted, e.g. `https://your-app.netlify.app`.
- **Redirect URLs**: add the same address (and `http://localhost:8080/**` or whichever local address you test with). The password-reset and confirmation links only work for addresses on this list.
Opening `standalone.html` straight from your disk (`file://`) cannot be a redirect target: for e-mail links to work, host the app (Netlify, GitHub Pages, any static host) and use that address.

## 5. E-mail delivery (important)
Supabase's built-in mail service is for testing only: it is heavily rate-limited (a few mails per hour) and, on current projects, **only delivers to addresses of your own Supabase organisation members**. For real users set up your own SMTP: **Authentication > Emails > SMTP Settings** (Resend, Brevo, SendGrid, Gmail app password, ... any SMTP provider; most have a free tier). Without it, sign-up confirmation and "Forgot password" mails will not reach other people.
Optionally edit the mail texts under **Authentication > Emails > Templates** (keep the `{{ .ConfirmationURL }}` link).

## 6. Put the PUBLIC values into the app
Dashboard **Project Settings > API** (or **API Keys**): copy the **Project URL** and the **anon / publishable** key.
**Never** use the `service_role` / `secret` key anywhere in this app: the build refuses it and the app refuses it.

Choose ONE way:

**A. Build with environment variables / `.env` (recommended)**
```
cp .env.example .env          # then edit .env
SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
SUPABASE_ANON_KEY=YOUR-PUBLIC-ANON-OR-PUBLISHABLE-KEY
APP_URL=https://your-app.netlify.app        # optional but recommended: where e-mail links return to
npm run standalone     # writes dist-standalone/standalone.html (single file) and standalone.html
npm run build          # writes dist/ for hosting
```
On Netlify set the same three variables in Site settings > Environment variables; `netlify.toml` already runs `node scripts/build.js`. `.env` is git-ignored and is not copied into `dist/`.

**B. Edit `config.js`** (when you serve the project folder as it is): set `supabaseUrl` and `supabaseAnonKey` (and optionally `appUrl`).

**C. Enter them once in the app**: while neither A nor B is done the app shows a **"Setup needed"** screen (and nothing else) with two fields for the Project URL and anon key. They are stored in this browser only. Useful for the downloaded single-file `standalone.html`.

## 7. First use
1. Open the app. You see the sign-in screen only.
2. **Create account**: e-mail, password (8+ characters), repeat password. With "Confirm email" ON, open the mail Supabase sends, then sign in.
3. After the first sign-in the app asks you to create an **encryption passphrase**. Your data is encrypted on your device before it is uploaded; **if you forget the passphrase nobody can recover the cloud data**. The passphrase is not your password and does not change when you reset the password.
4. Forgot your password: **Forgot password?** > enter e-mail > open the mailed link > choose a new password > sign in.

## 8. Moving an existing mobile-login account to e-mail
Accounts created by the old mobile login have an internal address like `919876543210@your-domain`, which cannot receive mail. After running migration 005, in the SQL editor:
```sql
select public.pft_change_login_email('919876543210@your-old-domain', 'you@gmail.com');
```
(The old address is in **Authentication > Users**.) The account keeps its user id, its password and all its cloud data; it then signs in with the real e-mail and the old password, and "Forgot password" works. Do this once per account. The helper cannot be called from the app or the API.

## 9. Check it
- `npm run test:live` with your values (see `tests/supabase-live-test.js` header) runs the real-project checks and tells you what only you can check in your inbox.
- Then work through `MANUAL_TASKS.md`.

## Security notes (read once)
- The browser only ever holds the public anon key plus the signed-in user's token. What a user can read is decided by Postgres Row Level Security, not by the app.
- The sign-in screen protects the **screen**. Data already stored on a device lives in that browser's storage, like any offline-first app: sign-out does not erase it (so the app keeps working offline). On a shared device, use separate browser profiles; a different account signing in on a device that holds someone else's data is stopped and must download a backup or erase it first.
- Cloud data is additionally AES-GCM encrypted with the passphrase before upload.

## Troubleshooting "could not complete the request to Supabase"
Press **Test connection** on the sign-in screen. See `CONNECTION_FIX_REPORT.md` for causes (paused project, blocked network, wrong URL, bad key). To bake your settings into a built standalone: `node scripts/set-config.js standalone.html <URL> <PUBLISHABLE_KEY> [APP_URL] [out.html]`.
