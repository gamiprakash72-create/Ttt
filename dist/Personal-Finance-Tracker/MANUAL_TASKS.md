# Tasks you must do yourself in Supabase

Nothing below could be done or verified from here: no Supabase project was available. Tick them off in order.

- [ ] Create (or choose) a Supabase project.
- [ ] SQL Editor: run `supabase/schema.sql` (new project) **or** `supabase/migrations/005_email_password_auth.sql` (existing project; back up first).
- [ ] Authentication > Sign In / Providers: **Email enabled**, **Confirm email ON**, sign-ups allowed, **Phone disabled**, anonymous disabled.
- [ ] Authentication > URL Configuration: **Site URL** = your hosted app address; **Redirect URLs** include it (and your local test address).
- [ ] Authentication > Emails > SMTP Settings: configure **your own SMTP** so confirmation / reset mails reach real users (the built-in sender only reaches your own team members and is rate-limited).
- [ ] Project Settings > API: copy **Project URL** + **anon/publishable** key into `.env` / Netlify variables / `config.js` (never the service_role key). Rebuild: `npm run standalone && npm run build`.
- [ ] Existing mobile-login users: run `select public.pft_change_login_email('<old internal address>', '<real e-mail>');` once per account (SUPABASE_SETUP.md section 8), then tell them to sign in with the e-mail and their old password.
- [ ] Optional cleanup of unused old objects is done by migration 005 itself; check SQL Editor output for "Could not drop trigger ..." notices (then drop `pft_block_extra_users` by hand if sign-up says registration is closed).
- [ ] Run the live tests: `SUPABASE_URL=... SUPABASE_ANON_KEY=... PFT_TEST_EMAIL=you@gmail.com npm run test:live` (needs Confirm email OFF temporarily for the login/RLS part; switch it back ON), then delete the throw-away users it prints the SQL for.
- [ ] Manual checks no script can do (inbox required): sign up from the app and receive the confirmation mail; click it and return to the app; Forgot password mail arrives, link opens the "Reset your password" screen, new password works, old one does not; refresh keeps you signed in; sign out returns to the login screen.
- [ ] Two-account check on the real project: user A saves data, user B (other browser) sees none of it.
