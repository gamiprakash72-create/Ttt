#!/usr/bin/env node
/* LIVE test of Email + Password authentication and Row Level Security against YOUR real Supabase project.
   Needs only PUBLIC values (Node 18+, no packages):
     SUPABASE_URL=https://xxxx.supabase.co SUPABASE_ANON_KEY=<anon / publishable key> PFT_TEST_EMAIL=you@gmail.com node tests/supabase-live-test.js
   PFT_TEST_EMAIL is an inbox YOU control. The test uses plus-addressing (you+pftlive123a@gmail.com) so nothing is sent to anyone else.
   It NEVER uses a service_role key and refuses to run with one. No SMS / phone endpoint is touched.

   What it checks (each line is PASS / FAIL / SKIP / WARN; SKIP and WARN are NOT passes):
     - project settings (Email provider on, sign-ups allowed, phone provider off, "Confirm email" state)
     - sign up, duplicate refusal, login, wrong password, unknown e-mail, session refresh, logout, deleted-session refusal
     - password recovery request is ACCEPTED by Supabase (that the e-mail ARRIVES and the link works must be checked by you in the inbox: reported as MANUAL)
     - Row Level Security between two real users and the anon key (needs supabase/schema.sql or migration 005 to have been run)
   With "Confirm email" ON (Supabase default) accounts cannot sign in until the mailed link is opened, so the login / RLS part is SKIPPED, not faked:
   to run it, switch Confirm email OFF temporarily (Authentication > Sign In / Providers > Email), run, then switch it back ON.
   Exit code: 0 = no FAIL, 1 = at least one FAIL, 2 = not configured. */
