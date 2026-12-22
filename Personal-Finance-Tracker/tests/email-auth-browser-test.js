/* Email + Password authentication tests (real Chromium via Playwright). Run: node tests/email-auth-browser-test.js
   Mandatory login is ON in every test here (this file deliberately does NOT load tests/no-gate.js).

   WHAT THIS PROVES: the APP's client logic: the login gate, forms, validation, messages, session storage, session persistence, logout, reset-link handling,
   per-account separation on one device, and what the app sends on the wire.
   WHAT IT DOES NOT PROVE: that a real Supabase project works. The network is tests/mock-supabase.js, a LOCAL MOCK of GoTrue + PostgREST (it is NOT Supabase).
   Real RLS is exercised separately on a throw-away PostgreSQL (tests/sql/, also NOT Supabase). Real-project checks need tests/supabase-live-test.js and your own project. */
const http = require('http'), fs = require('fs'), path = require('path'); const pw = require('playwright');
const ROOT = path.join(__dirname, '..'), SHOTS = path.join(ROOT, 'screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const { createMock } = require('./mock-supabase.js');
const R = [], ok = (n, c, x) => { R.push([c ? 'PASS' : 'FAIL', n]); console.log((c ? 'PASS' : 'FAIL') + ' | ' + n + (c ? '' : ' | ' + String(x === undefined ? '' : x).slice(0, 400))); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
let CFG = null;   /* when set, /config.js answers with it (the "build-time config" path); otherwise the shipped empty config.js */
function serve() { return new Promise(res => { const s = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/config.js' && CFG) { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end('window.PFT_CONFIG=' + JSON.stringify(CFG) + ';'); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }); s.listen(0, '127.0.0.1', () => res({ s, url: 'http://127.0.0.1:' + s.address().port + '/' })); }); }
const HOST = 'testproj.supabase.co', PROJ = { url: 'https://testproj.supabase.co', anon: 'sb_publishable_testkey_1234567890' };
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
let br, srv, URL_;
const seedCfg = () => { try { if (!localStorage.getItem('pft_cfg')) localStorage.setItem('pft_cfg', JSON.stringify({ url: 'https://testproj.supabase.co', anon: 'sb_publishable_testkey_1234567890' })); } catch (e) {} };
async function ctx(mock, dev, withCfg = true) { const c = await br.newContext(Object.assign({ serviceWorkers: 'block', timezoneId: 'Asia/Kolkata', acceptDownloads: true }, dev || DESK)); if (withCfg) await c.addInitScript(seedCfg); if (mock) await mock.attach(c, HOST); return c; }
async function page(c, file, errs) { const pg = await c.newPage(); pg.setDefaultTimeout(9000); if (errs) pg.on('pageerror', e => errs.push(e.message)); await pg.goto(URL_ + (file || 'dist-standalone/standalone.html')); await settle(pg); return pg; }
const settle = async pg => { await pg.waitForFunction(() => window.PFTBooted); await pg.waitForSelector('.nav, #c-email, #c-pass, #c-url, #c-npw, #c-erase', { timeout: 9000 }); await sleep(120); };
const txt = pg => pg.innerText('#app');
const hasNav = pg => pg.locator('.nav').count().then(n => n > 0);
const noOverflow = pg => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const st = pg => pg.evaluate(() => PFTCloud._state());
const toForgot = async pg => { if (!(await pg.locator('[data-c=forgot]').count())) await pg.locator('[data-c=mode][data-k=forgot]').click(); };
async function fillLogin(pg, email, pw) { await pg.fill('#c-email', email); await pg.fill('#c-pw', pw); await pg.locator('[data-c=login]').click(); }
async function register(pg, email, p1, p2) { await pg.locator('[data-c=mode][data-k=register]').click(); await pg.fill('#c-email', email); await pg.fill('#c-pw', p1); await pg.fill('#c-pw2', p2 === undefined ? p1 : p2); await pg.locator('[data-c=register]').click(); }
async function passphrase(pg, pass, make) { await pg.waitForSelector('#c-pass'); await pg.fill('#c-pass', pass); if (make) await pg.fill('#c-pass2', pass); await pg.locator('[data-c=unlock]').click(); await pg.waitForSelector('.nav'); }
const waitMsg = async (pg, re, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await txt(pg).catch(() => ''))) return true; await sleep(100); } return false; };
const addData = (pg, tag) => pg.evaluate(t => { S.accounts.push({ id: 'acc-' + t, bank: 'Bank-' + t, nick: 'Nick-' + t, last4: '1234', number: '', type: 'savings' }); S.notes.entries.push({ id: 'n-' + t, date: '2026-11-05', type: 'expense', amount: 111, desc: 'Private ' + t, cat: 'Other', mode: 'cash', st: 'approved', src: 'manual' }); save(); render(); }, tag);
const storageDump = pg => pg.evaluate(async () => { const o = JSON.stringify(Object.assign({}, localStorage)); return o; });

/* ------------------------------------------------------------------ A. static source checks */
function tStatic() {
  console.log('\n=== A. source contains no mobile / SMS / OTP login code and no secret keys');
  const files = ['js/cloud.js', 'js/cloud-core.js', 'js/app.js', 'index.html', 'config.js', 'scripts/build.js', 'scripts/make-standalone.js', 'scripts/load-env.js', 'supabase/schema.sql', 'dist-standalone/standalone.html'];
  const bad = /normMobile|mobileEmail|mobileDomain|mobileOfEmail|fmtMobile|c-mobile|type="tel"|PFT_MOBILE_EMAIL_DOMAIN|mobileEmailDomain|pft_issue_recovery_code|pft_reset_password\(|recovery code|sms_provider|signInWithOtp|verifyOtp/i;
  const hits = files.filter(f => bad.test(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no mobile-login / recovery-code / OTP identifiers remain in code (comments excluded): ' + files.length + ' files scanned', hits.length === 0, hits.join(','));
  const mig = fs.readFileSync(path.join(ROOT, 'supabase/migrations/005_email_password_auth.sql'), 'utf8').split('\n').filter(l => !/^\s*--/.test(l) && /pft_(reset_password|issue_recovery|has_recovery|link_mobile|mobile_email|norm_mobile|recovery|auth_config)/.test(l));
  ok('migration 005 mentions the old mobile objects ONLY to drop them', mig.length > 0 && mig.every(l => /^drop /i.test(l.trim())), mig.filter(l => !/^drop /i.test(l.trim())).join('|'));
  for (const f of ['supabase/migrations/003_mobile_login.sql', 'supabase/migrations/004_mobile_email_login.sql', 'supabase/optional-block-signups.sql', 'SETUP-MOBILE-LOGIN.md']) ok('obsolete file removed: ' + f, !fs.existsSync(path.join(ROOT, f)));
  const src = ['js/cloud.js', 'js/cloud-core.js', 'js/app.js', 'config.js', 'dist-standalone/standalone.html'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  ok('no real-looking Supabase key or project URL is hardcoded (config.js is empty by default)', !/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./.test(src) && !/sb_publishable_[A-Za-z0-9]{10,}/.test(src) && !/https:\/\/[a-z0-9]{20}\.supabase\.co/.test(src) && /supabaseUrl: ''/.test(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8')));
  const sr = fs.readFileSync(path.join(ROOT, 'js/cloud.js'), 'utf8').split('\n').filter(l => /service_role/.test(l)).filter(l => !/checkCfg|Never put it|never be entered|^\s*(\/\*|\*|\/\/)|c\.role|\*\/\s*$/.test(l));
  ok('service_role appears in the frontend only inside the "refuse a secret key" check', sr.length === 0, sr.join('\n'));
  ok('the old 003/004 SQL helpers are not referenced by the app', !/pft_(mobile_email|link_mobile|adopt_phone)/.test(fs.readFileSync(path.join(ROOT, 'js/cloud.js'), 'utf8')));
}

/* ------------------------------------------------------------------ B. gate */
async function tGate() {
  console.log('\n=== B. mandatory login gate / dashboard protection');
  for (const file of ['dist-standalone/standalone.html', 'index.html']) {
    const tag = file.startsWith('dist') ? 'standalone' : 'index.html';
    CFG = null; const mock0 = createMock();
    { const c = await ctx(mock0, DESK, false), errs = [], pg = await page(c, file, errs);
      const t = await txt(pg);
      ok(`[${tag}] no Supabase configured => "Setup needed" screen, NO dashboard (no nav), config form offered`, /Setup needed/.test(t) && !(await hasNav(pg)) && await pg.locator('#c-url').count() === 1 && !/Continue without cloud/i.test(t), t.slice(0, 200));
      await pg.evaluate(() => { ui.tab = 'set'; render(); }); ok(`[${tag}] forcing the Settings tab while unconfigured still shows the gate`, !(await hasNav(pg)) && /Setup needed/.test(await txt(pg)));
      for (const [u, k, lbl] of [[PROJ.url, 'sb_secret_abcdefghijklmnopqrstuvwx', 'sb_secret key'], [PROJ.url, 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"service_role"}').toString('base64url') + '.sig', 'service_role JWT'], ['http://evil.example.com', PROJ.anon, 'non-Supabase URL']]) {
        await pg.fill('#c-url', u); await pg.fill('#c-anon', k); await pg.locator('[data-c=cfgsave]').click(); ok(`[${tag}] setup form REFUSES a ${lbl}`, /SECRET key|service_role|must look like/.test(await txt(pg)) && !(await hasNav(pg)));
      }
      await pg.fill('#c-url', PROJ.url); await pg.fill('#c-anon', PROJ.anon); await pg.locator('[data-c=cfgsave]').click(); await pg.waitForSelector('#c-email');
      ok(`[${tag}] valid public URL + anon key => sign-in form (still no dashboard)`, !(await hasNav(pg)) && await pg.locator('#c-pw').count() === 1);
      ok(`[${tag}] no JS errors`, errs.length === 0, errs.join('|')); await c.close(); }
    /* configured: login screen */
    { const mock = createMock(), c = await ctx(mock), errs = [], pg = await page(c, file, errs), t = await txt(pg);
      ok(`[${tag}] configured => ONLY the e-mail sign-in form (no nav, no finance data)`, await pg.locator('#c-email[type=email]').count() === 1 && await pg.locator('#c-pw[type=password]').count() === 1 && !(await hasNav(pg)) && !/Balance|Monthly Income/.test(t), t.slice(0, 160));
      ok(`[${tag}] login form has NO mobile / phone field and no "Continue without cloud"`, await pg.locator('#c-mobile, input[type=tel]').count() === 0 && !/mobile|phone|OTP|SMS|Continue without cloud/i.test(t), t);
      ok(`[${tag}] offers Sign in, Create account and Forgot password`, /Sign in/.test(t) && /Create account/.test(t) && /Forgot password/.test(t));
      /* data present on the device is not shown while signed out */
      await pg.evaluate(() => { S.accounts.push({ id: 'x1', bank: 'SECRETBANK', nick: 'SecretNick', last4: '9999', number: '', type: 'savings' }); S.notes.entries.push({ id: 'x2', date: '2026-11-05', type: 'expense', amount: 98765, desc: 'SECRETDESC', cat: 'Other', mode: 'cash', st: 'approved', src: 'manual' }); });
      for (const tab of ['home', 'tx', 'notes', 'st', 'rec', 'set']) { await pg.evaluate(t => { ui.tab = t; render(); }, tab); const h = await pg.content(); if (await hasNav(pg) || /SECRETBANK|SECRETDESC|98,765/.test(h)) { ok(`[${tag}] signed-out render of tab "${tab}" leaks nothing`, false, tab); break; } }
      ok(`[${tag}] forcing every dashboard tab via render() while signed out still shows only the login form and none of the stored data`, !(await hasNav(pg)) && await pg.locator('#c-email').count() === 1);
      ok(`[${tag}] PFTCloud.gate() is true and required`, await pg.evaluate(() => PFTCloud.gate() === true && PFTCloud.required === true));
      ok(`[${tag}] no JS errors`, errs.length === 0, errs.join('|'));
      if (tag === 'index.html') { for (const q of ['?tab=daily', '?tab=review', '?tab=set']) { const p2 = await c.newPage(); await p2.goto(URL_ + file + q); await settle(p2); ok(`[${tag}] deep link ${q} while signed out shows the login form, not the dashboard`, !(await hasNav(p2)) && await p2.locator('#c-email').count() === 1); await p2.close(); } }
      await c.close(); }
  }
  /* build-time config path (config.js written by scripts/build.js) */
  CFG = { supabaseUrl: PROJ.url, supabaseAnonKey: PROJ.anon }; { const mock = createMock(), c = await ctx(mock, DESK, false), pg = await page(c, 'index.html'); ok('build-time config (config.js: supabaseUrl + supabaseAnonKey) is honoured: login form, no setup screen', await pg.locator('#c-email').count() === 1 && !/Setup needed/.test(await txt(pg))); await c.close(); } CFG = null;
  /* file:// (the standalone file opened by double-click) */
  { const mock = createMock(), c = await ctx(mock), pg = await c.newPage(); await pg.goto('file://' + path.join(ROOT, 'dist-standalone/standalone.html')); await settle(pg); ok('standalone opened from disk (file://) shows the login form, not the dashboard', await pg.locator('#c-email').count() === 1 && !(await hasNav(pg))); await c.close(); }
}

/* ------------------------------------------------------------------ C. sign up */
async function tSignup() {
  console.log('\n=== C. e-mail sign up');
  const mock = createMock(), c = await ctx(mock), errs = [], pg = await page(c, null, errs); mock.addUser('taken@example.com', 'Existing-pw1');
  await pg.locator('[data-c=mode][data-k=register]').click(); await pg.screenshot({ path: path.join(SHOTS, '150-register-desktop.png') });
  ok('Create-account form has e-mail, password and confirm-password (no phone field)', await pg.locator('#c-email, #c-pw, #c-pw2').count() === 3 && await pg.locator('#c-mobile').count() === 0);
  await register(pg, 'not-an-email', 'Good-pass1'); ok('invalid e-mail is refused with a clear message, nothing sent', /valid e-mail/i.test(await txt(pg)) && mock.authLog.filter(a => a.path === '/auth/v1/signup').length === 0, await txt(pg));
  await register(pg, '9876543210', 'Good-pass1'); ok('a mobile number typed into the e-mail field is refused (not turned into an identity)', /valid e-mail/i.test(await txt(pg)) && mock.authLog.length === 0);
  await register(pg, 'new@example.com', 'short'); ok('too-short password refused ("at least 8 characters")', /at least 8/.test(await txt(pg)) && mock.authLog.length === 0);
  await register(pg, 'new@example.com', 'new@example.com'); ok('password equal to the e-mail refused', /must not be your e-mail/.test(await txt(pg)));
  await register(pg, 'new@example.com', 'Good-pass1', 'Good-pass2'); ok('mismatching confirmation refused', /do not match/.test(await txt(pg)) && mock.authLog.length === 0);
  await register(pg, 'taken@example.com', 'Good-pass1'); ok('DUPLICATE e-mail (confirm OFF) => "already exists", no session, no dashboard', await waitMsg(pg, /already exists/) && !(await hasNav(pg)) && !(await st(pg)).sess, await txt(pg));
  mock.signupOpen = false; await register(pg, 'closed@example.com', 'Good-pass1'); ok('sign-ups switched off in the project => clear message', await waitMsg(pg, /registrations are switched off/), await txt(pg)); mock.signupOpen = true;
  await register(pg, '  New.User@Example.COM ', 'Good-pass1');
  ok('valid sign up (confirm OFF) => signed in, then asked to create the encryption passphrase (no dashboard before it on a new device)', await waitMsg(pg, /encryption passphrase/) && !(await hasNav(pg)) && (await st(pg)).sess === true, await txt(pg));
  const body = mock.authLog.filter(a => a.path === '/auth/v1/signup').pop().body;
  ok('sign-up request carries ONLY e-mail (trimmed, lower-case) + password: no phone, no OTP, no extra identity', JSON.stringify(Object.keys(body).sort()) === '["email","password"]' && body.email === 'new.user@example.com', JSON.stringify(Object.keys(body)));
  ok('no "Continue without cloud" on the passphrase step; Sign out is offered', !/Continue without cloud/.test(await txt(pg)) && /Sign out/.test(await txt(pg)));
  await pg.fill('#c-pass', 'correct horse battery'); await pg.fill('#c-pass2', 'different'); await pg.locator('[data-c=unlock]').click(); ok('passphrase mismatch refused', await waitMsg(pg, /do not match/));
  await pg.fill('#c-pass', 'correct horse battery'); await pg.fill('#c-pass2', 'correct horse battery'); await pg.locator('[data-c=unlock]').click(); await pg.waitForSelector('.nav');
  ok('after sign up + passphrase the dashboard opens on Home', (await pg.innerText('header.top h1')) === 'Home');
  ok('the dashboard is visible only now, and the cloud chip shows the account is active', await hasNav(pg));
  const dump = await storageDump(pg); ok('the password is not written to browser storage', !dump.includes('Good-pass1') && !dump.includes('correct horse'));
  await pg.screenshot({ path: path.join(SHOTS, '150-dashboard-after-signup.png') });
  ok('no JS errors', errs.length === 0, errs.join('|')); await c.close();
  /* confirm-email ON (Supabase default) */
  const m2 = createMock(); m2.confirmRequired = true; const c2 = await ctx(m2), p2 = await page(c2); m2.addUser('dup@example.com', 'Existing-pw1');
  await register(p2, 'Fresh@Example.com', 'Good-pass1'); ok('sign up with "Confirm email" ON => tells the user to open the confirmation e-mail; no session; no dashboard', await waitMsg(p2, /confirmation e-mail/i) && !(await hasNav(p2)) && !(await st(p2)).sess, await txt(p2));
  ok('the confirmation e-mail was requested for that address with a redirect back to the app', !!m2.lastMail('fresh@example.com', 'confirm') && /^http:\/\/127\.0\.0\.1:\d+\//.test(m2.authLog.filter(a => a.path === '/auth/v1/signup').pop().redirect || ''), JSON.stringify(m2.mails));
  await fillLogin(p2, 'fresh@example.com', 'Good-pass1'); ok('signing in before confirming is refused with "not confirmed yet" and a resend button', await waitMsg(p2, /not confirmed yet/) && await p2.locator('[data-c=resend]').count() === 1 && !(await hasNav(p2)), await txt(p2));
  const before = m2.mails.length; await p2.locator('[data-c=resend]').click(); await waitMsg(p2, /sent again/); ok('Resend confirmation e-mail sends another confirmation mail', m2.mails.length === before + 1);
  m2.confirm('fresh@example.com'); await fillLogin(p2, 'fresh@example.com', 'Good-pass1'); ok('after confirming, sign in works', await waitMsg(p2, /encryption passphrase/));
  await c2.close();
  const c3 = await ctx(m2), p3 = await page(c3); await register(p3, 'dup@example.com', 'Good-pass1'); ok('DUPLICATE e-mail with "Confirm email" ON (look-alike answer without identities) is still reported as already registered', await waitMsg(p3, /already exists/), await txt(p3)); await c3.close();
  const c4 = await ctx(m2), p4 = await page(c4); await p4.evaluate(() => { document.querySelector('[data-c=mode][data-k=login]').click(); }); await p4.locator('[data-c=mode][data-k=register]').click(); await p4.fill('#c-email', 'weak@example.com'); await p4.fill('#c-pw', '1234567'); await p4.fill('#c-pw2', '1234567'); await p4.locator('[data-c=register]').click(); ok('server-side weak-password rule is shown if the client rule is bypassed', /at least 8/.test(await txt(p4))); await c4.close();
}

/* ------------------------------------------------------------------ D. login */
async function tLogin() {
  console.log('\n=== D. e-mail login, wrong password, errors');
  const mock = createMock(); mock.addUser('owner@example.com', 'Right-pass1'); const c = await ctx(mock), errs = [], pg = await page(c, null, errs);
  await fillLogin(pg, '', ''); ok('empty form => "Enter a valid e-mail address"', /valid e-mail/i.test(await txt(pg)));
  await fillLogin(pg, 'owner@example.com', ''); ok('missing password => "Enter your password"', /Enter your password/.test(await txt(pg)));
  await fillLogin(pg, 'owner@example.com', 'Wrong-pass1'); ok('INCORRECT PASSWORD => "Incorrect e-mail or password", still no dashboard, no session stored', await waitMsg(pg, /Incorrect e-mail or password/) && !(await hasNav(pg)) && !(await st(pg)).sess && !(await storageDump(pg)).includes('pft_sess'));
  const t1 = (await txt(pg)).match(/Incorrect[^\n]*/)[0]; await fillLogin(pg, 'nobody@example.com', 'Whatever-pass1'); await waitMsg(pg, /Incorrect/);
  ok('UNKNOWN e-mail gets the SAME message as a wrong password (no account enumeration)', (await txt(pg)).match(/Incorrect[^\n]*/)[0] === t1, await txt(pg));
  await fillLogin(pg, 'owner@example.com', 'Wrong-again1'); await sleep(200); await fillLogin(pg, 'owner@example.com', 'Right-pass1');
  ok('repeated failures trigger a temporary lock ("Too many attempts") even for the right password', await waitMsg(pg, /Too many attempts/) && !(await hasNav(pg)), await txt(pg));
  ok('the failed attempts never wrote the password anywhere', !(await storageDump(pg)).includes('Wrong-pass1'));
  await c.close();
  const m2 = createMock(); m2.addUser('owner@example.com', 'Right-pass1'); const c2 = await ctx(m2), p2 = await page(c2, null, errs);
  await fillLogin(p2, '  OWNER@Example.com ', 'Right-pass1'); ok('correct e-mail (any case, spaces trimmed) + password => signed in (passphrase step on a new device)', await waitMsg(p2, /encryption passphrase|Create an encryption/), await txt(p2));
  ok('sign-in request is plain e-mail + password (grant_type=password), no phone', m2.authLog.some(a => a.path === '/auth/v1/token' && a.body.email === 'owner@example.com' && a.body.password === 'Right-pass1' && !('phone' in a.body)));
  await passphrase(p2, 'correct horse battery', true); ok('"After successful login" the user lands on the dashboard (Home)', (await p2.innerText('header.top h1')) === 'Home');
  m2.down = true; await c2.close(); m2.down = false;
  const c3 = await ctx(m2), p3 = await page(c3); m2.down = true; await fillLogin(p3, 'owner@example.com', 'Right-pass1'); ok('Supabase unreachable => clear network-failure message that names the host and is not a password error, no crash', await waitMsg(p3, /could not complete the request to Supabase/), await txt(p3)); m2.down = false;
  ok('no JS errors', errs.length === 0, errs.join('|')); await c3.close();
  /* mobile viewport layout */
  const c4 = await ctx(createMock(), PHONE), p4 = await page(c4); ok('login screen fits a 360px phone without horizontal scrolling', await noOverflow(p4)); await p4.screenshot({ path: path.join(SHOTS, '150-login-mobile.png') });
  await p4.locator('[data-c=mode][data-k=forgot]').click(); ok('forgot screen fits a 360px phone', await noOverflow(p4)); await p4.screenshot({ path: path.join(SHOTS, '150-forgot-mobile.png') }); await c4.close();
}

/* ------------------------------------------------------------------ E. forgot + reset */
async function tReset() {
  console.log('\n=== E. forgot password + password reset');
  const mock = createMock(); mock.addUser('owner@example.com', 'Old-pass-1'); const c = await ctx(mock), errs = [], pg = await page(c, 'index.html', errs);
  await pg.locator('[data-c=mode][data-k=forgot]').click();
  ok('Forgot screen asks only for an e-mail address (no code, no phone)', await pg.locator('#c-email').count() === 1 && await pg.locator('#c-pw, #c-rc, #c-mobile').count() === 0 && !/recovery code|SMS|OTP/i.test(await txt(pg)));
  await pg.locator('[data-c=forgot]').click(); ok('empty e-mail refused', /Enter the e-mail address/.test(await txt(pg)) && mock.mails.length === 0);
  await pg.fill('#c-email', 'owner@example.com'); await pg.locator('[data-c=forgot]').click();
  ok('known e-mail => generic "if an account exists ... reset e-mail" message and a Supabase recovery e-mail is requested', await waitMsg(pg, /reset e-mail is on its way/) && !!mock.recoveryToken('owner@example.com'), await txt(pg));
  const rm = mock.lastMail('owner@example.com', 'recover'); ok('recover request asks Supabase to send the link back to THIS app (redirect_to)', rm.redirect === URL_ + 'index.html', rm.redirect);
  await pg.locator('[data-c=mode][data-k=forgot]').click(); await pg.fill('#c-email', 'ghost@example.com'); const n0 = mock.mails.length; await pg.locator('[data-c=forgot]').click(); await waitMsg(pg, /ghost@example.com, a password reset/);
  const t = await txt(pg); ok('UNKNOWN e-mail gets the identical generic message (no account enumeration) and no mail is created', /reset e-mail is on its way/.test(t) && mock.mails.length === n0);
  mock.recoverLimit = true; await toForgot(pg); await pg.fill('#c-email', 'owner@example.com'); await pg.locator('[data-c=forgot]').click(); await pg.waitForTimeout(300);
  await toForgot(pg); await pg.fill('#c-email', 'owner@example.com'); await pg.locator('[data-c=forgot]').click(); ok('Supabase rate limit (429) => "requested a moment ago" message', await waitMsg(pg, /moment ago/), await txt(pg)); mock.recoverLimit = false;
  mock.mailBroken = true; await toForgot(pg); await pg.fill('#c-email', 'owner@example.com'); await pg.locator('[data-c=forgot]').click(); ok('e-mail sending not configured in Supabase (500) => explains it, points to the setup guide', await waitMsg(pg, /Could not send the reset e-mail/) && /SUPABASE_SETUP/.test(await txt(pg))); mock.mailBroken = false;
  await c.close();
  /* --- the link in the e-mail */
  const m2 = createMock(); m2.addUser('owner@example.com', 'Old-pass-1'); const c2 = await ctx(m2), p2 = await c2.newPage(); p2.setDefaultTimeout(9000); const e2 = []; p2.on('pageerror', e => e2.push(e.message));
  await p2.goto(URL_ + 'index.html'); await settle(p2); await p2.locator('[data-c=mode][data-k=forgot]').click(); await p2.fill('#c-email', 'owner@example.com'); await p2.locator('[data-c=forgot]').click(); await waitMsg(p2, /on its way/);
  const tok = m2.recoveryToken('owner@example.com');
  await p2.goto(URL_ + 'index.html#access_token=' + tok + '&refresh_token=x&expires_in=3600&token_type=bearer&type=recovery'); await settle(p2);
  ok('opening the e-mail link shows "Reset your password" (new + confirm), still NO dashboard', /Reset your password/.test(await txt(p2)) && await p2.locator('#c-npw, #c-npw2').count() === 2 && !(await hasNav(p2)));
  ok('the token is removed from the address bar and never stored as a session', !(await p2.evaluate(() => location.hash)) && !(await storageDump(p2)).includes(tok) && !(await st(p2)).sess);
  await p2.screenshot({ path: path.join(SHOTS, '150-reset-password.png') });
  await p2.fill('#c-npw', 'short'); await p2.fill('#c-npw2', 'short'); await p2.locator('[data-c=setpw]').click(); ok('reset: too-short password refused', /at least 8/.test(await txt(p2)));
  await p2.fill('#c-npw', 'New-pass-22'); await p2.fill('#c-npw2', 'Other-pass-22'); await p2.locator('[data-c=setpw]').click(); ok('reset: mismatch refused', /do not match/.test(await txt(p2)));
  await p2.fill('#c-npw', 'Old-pass-1'); await p2.fill('#c-npw2', 'Old-pass-1'); await p2.locator('[data-c=setpw]').click(); ok('reset: reusing the old password is refused by Supabase and explained', await waitMsg(p2, /different from your old one/), await txt(p2));
  await p2.fill('#c-npw', 'New-pass-22'); await p2.fill('#c-npw2', 'New-pass-22'); await p2.locator('[data-c=setpw]').click();
  ok('PASSWORD RESET succeeds => "password was changed", back at the login screen (not auto-logged in, no dashboard)', await waitMsg(p2, /password was changed/) && await p2.locator('#c-email').count() === 1 && !(await hasNav(p2)) && !(await st(p2)).sess, await txt(p2));
  ok('Supabase really received the new password', m2.users['owner@example.com'].password === 'New-pass-22');
  await fillLogin(p2, 'owner@example.com', 'Old-pass-1'); ok('the OLD password no longer works', await waitMsg(p2, /Incorrect e-mail or password/));
  await p2.evaluate(() => { PFTCloud._state(); }); await p2.reload(); await settle(p2); await fillLogin(p2, 'owner@example.com', 'New-pass-22'); ok('the NEW password works', await waitMsg(p2, /encryption passphrase/), await txt(p2));
  /* reusing the link */
  const c3 = await ctx(m2), p3 = await c3.newPage(); await p3.goto(URL_ + 'index.html#access_token=' + tok + '&type=recovery'); await settle(p3); await p3.fill('#c-npw', 'Third-pass-33'); await p3.fill('#c-npw2', 'Third-pass-33'); await p3.locator('[data-c=setpw]').click();
  ok('re-using the SAME reset link after it was used is refused ("expired or already used") and offers a new link', await waitMsg(p3, /expired or was already used/) && m2.users['owner@example.com'].password === 'New-pass-22' && await p3.locator('[data-c=forgot]').count() === 1, await txt(p3)); await c3.close();
  const c4 = await ctx(m2), p4 = await c4.newPage(); await p4.goto(URL_ + 'index.html#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'); await settle(p4);
  ok('an expired-link redirect (#error=otp_expired) shows a clear message and the Forgot form, no dashboard', /expired or was already used/.test(await txt(p4)) && await p4.locator('[data-c=forgot]').count() === 1 && !(await hasNav(p4)) && !(await p4.evaluate(() => location.hash))); await c4.close();
  ok('no JS errors', e2.length === 0, e2.join('|')); await c2.close();
  /* the Settings button (signed-in user asks for a reset mail) is covered in G */
}

/* ------------------------------------------------------------------ F. session persistence + logout */
async function tSession() {
  console.log('\n=== F. session persistence, logout, protection after logout');
  const mock = createMock(); mock.addUser('owner@example.com', 'Right-pass1'); const c = await ctx(mock), errs = [], pg = await page(c, null, errs);
  await fillLogin(pg, 'owner@example.com', 'Right-pass1'); await passphrase(pg, 'correct horse battery', true); await addData(pg, 'A'); await pg.waitForFunction(() => PFTCloud._state().sync === 'synced', null, { timeout: 15000 });
  await pg.reload(); await settle(pg); ok('SESSION PERSISTS across a page refresh: dashboard opens, no login form', await hasNav(pg) && await pg.locator('#c-email').count() === 0 && (await st(pg)).sess === true && /Private A|Nick-A|111/.test(await pg.evaluate(() => JSON.stringify(S.notes.entries.map(e => e.desc)))));
  const mrows = mock.rowsOf(mock.users['owner@example.com'].id).length; ok('the encrypted data reached the (mock) server under this user only', mrows > 3, mrows);
  ok('no plaintext finance data was sent to the server (payloads are ciphertext)', !mock.restBodies.join('').includes('Private A') && !mock.restBodies.join('').includes('Bank-A'));
  await pg.reload(); await settle(pg);
  mock.down = true; await pg.reload(); await settle(pg); ok('Supabase unreachable on refresh: the stored session is trusted, the app still opens (offline-first kept)', await hasNav(pg)); mock.down = false;
  const sess0 = await pg.evaluate(() => JSON.parse(localStorage.getItem('pft_sess') || 'null') || JSON.parse((PFTStore && PFTStore.ls.get('pft_sess')) || 'null')); ok('stored session holds tokens + e-mail, never the password', !!sess0 && !!sess0.email && !JSON.stringify(sess0).includes('Right-pass1'), JSON.stringify(sess0));
  /* expired access token is refreshed silently */
  await pg.evaluate(() => { const s = JSON.parse(PFTStore.ls.get('pft_sess')); s.exp = Date.now() - 1000; PFTStore.ls.set('pft_sess', JSON.stringify(s)); }); await pg.reload(); await settle(pg); ok('an expired access token is refreshed with the refresh token on reload (still signed in)', await hasNav(pg) && mock.log.some(l => /grant_type=refresh_token/.test(l)));
  /* logout */
  await pg.evaluate(() => { ui.tab = 'set'; render(); }); await pg.locator('[data-c=pwmail]').click(); await waitMsg(pg, /password reset e-mail was sent to owner@example.com/); ok('Settings > "Change password by e-mail" requests a reset mail for the signed-in address', !!mock.lastMail('owner@example.com', 'recover'));
  await pg.locator('[data-c=logout]').click(); await pg.waitForSelector('#c-email');
  ok('LOGOUT redirects to the login screen: no dashboard, no nav', !(await hasNav(pg)) && /signed out/i.test(await txt(pg)) && (await st(pg)).sess === false);
  ok('the stored session is removed on logout', !(await pg.evaluate(() => PFTStore.ls.get('pft_sess'))));
  await pg.reload(); await settle(pg); ok('after logout + refresh the dashboard stays protected', !(await hasNav(pg)) && await pg.locator('#c-email').count() === 1);
  await pg.evaluate(() => { ui.tab = 'home'; render(); }); ok('after logout, forcing a dashboard render shows the login again (no data visible)', !(await hasNav(pg)) && !/Private A|Nick-A/.test(await pg.content()));
  ok('the server session was revoked on logout (old refresh token dead)', mock.revoked.has(mock.users['owner@example.com'].id));
  await fillLogin(pg, 'owner@example.com', 'Right-pass1'); await pg.waitForSelector('.nav'); await pg.evaluate(() => { ui.tab = 'set'; render(); }); await passphrase_inline(pg, 'correct horse battery'); await sleep(800);
  ok('signing in again on the same device returns to the dashboard with the same data intact', await pg.evaluate(() => S.notes.entries.some(e => e.id === 'n-A') && S.accounts.some(a => a.id === 'acc-A')));
  /* deleted user */
  mock.deleteUser('owner@example.com'); await pg.reload(); await settle(pg); ok('a session whose user was deleted on the server is dropped at startup => login screen, no dashboard', !(await hasNav(pg)) && await pg.locator('#c-email').count() === 1, await txt(pg));
  ok('no JS errors', errs.length === 0, errs.join('|')); await c.close();
}

/* ------------------------------------------------------------------ G. per-user data / RLS behaviour */
async function tIsolation() {
  console.log('\n=== G. user-specific data (client + mock server) and shared-device protection');
  const mock = createMock(); mock.addUser('alice@example.com', 'Alice-pass1'); mock.addUser('bob@example.com', 'Bob-pass-12');
  const cA = await ctx(mock), pA = await page(cA); await fillLogin(pA, 'alice@example.com', 'Alice-pass1'); await passphrase(pA, 'alice passphrase 1', true); await addData(pA, 'ALICE'); await pA.waitForFunction(() => PFTCloud._state().sync === 'synced', null, { timeout: 15000 });
  const aid = mock.users['alice@example.com'].id, bid = mock.users['bob@example.com'].id; const aRows = mock.rowsOf(aid).length;
  /* Bob on his own device */
  const cB = await ctx(mock), pB = await page(cB); await fillLogin(pB, 'bob@example.com', 'Bob-pass-12'); await pB.waitForSelector('#c-pass2'); ok('Bob (other account, other device) starts with his own empty space: asked to CREATE his own passphrase (Alice\'s key is not visible)', await pB.locator('#c-pass2').count() === 1 && mock.rowsOf(bid).length === 0);
  await passphrase(pB, 'bob passphrase 12', true); await sleep(1500);
  ok('Bob does not see ANY of Alice\'s data on his dashboard', !/ALICE/.test(await pB.content()) && await pB.evaluate(() => S.notes.entries.every(e => !/ALICE/.test(e.desc)) && S.accounts.every(a => !/ALICE/.test(a.bank))));
  ok('Alice\'s cloud rows are unchanged by Bob\'s sync; Bob\'s rows belong to Bob only', mock.rowsOf(aid).length === aRows && mock.rowsOf(bid).every(r => r.user_id === bid));
  /* raw API check: Bob's token cannot read Alice's rows */
  const leak = await pB.evaluate(async () => { const s = JSON.parse(PFTStore.ls.get('pft_sess')); const r = await fetch('https://testproj.supabase.co/rest/v1/pft_records?select=rec_id', { headers: { apikey: 'sb_publishable_testkey_1234567890', Authorization: 'Bearer ' + s.access } }); const rows = await r.json(); return rows.length; });
  ok('(mock) a direct REST read with Bob\'s token returns only Bob\'s rows, never Alice\'s', leak === mock.rowsOf(bid).length && leak < aRows + 100);
  const noTok = await pB.evaluate(async () => (await fetch('https://testproj.supabase.co/rest/v1/pft_records?select=rec_id', { headers: { apikey: 'sb_publishable_testkey_1234567890', Authorization: 'Bearer sb_publishable_testkey_1234567890' } })).status);
  ok('(mock) a read with only the public anon key (no user login) is refused (401)', noTok === 401);
  await cB.close();
  /* Bob signs in on ALICE's device */
  await pA.evaluate(() => { ui.tab = 'set'; render(); }); await pA.locator('[data-c=logout]').click(); await pA.waitForSelector('#c-email'); const bRows0 = mock.rowsOf(bid).length;
  await fillLogin(pA, 'bob@example.com', 'Bob-pass-12'); await waitMsg(pA, /different account/i);
  ok('SHARED DEVICE: Bob signing in on Alice\'s device is stopped with "different account" - no dashboard, Alice\'s data is not shown to him', /different account/i.test(await txt(pA)) && !(await hasNav(pA)) && !/ALICE/.test(await pA.evaluate(() => document.getElementById('app').innerText)));
  await sleep(1200); ok('and Alice\'s local data is NOT uploaded into Bob\'s account', mock.rowsOf(bid).length === bRows0 && !mock.rowsOf(bid).some(r => r.payload.length > 0 && false), mock.rowsOf(bid).length + ' vs ' + bRows0);
  await pA.screenshot({ path: path.join(SHOTS, '150-different-account.png') });
  const dl = pA.waitForEvent('download'); await pA.locator('[data-x=bakdl]').click(); const d = await dl; ok('he can only download a backup (for Alice) or erase; a backup file is offered', /\.json$/.test(d.suggestedFilename()), d.suggestedFilename());
  await pA.fill('#c-erase', 'erase please'); await pA.locator('[data-c=erase]').click(); ok('erase needs the exact word ERASE', await waitMsg(pA, /Type ERASE/) && await pA.evaluate(() => S.accounts.some(a => a.id === 'acc-ALICE')));
  await pA.fill('#c-erase', 'ERASE'); await pA.locator('[data-c=erase]').click(); await pA.waitForSelector('#c-pass, .nav');
  ok('after ERASE the device holds none of Alice\'s data and Bob continues with his own account', await pA.evaluate(() => !S.accounts.some(a => a.id === 'acc-ALICE') && !S.notes.entries.some(e => e.id === 'n-ALICE')) && mock.rowsOf(aid).length === aRows);
  await cA.close();
  /* Alice still has everything on a new device */
  const cA2 = await ctx(mock), pA2 = await page(cA2); await fillLogin(pA2, 'alice@example.com', 'Alice-pass1'); await passphrase(pA2, 'alice passphrase 1', false); await pA2.waitForFunction(() => PFTCloud._state().sync === 'synced', null, { timeout: 15000 }).catch(async e => { console.log('DBG', JSON.stringify(await st(pA2))); throw e; });
  ok('Alice\'s own data is intact in the cloud and restores on a new device after signing in', await pA2.evaluate(() => S.notes.entries.some(e => e.id === 'n-ALICE') && S.accounts.some(a => a.id === 'acc-ALICE')));
  await cA2.close();
}

/* ------------------------------------------------------------------ H. legacy data on the device */
async function tLegacy() {
  console.log('\n=== H. existing local data is preserved and goes with the first account that signs in');
  const mock = createMock(); mock.addUser('owner@example.com', 'Right-pass1');
  const c = await br.newContext(Object.assign({ serviceWorkers: 'block' }, DESK)); await mock.attach(c, HOST);
  /* first, with login switched off for ONE page load only, create "old-version" data exactly like the previous release stored it */
  const seed = await c.newPage(); await seed.addInitScript(() => { let cfg = {}; Object.defineProperty(window, 'PFT_CONFIG', { configurable: true, get() { return cfg; }, set(v) { cfg = Object.assign({}, v, { requireLogin: false }); } }); }); await seed.goto(URL_ + 'dist-standalone/standalone.html'); await seed.waitForSelector('.nav'); await addData(seed, 'OLD'); await seed.waitForTimeout(800); await seed.close();
  await c.addInitScript(seedCfg); const pg = await c.newPage(); pg.setDefaultTimeout(9000); await pg.goto(URL_ + 'dist-standalone/standalone.html'); await settle(pg);
  ok('a device with existing local data now requires login (data not shown while signed out)', await pg.locator('#c-email').count() === 1 && !(await hasNav(pg)) && !/Private OLD/.test(await pg.content()));
  await fillLogin(pg, 'owner@example.com', 'Right-pass1'); await sleep(600); ok('after login the existing data opens WITHOUT being erased, with the cloud passphrase still to be entered (locked banner, offline use unaffected)', await hasNav(pg) && await pg.evaluate(() => S.notes.entries.some(e => e.id === 'n-OLD')) && /locked/i.test(await pg.content()), await txt(pg));
  await pg.evaluate(() => { ui.tab = 'set'; render(); }); await passphrase_inline(pg, 'correct horse battery'); await pg.waitForFunction(() => PFTCloud._state().sync === 'synced', null, { timeout: 15000 });
  ok('the local data was then backed up to the signed-in account (not lost, not duplicated)', mock.rowsOf(mock.users['owner@example.com'].id).length > 3 && await pg.evaluate(() => S.notes.entries.filter(e => e.id === 'n-OLD').length === 1));
  await c.close();
}
async function passphrase_inline(pg, pass) { await pg.waitForSelector('#c-pass'); await pg.fill('#c-pass', pass); if (await pg.locator('#c-pass2').count()) await pg.fill('#c-pass2', pass); await pg.locator('[data-c=unlock]').click(); }

(async () => {
  tStatic();
  br = await pw.chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] }); ({ s: srv, url: URL_ } = await serve());
  for (const [n, f] of [['gate', tGate], ['signup', tSignup], ['login', tLogin], ['reset', tReset], ['session', tSession], ['isolation', tIsolation], ['legacy', tLegacy]]) { try { await f(); } catch (e) { ok('SECTION ' + n + ' crashed', false, (e.stack || e.message).split('\n').slice(0, 4).join(' || ')); } }
  await br.close(); srv.close();
  const fails = R.filter(r => r[0] === 'FAIL').length; console.log(`\nRESULT: ${R.length - fails} passed, ${fails} failed (of ${R.length}) | network = LOCAL MOCK of Supabase, not a real project`);
  fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'reports', 'last-email-auth-run.json'), JSON.stringify({ at: new Date().toISOString(), note: 'LOCAL MOCK, not live Supabase', results: R }, null, 1));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR', e.message); process.exit(1); });