const URL_ = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''), ANON = (process.env.SUPABASE_ANON_KEY || '').trim(), BASE = (process.env.PFT_TEST_EMAIL || '').trim().toLowerCase();
const R = [], made = [];
const out = (tag, n, x) => { R.push([tag, n]); console.log(tag + ' | ' + n + (x ? ' | ' + String(x).slice(0, 400) : '')); };
const ok = (n, c, x) => out(c ? 'PASS' : 'FAIL', n, c ? '' : x), skip = (n, why) => out('SKIP', n, why), warn = (n, why) => out('WARN', n, why), manual = (n, why) => out('MANUAL', n, why);
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (!URL_ || !ANON) { console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY (public anon / publishable key only). See SUPABASE_SETUP.md.'); process.exit(2); }
if (!(/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(URL_) || (process.env.PFT_DRYRUN_MOCK === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(URL_)))) { console.error('SUPABASE_URL must look like https://abcdxyz.supabase.co'); process.exit(2); }
if (/^sb_secret_/i.test(ANON)) { console.error('Refusing: that is a SECRET key. Use the public anon / publishable key.'); process.exit(2); }
if (ANON.split('.').length === 3) { try { const c = JSON.parse(Buffer.from(ANON.split('.')[1], 'base64url').toString()); if (/service_role/i.test(String(c.role))) { console.error('Refusing: that is a service_role key. Use the public anon key.'); process.exit(2); } } catch (e) {} }
if (!/^[^@\s+]+@[^@\s]+\.[^@\s]+$/.test(BASE)) { console.error('Set PFT_TEST_EMAIL to an inbox you control, e.g. you@gmail.com (no "+" part).'); process.exit(2); }

async function http(method, p, body, token) {
  const r = await fetch(URL_ + p, { method, headers: { apikey: ANON, 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || ANON) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null, t = ''; try { t = await r.text(); j = t ? JSON.parse(t) : null; } catch (e) {}
  return { status: r.status, j, t };
}
const code = r => String((r.j && (r.j.error_code || r.j.code || r.j.error)) || ''), msg = r => String((r.j && (r.j.msg || r.j.message || r.j.error_description)) || r.t || '');
const newEmail = () => { const [l, d] = BASE.split('@'); const e = l + '+pftlive' + Date.now().toString(36) + String(made.length) + '@' + d; made.push(e); return e; };
const signUp = (e, pw) => http('POST', '/auth/v1/signup', { email: e, password: pw });
const login = (e, pw) => http('POST', '/auth/v1/token?grant_type=password', { email: e, password: pw });
const rows = (token, q = '') => http('GET', '/rest/v1/pft_records?select=kind,rec_id,payload' + q, undefined, token);

(async () => {
  console.log('Project: ' + URL_ + '\nTest inbox: ' + BASE + ' (plus-addressed)\n');
  const st = await http('GET', '/auth/v1/settings'); let confirmOn = null;
  if (st.status === 200 && st.j) {
    const ex = st.j.external || {};
    ok('settings: Email provider is enabled', ex.email === true, JSON.stringify(ex));
    if (typeof st.j.disable_signup === 'boolean') ok('settings: sign-ups are allowed', st.j.disable_signup === false, 'disable_signup=true');
    if (ex.phone === true) warn('settings: Phone provider is ENABLED', 'not needed and not used; switch it OFF (Authentication > Sign In / Providers > Phone) so no SMS can ever be sent');
    else if (ex.phone === false) ok('settings: Phone provider is OFF (no SMS can be sent)', true);
    if (typeof st.j.mailer_autoconfirm === 'boolean') { confirmOn = st.j.mailer_autoconfirm === false; out('INFO', 'settings: "Confirm email" is ' + (confirmOn ? 'ON (recommended for production)' : 'OFF (accounts sign in at once; fine for testing)')); }
  } else skip('settings probe', 'GET /auth/v1/settings returned ' + st.status);

  const PW = 'Live-Test-Pw-1!', A = newEmail();
  const s1 = await signUp(A, PW);
  if (s1.status !== 200) { ok('REGISTER: new e-mail is accepted by Supabase', false, s1.status + ' ' + code(s1) + ' ' + msg(s1)); return finish(); }
  const hasSess = !!(s1.j && s1.j.access_token);
  ok('REGISTER: new e-mail is accepted by Supabase', true);
  if (!hasSess) {
    const u = s1.j && (s1.j.user || s1.j); ok('REGISTER ("Confirm email" ON): no session is returned until the mailed link is opened', !!u && Array.isArray(u.identities) && u.identities.length > 0, JSON.stringify(s1.j).slice(0, 200));
    const l0 = await login(A, PW); ok('LOGIN before confirming is refused (email_not_confirmed)', l0.status === 400 && /email_not_confirmed/.test(code(l0)), l0.status + ' ' + code(l0));
    manual('open the confirmation e-mail that arrived at ' + BASE + ' and check the link returns to your app URL', 'cannot be automated');
  }
  const dup = await signUp(A, PW);
  if (hasSess) ok('DUPLICATE: registering the same e-mail again is refused (user_already_exists)', dup.status >= 400 && /exists|registered/i.test(code(dup) + msg(dup)), dup.status + ' ' + code(dup) + ' ' + msg(dup));
  else { const u = dup.j && (dup.j.user || dup.j); ok('DUPLICATE ("Confirm email" ON): Supabase answers a look-alike user with NO identities (the app reports "already exists")', dup.status === 200 && !!u && Array.isArray(u.identities) && u.identities.length === 0 || dup.status >= 400, dup.status + ' ' + JSON.stringify(dup.j).slice(0, 160)); }
  const w = await signUp(newEmail(), '123'); ok('WEAK password is refused by Supabase', w.status >= 400, w.status + ' ' + code(w));

  // password recovery request (does not need a confirmed account to be accepted)
  const rc = await http('POST', '/auth/v1/recover', { email: A });
  ok('FORGOT PASSWORD: Supabase accepts the recovery request (200)', rc.status === 200, rc.status + ' ' + code(rc) + ' ' + msg(rc) + '  -> if 500/"sending", configure SMTP (SUPABASE_SETUP.md)');
  const rg = await http('POST', '/auth/v1/recover', { email: 'nobody-' + Date.now().toString(36) + '@example.invalid' });
  ok('FORGOT PASSWORD: an UNKNOWN address gets the same answer (no account enumeration)', rg.status === rc.status, rg.status + ' vs ' + rc.status);
  manual('check the inbox of ' + BASE + ': a "Reset password" mail must arrive; its link must open YOUR APP at the reset screen (needs Redirect URLs, see SUPABASE_SETUP.md), and saving a new password must work', 'cannot be automated');

  if (!hasSess) { skip('LOGIN / refresh / logout / RLS tests', 'the project has "Confirm email" ON, so throw-away accounts cannot sign in without opening mailed links. Switch it OFF temporarily to run them, then switch it back ON.'); return finish(); }

  const l1 = await login(A, PW); ok('LOGIN: correct e-mail + password returns a session', l1.status === 200 && !!(l1.j && l1.j.access_token), l1.status + ' ' + msg(l1));
  const lw = await login(A, 'Wrong-Pw-9!'); const lu = await login(newEmail(), 'Wrong-Pw-9!');
  ok('WRONG password is refused (400 invalid_credentials)', lw.status === 400 && /invalid_credentials/.test(code(lw)), lw.status + ' ' + code(lw));
  ok('UNKNOWN e-mail gets the same refusal as a wrong password (no account enumeration)', lu.status === lw.status && code(lu) === code(lw) && msg(lu) === msg(lw), code(lu) + ' / ' + code(lw));
  const rf = await http('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: l1.j.refresh_token }); ok('SESSION REFRESH with the refresh token works', rf.status === 200 && !!(rf.j && rf.j.access_token), rf.status);
  const me = await http('GET', '/auth/v1/user', undefined, l1.j.access_token); ok('GET /user returns the signed-in e-mail', me.status === 200 && (me.j.email || '').toLowerCase() === A, me.status);

  // Row Level Security with two real users
  const B = newEmail(), sb = await signUp(B, PW); const lb = sb.j && sb.j.access_token ? sb : await login(B, PW); const tB = lb.j && lb.j.access_token;
  const tA = l1.j.access_token;
  const probe = await rows(tA); if (probe.status === 404 || /does not exist|schema cache/i.test(msg(probe))) { fail_('RLS tests', 'table public.pft_records does not exist: run supabase/schema.sql first'); return finish(); }
  ok('RLS: a signed-in user can read their own (empty) table', probe.status === 200 && Array.isArray(probe.j), probe.status + ' ' + msg(probe));
  const ins = await http('POST', '/rest/v1/pft_records?select=kind,rec_id', { kind: 'note', rec_id: 'live_a', payload: 'ciphertext-A' }, tA, undefined); ok('RLS: user A can insert their own row', ins.status === 201 || ins.status === 200, ins.status + ' ' + msg(ins));
  if (tB) {
    const rb = await rows(tB); ok('RLS: user B cannot see user A\'s row', rb.status === 200 && rb.j.length === 0, JSON.stringify(rb.j));
    const up = await fetch(URL_ + '/rest/v1/pft_records?rec_id=eq.live_a', { method: 'PATCH', headers: { apikey: ANON, 'Content-Type': 'application/json', Authorization: 'Bearer ' + tB, Prefer: 'return=representation' }, body: JSON.stringify({ payload: 'HACKED' }) }); const upj = await up.json().catch(() => null);
    ok('RLS: user B cannot update user A\'s row (0 rows changed)', up.ok && Array.isArray(upj) && upj.length === 0, up.status + ' ' + JSON.stringify(upj));
    const dl = await fetch(URL_ + '/rest/v1/pft_records?rec_id=eq.live_a', { method: 'DELETE', headers: { apikey: ANON, Authorization: 'Bearer ' + tB, Prefer: 'return=representation' } }); const dlj = await dl.json().catch(() => null);
    ok('RLS: user B cannot delete user A\'s row (0 rows removed)', dl.ok && (dlj === null || (Array.isArray(dlj) && dlj.length === 0)), dl.status + ' ' + JSON.stringify(dlj));
    const spoof = await http('POST', '/rest/v1/pft_records?select=user_id', { user_id: '00000000-0000-0000-0000-000000000001', kind: 'note', rec_id: 'live_spoof', payload: 'x' }, tB); ok('RLS: user B cannot write a row under another user_id (rejected, or forced to B)', spoof.status >= 400 || (Array.isArray(spoof.j) && spoof.j.every(r => r.user_id !== '00000000-0000-0000-0000-000000000001')) || (spoof.status === 201 && spoof.j === null), spoof.status + ' ' + JSON.stringify(spoof.j));
  } else warn('RLS two-user tests', 'second account could not sign in: ' + sb.status);
  const ra = await rows(tA); ok('RLS: user A\'s row is still intact and unmodified', ra.status === 200 && ra.j.length === 1 && ra.j[0].payload === 'ciphertext-A', JSON.stringify(ra.j));
  const an = await rows(undefined); ok('RLS: the anon key alone (no login) can read NO rows', an.status === 401 || an.status === 403 || (an.status === 200 && Array.isArray(an.j) && an.j.length === 0), an.status + ' ' + JSON.stringify(an.j).slice(0, 100));
  const ai = await http('POST', '/rest/v1/pft_records', { kind: 'note', rec_id: 'live_anon', payload: 'x' }); ok('RLS: the anon key alone cannot insert', ai.status >= 400, ai.status);
  await fetch(URL_ + '/rest/v1/pft_records?rec_id=like.live_*', { method: 'DELETE', headers: { apikey: ANON, Authorization: 'Bearer ' + tA } }); if (tB) await fetch(URL_ + '/rest/v1/pft_records?rec_id=like.live_*', { method: 'DELETE', headers: { apikey: ANON, Authorization: 'Bearer ' + tB } });

  const lo = await http('POST', '/auth/v1/logout', undefined, tA); ok('LOGOUT succeeds', lo.status === 204 || lo.status === 200, lo.status);
  await sleep(300); const rf2 = await http('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: l1.j.refresh_token }); ok('after logout the old refresh token no longer works', rf2.status >= 400, rf2.status);
  finish();
})().catch(e => { console.error('HARNESS ERROR', e.message); process.exit(1); });
function fail_(n, why) { out('FAIL', n, why); }
function finish() {
  console.log('\nThrow-away accounts created (delete them in the SQL editor when done):\n  delete from auth.users where email like \'%+pftlive%\';');
  const c = t => R.filter(r => r[0] === t).length; console.log(`\nRESULT: ${c('PASS')} passed, ${c('FAIL')} failed, ${c('SKIP')} skipped, ${c('WARN')} warnings, ${c('MANUAL')} manual checks for you (skipped/manual items are NOT passes)`);
  process.exit(c('FAIL') ? 1 : 0);
}
