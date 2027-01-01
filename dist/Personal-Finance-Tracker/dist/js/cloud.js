/* Cloud module: Supabase EMAIL + PASSWORD authentication, mandatory login, per-user data (Row Level Security) and end-to-end encrypted sync.
   AUTH (Supabase Auth / GoTrue over HTTPS with fetch, no third-party library):
     sign up            POST /auth/v1/signup                         (email + password)
     sign in            POST /auth/v1/token?grant_type=password      (= signInWithPassword)
     forgot password   POST /auth/v1/recover                        (Supabase sends the reset e-mail; no SMS, no OTP, no phone provider)
     reset password    PUT  /auth/v1/user  with the short-lived token from the e-mail link (the new password is chosen in this app)
     sign out          POST /auth/v1/logout
   MANDATORY LOGIN: when config requireLogin is not false (the default), no dashboard page is rendered without a signed-in session: PFTCloud.gate() makes
   renderMain() show the login / setup / passphrase screen instead, and there is no "Continue without cloud" button.
   Data is per-user (Row Level Security: user_id = auth.uid()); the encrypted sync, backups and conflict handling below are unchanged from 1.3.x.
   Loaded BEFORE app.js; it only touches app globals (S, ui, render, persist, norm, checkBackup, ...) when called.
   Config: PUBLIC project URL + anon/publishable key only (config.js, written at build time from SUPABASE_URL / SUPABASE_ANON_KEY, or entered once in the app).
   A service_role / secret key is refused. */
(function (g) {
  'use strict';
  var K = g.PFTCore, PS = g.PFTStore;
  var URL_ = '', ANON = '', ON = false, SRC = '', REQUIRE = true;
  var st = { fp: '', sess: null, key: null, keyinfo: null, step: 'login', busy: false, err: '', info: '', sync: 'idle', syncMsg: '', last: 0, fails: 0, lockUntil: 0, backups: null, retries: 0, pend: 0, pendSS: null, guard: null, allowDel: false, noMod: false, ss: null, lost: 0, cfgErr: '', mode: 'login', diag: null, em: '', rec: null, confirmFor: '', checked: true, foreign: false };
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function ls(k, v) { if (!PS) return null; if (v === undefined) return PS.ls.get(k); if (v === null) PS.ls.del(k); else PS.ls.set(k, v); return null; }
  function rerender() { try { render(); } catch (e) {} }

  /* ---------- configuration (public values only) ---------- */
  function checkCfg(u, a) {
    u = String(u || '').trim().replace(/\/+$/, ''); a = String(a || '').trim();
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(u)) return 'The project URL must look like https://abcdxyz.supabase.co';
    if (/^sb_secret_/i.test(a)) return 'That is a SECRET key. Never put it in an app. Use the public anon / publishable key.';
    if (a.split('.').length === 3) { try { var c = JSON.parse(atob(a.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); if (c && /service_role/i.test(String(c.role))) return 'That is a service_role key. Never put it in an app. Use the public anon key.'; } catch (e) {} }
    if (a.length < 20) return 'The anon / publishable key looks too short.';
    if (/[^\x21-\x7E]/.test(a)) return 'The key contains a space, line break or non-standard character (often from copying). Paste it again: it must be one unbroken line of plain letters, digits and - _ . characters.';
    return '';
  }
  function applyCfg() {
    var C = g.PFT_CONFIG || {}, u = C.supabaseUrl || '', a = C.supabaseAnonKey || '', src = 'build';
    if (!(u && a)) { try { var o = JSON.parse(ls('pft_cfg') || 'null'); if (o && o.url) { u = o.url; a = o.anon; src = 'app'; } } catch (e) {} }
    u = String(u).replace(/\/+$/, '');
    REQUIRE = C.requireLogin !== false;   /* fail-safe: login is mandatory unless the build explicitly says false */
    ON = !!(u && a) && !checkCfg(u, a); URL_ = ON ? u : ''; ANON = ON ? a : ''; SRC = ON ? src : '';
    if (u && a) { var ce = checkCfg(u, a); if (ce) st.cfgErr = ce; }
    if (g.PFTCloud) { g.PFTCloud.on = ON; g.PFTCloud.required = REQUIRE; }
  }
  applyCfg();
  /* where Supabase's e-mail links (reset / confirmation) send the user back to. Must be on the project's Redirect URLs list (see SUPABASE_SETUP.md). */
  function redirectUrl() {
    var C = g.PFT_CONFIG || {}, u = String(C.appUrl || '').trim();
    if (u) return /^https?:\/\//i.test(u) ? u : '';
    try { if (/^https?:$/.test(location.protocol)) return location.origin + location.pathname; } catch (e) {}
    return '';   /* file:// pages cannot be a redirect target: Supabase then uses the project's Site URL */
  }
  function rq(p) { var r = redirectUrl(); return r ? p + (p.indexOf('?') < 0 ? '?' : '&') + 'redirect_to=' + encodeURIComponent(r) : p; }

  /* ---------- session ---------- */
  function loadSess() { try { var s = JSON.parse(ls('pft_sess') || 'null'); if (s && s.refresh && s.uid) st.sess = s; } catch (e) {} }
  function saveSess(j) {
    st.sess = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user && j.user.id || (st.sess && st.sess.uid), email: j.user && j.user.email || (st.sess && st.sess.email) || '' };
    ls('pft_sess', JSON.stringify(st.sess));
  }
  /* A public key is either a legacy JWT ("anon", 3 dot-separated parts) or a new "sb_publishable_..." key. Only a JWT may be sent as a Bearer token;
     the new keys are not JWTs and travel in the apikey header alone (a signed-in user's own token is always sent as Bearer). */
  function isJwt(k) { return String(k).split('.').length === 3; }
  function keyKind(k) { k = String(k || ''); return /^sb_publishable_/.test(k) ? 'publishable key' : isJwt(k) ? 'legacy anon JWT key' : k ? 'unrecognised key format' : 'none'; }
  function hostOf() { try { return new URL(URL_).host; } catch (e) { return URL_; } }
  /* The browser gives the SAME error ("Failed to fetch") for: no internet, DNS failure, project paused/deleted, firewall/VPN/ad-blocker/antivirus blocking, TLS
     interception, and a reply the browser refuses to hand over (CORS). Say so, with the technical detail, instead of guessing "check your internet". */
  /* Preview / embedded viewers (Android WebView asset loader, app previews, iframes) often block every outside host, so fetch() fails even though Supabase is healthy. */
  function embedded() { try { var h = location.hostname || ''; return /(^|\.)androidplatform\.net$/i.test(h) || /^(appassets|localhost\.localdomain)$/i.test(h) || (g.top !== g.self); } catch (e) { return true; } }
  var EMB_NOTE = 'This page is running inside a preview/viewer (not a normal browser tab). Such previews usually BLOCK connections to outside servers, so the request fails even though Supabase is healthy. Save the HTML file to the phone/computer and open it in Chrome (or host it on https), then try again.';
  function netFail(e, timedOut, path) {
    var online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true, host = hostOf(), origin = ''; try { origin = location.protocol === 'file:' ? 'file:// (a local file)' : location.origin; } catch (x) {}
    var detail = (e && e.name || 'Error') + ': ' + (e && e.message || e) + ' | request: ' + path.split('?')[0] + ' | page: ' + origin + ' | browser says online: ' + (online ? 'yes' : 'no') + ' | key: ' + keyKind(ANON);
    var msg = !online ? 'This device is offline. Connect to the internet and try again.'
      : timedOut ? 'Supabase (' + host + ') did not answer within ' + Math.round(timeoutMs() / 1000) + ' seconds. Check your connection, or whether the project is paused (Supabase dashboard), then try again. Press "Test connection" for details.'
      : 'The browser could not complete the request to Supabase (' + host + '). This is NOT a wrong-password problem. Likely causes: no internet / VPN / firewall / ad-blocker / antivirus blocking *.supabase.co, a paused or deleted project, or a mistyped project URL. Press "Test connection" for a step-by-step check.';
    if (online && !timedOut && embedded()) msg = EMB_NOTE + ' (' + msg.replace(/^The browser could not complete the request to Supabase \([^)]*\)\. /, '') + ')';
    var err = new Error(msg + '  [Details: ' + detail + ']'); err.pftNet = { timedOut: timedOut, online: online, detail: detail }; return err;
  }
  function timeoutMs() { var t = +((g.PFT_CONFIG || {}).requestTimeoutMs); return t > 0 ? t : 20000; }
  async function raw(path, opt, token) {
    var h = Object.assign({ apikey: ANON, 'Content-Type': 'application/json' }, opt.headers || {});
    if (token) h.Authorization = 'Bearer ' + token; else if (isJwt(ANON)) h.Authorization = 'Bearer ' + ANON;
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs()) : 0, r;
    try { r = await fetch(URL_ + path, { method: opt.method || 'GET', headers: h, body: opt.body, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined }); }
    catch (e) { throw netFail(e, !!(ctl && ctl.signal.aborted), path); }   /* ONLY a failed fetch() becomes a network error; every other exception keeps its own message */
    finally { if (timer) clearTimeout(timer); }
    return r;
  }
  /* "Test connection": explains WHY Supabase cannot be reached (or confirms it can). Sends no password and no user data. */
  async function diagnose() {
    var out = [], add = function (lvl, t) { out.push({ lvl: lvl, t: t }); }, host = hostOf(), ctlTry = async function (url, o) { var c = typeof AbortController !== 'undefined' ? new AbortController() : null, t = c ? setTimeout(function () { c.abort(); }, timeoutMs()) : 0; try { return await fetch(url, Object.assign({ cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: c ? c.signal : undefined }, o)); } finally { if (t) clearTimeout(t); } };
    var page = ''; try { page = location.protocol === 'file:' ? 'file:// (opened from a file)' : location.origin; } catch (e) {}
    add('info', 'Page: ' + page + ' | browser says online: ' + (navigator.onLine === false ? 'NO' : 'yes') + ' | settings source: ' + (SRC === 'app' ? 'entered in the app' : 'build config'));
    if (!ON) { add('fail', 'No valid configuration: ' + (st.cfgErr || 'project URL / key missing')); return out; }
    add('info', 'Project: ' + host + ' | key type: ' + keyKind(ANON) + ' (' + ANON.length + ' characters)');
    if (navigator.onLine === false) { add('fail', 'The browser reports that this device is offline.'); return out; }
    var r = null, failure = null;
    try { r = await ctlTry(URL_ + '/auth/v1/settings', { headers: { apikey: ANON } }); } catch (e) { failure = e; }
    if (r) {
      if (r.status === 200) {
        add('pass', 'Supabase answered (HTTP 200): the project is reachable from this page and the browser accepted its reply (CORS ok).');
        try { var j = await r.json(), ex = j.external || {};
          add(ex.email === false ? 'fail' : 'pass', 'Email provider: ' + (ex.email === false ? 'DISABLED in the project (Authentication > Sign In / Providers > Email)' : 'enabled'));
          if (j.disable_signup === true) add('warn', 'Sign-ups are switched off in the project.');
          if (typeof j.mailer_autoconfirm === 'boolean') add('info', '"Confirm email" is ' + (j.mailer_autoconfirm ? 'OFF (sign-in works at once)' : 'ON (new accounts must open the e-mail link first)'));
          if (ex.phone === true) add('warn', 'Phone provider is enabled in the project; this app never uses it (you can switch it off).');
        } catch (e) {}
      } else if (r.status === 401 || r.status === 403) add('fail', 'Supabase was reached but REJECTED the key (HTTP ' + r.status + '). Copy the Publishable (or anon) key again from Project Settings > API Keys. Make sure it belongs to THIS project and is not a secret key.');
      else if (r.status === 404) add('fail', 'HTTP 404 from ' + host + ': the Project URL is probably wrong (it must be exactly https://<project-ref>.supabase.co).');
      else if (r.status >= 500) add('fail', 'HTTP ' + r.status + ' from Supabase. A free project that was inactive is PAUSED: open the Supabase dashboard and restore it, then retry. Otherwise Supabase may be having an outage.');
      else add('warn', 'Unexpected HTTP ' + r.status + ' from Supabase.');
      return out;
    }
    add('fail', 'The browser could not complete a request to ' + host + ' (' + (failure && failure.name || 'Error') + ': ' + (failure && failure.message || failure) + ').');
    var opaque = false; try { await ctlTry(URL_ + '/auth/v1/health', { mode: 'no-cors' }); opaque = true; } catch (e) {}
    if (opaque) add('fail', 'But a plain connection to the server DOES work. So Supabase is up and the browser is refusing to give this page its reply (CORS / browser policy). Typical causes: a browser extension, a corporate proxy or antivirus that rewrites HTTPS, or a very strict browser privacy mode. Try another browser or a private window with extensions off, or open the hosted (https) copy of the app.');
    else if (embedded()) add('fail', EMB_NOTE + ' Supabase itself may be fine: open https://' + host + '/auth/v1/health in Chrome to confirm.');
    else add('fail', 'No connection to ' + host + ' at all. Likely: (1) typo in the project URL (the name must resolve), (2) the project is PAUSED or deleted (Supabase dashboard), (3) no internet / DNS problem, (4) VPN, firewall, school/work network, ad-blocker or antivirus blocking *.supabase.co. Check by opening https://' + host + '/auth/v1/health in a new browser tab: a JSON message such as "No API key found" or {"error":"requested path is invalid"} means the server is reachable.');
    return out;
  }
  function diagHtml() {
    if (!st.diag) return '';
    return '<div class="msg" role="status" style="margin-top:10px"><b>Connection check</b>' + st.diag.map(function (d) { return '<div style="margin-top:4px">' + ({ pass: '✔ ', fail: '✖ ', warn: '⚠ ', info: '· ' }[d.lvl] || '') + esc(d.t) + '</div>'; }).join('') + '</div>';
  }
  async function token() {
    if (!st.sess) throw new Error('Not signed in');
    if (st.sess.exp - Date.now() > 60000) return st.sess.access;
    var r = await raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: st.sess.refresh }) });
    if (r.status === 400 || r.status === 401 || r.status === 403) { await dropSession(); throw new Error('Your session expired. Please sign in again.'); }
    if (!r.ok) throw new Error('Could not refresh the session (' + r.status + ')');
    saveSess(await goodSession(r)); return st.sess.access;
  }
  async function dropSession() { st.sess = null; st.key = null; st.keyinfo = null; st.step = 'login'; st.foreign = false; st.checked = true; ls('pft_sess', null); try { await kvDel('ckey'); } catch (e) {} try { rerender(); } catch (e) {} }

  /* non-extractable CryptoKey is kept in IndexedDB so the passphrase is not asked on every launch */
  function kvOpen() { return new Promise(function (ok, no) { var r = indexedDB.open('pft-cloud', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }
  async function kvGet(k) { var db = await kvOpen(); return new Promise(function (ok, no) { var q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { ok(q.result); }; q.onerror = function () { no(q.error); }; }); }
  async function kvPut(k, v) { var db = await kvOpen(); return new Promise(function (ok, no) { var t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = function () { no(t.error); }; }); }
  async function kvDel(k) { var db = await kvOpen(); return new Promise(function (ok, no) { var t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = ok; t.onerror = function () { no(t.error); }; }); }

  /* ---------- auth (e-mail + password only) ---------- */
  function who() { return st.sess ? (st.sess.email || '') : ''; }
  async function errOf(r) { var o = {}; try { o = await r.json(); } catch (e) {} return { status: r.status, code: String(o.error_code || o.code || o.error || ''), msg: String(o.msg || o.message || o.error_description || '') }; }
  function tooMany() { var wait = st.lockUntil - Date.now(); if (wait > 0) throw new Error('Too many attempts. Try again in ' + Math.ceil(wait / 1000) + ' seconds.'); }
  function failed() { st.fails++; if (st.fails >= 3) st.lockUntil = Date.now() + Math.min(300000, 5000 * Math.pow(2, st.fails - 3)); }
  function keyErr(e) { return (e.status === 401 || e.status === 403) && /api key|apikey|invalid key|jwt|no api/i.test(e.code + ' ' + e.msg); }
  function keyRejected(e) { return new Error('Supabase rejected the project key (HTTP ' + e.status + (e.msg ? ': ' + e.msg : '') + '). The key in this app is wrong or belongs to another project. Copy the Publishable (anon) key again from Project Settings > API Keys. Press "Test connection" for details.'); }
  function pwErr(e) { return /weak_password|password/i.test(e.code + ' ' + e.msg) && e.msg ? e.msg : ''; }
  function rate(e) { return e.status === 429 || /rate_limit|too many|only request this after/i.test(e.code + ' ' + e.msg); }

  /* a 200 that is not a Supabase session (wrong URL pointing at some other server, a proxy error page, an unexpected API change) must never become a "session" */
  async function goodSession(r) {
    var j = null; try { j = await r.json(); } catch (e) {}
    if (!j || !j.access_token || !j.refresh_token || !j.user || !j.user.id) throw new Error('Supabase answered (HTTP ' + r.status + ') but not with a login session. Check that the Project URL is exactly https://<project-ref>.supabase.co and press "Test connection".');
    return j;
  }
  async function signIn(email, pw) {
    tooMany();
    var em = K.normEmail(email); if (!em) throw new Error('Enter a valid e-mail address.'); if (!pw) throw new Error('Enter your password.');
    var r = await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: em, password: pw }) });   /* = signInWithPassword() */
    if (!r.ok) {
      var e0 = await errOf(r), t0 = e0.code + ' ' + e0.msg; if (keyErr(e0)) throw keyRejected(e0);
      if (/email_not_confirmed|not confirmed/i.test(t0)) { st.confirmFor = em; throw new Error('Your e-mail address is not confirmed yet. Open the confirmation e-mail Supabase sent you, then sign in. You can also request a new one below.'); }
      if (/email_provider_disabled|email.*(disabled|not enabled)/i.test(t0)) throw new Error('E-mail sign-in is switched off in this Supabase project (Authentication > Providers > Email must be enabled). See SUPABASE_SETUP.md.');
      if (rate(e0)) throw new Error('Too many attempts. Wait a few minutes and try again.');
      if (r.status === 400 || r.status === 401) { failed(); throw new Error('Incorrect e-mail or password.'); }   /* wrong password and unknown e-mail get the SAME answer from Supabase and from here: no account enumeration */
      throw new Error('Sign-in failed (' + r.status + '). Try again in a moment.');
    }
    var sj = await goodSession(r); st.fails = 0; st.confirmFor = ''; saveSess(sj);
  }
  /* Registration (= signUp()). Returns 'session' when the project has "Confirm email" OFF (the user is signed in at once) or 'confirm' when Supabase
     sent a confirmation e-mail first (recommended setting). A second registration of the same address is refused in both settings. */
  async function signUp(email, pw, pw2) {
    tooMany();
    var em = K.normEmail(email); if (!em) throw new Error('Enter a valid e-mail address, for example name@example.com.');
    var pe = K.checkPassword(pw, em); if (pe) throw new Error(pe);
    if (pw !== pw2) throw new Error('The two passwords do not match.');
    var r = await raw(rq('/auth/v1/signup'), { method: 'POST', body: JSON.stringify({ email: em, password: pw }) });
    if (!r.ok) {
      var e = await errOf(r), t = e.code + ' ' + e.msg; if (keyErr(e)) throw keyRejected(e);
      if (/user_already_exists|email_exists|already (been )?registered|already exists/i.test(t)) throw new Error('An account with this e-mail address already exists. Sign in instead, or use Forgot password.');
      if (/signup_disabled|signups? (are |is )?(not allowed|disabled)/i.test(t)) throw new Error('New registrations are switched off for this Supabase project (Authentication > Sign In / Providers).');
      if (/email_provider_disabled|email.*(provider|signups?).*(disabled|not enabled)/i.test(t)) throw new Error('E-mail sign-up is not enabled in this Supabase project (Authentication > Providers > Email). See SUPABASE_SETUP.md.');
      if (/email_address_invalid|unable to validate email|invalid.*email|email.*invalid/i.test(t)) throw new Error('Supabase did not accept this e-mail address. Check it and try again.');
      if (rate(e)) throw new Error('Too many sign-up e-mails were requested. Wait a few minutes and try again.');
      var pm = pwErr(e); if (pm) throw new Error(pm);
      throw new Error('Registration failed (' + e.status + (e.msg ? ': ' + e.msg : '') + ').');
    }
    var j = await r.json();
    if (j.access_token) { st.fails = 0; saveSess(j); return 'session'; }
    var u = j.user || j;
    /* with "Confirm email" ON Supabase answers an already-registered address with a look-alike user that has NO identities (so nobody can probe for accounts by timing); here the person is told plainly */
    if (u && Array.isArray(u.identities) && u.identities.length === 0) throw new Error('An account with this e-mail address already exists. Sign in instead, or use Forgot password.');
    st.confirmFor = em; return 'confirm';
  }
  async function resendConfirm(email) {
    tooMany();
    var em = K.normEmail(email || st.confirmFor); if (!em) throw new Error('Enter your e-mail address first.');
    var r = await raw(rq('/auth/v1/resend'), { method: 'POST', body: JSON.stringify({ type: 'signup', email: em }) });
    if (!r.ok) { var e = await errOf(r); throw new Error(rate(e) ? 'A confirmation e-mail was sent a moment ago. Wait a minute before asking again.' : 'Could not send the confirmation e-mail (' + r.status + ').'); }
  }
  /* Forgot password: Supabase e-mails a one-time link that opens this app (see redirectUrl) with a short-lived recovery token. The answer is the same
     whether or not the address has an account, so this form cannot be used to find out who is registered. */
  async function forgotPassword(email) {
    tooMany();
    var em = K.normEmail(email); if (!em) throw new Error('Enter the e-mail address of your account.');
    var r = await raw(rq('/auth/v1/recover'), { method: 'POST', body: JSON.stringify({ email: em }) });
    if (!r.ok) { var e = await errOf(r); if (keyErr(e)) throw keyRejected(e); if (rate(e)) throw new Error('A reset e-mail was requested a moment ago. Check your inbox (and spam folder), or wait a minute and try again.'); throw new Error('Could not send the reset e-mail (' + r.status + '). Check that e-mail sending is set up in your Supabase project (SUPABASE_SETUP.md).'); }
    return em;
  }
  /* Set the new password with the recovery token from the e-mail link. The token lives only in memory; it is never stored as a session. */
  async function setNewPassword(pw, pw2) {
    if (!st.rec) throw new Error('This reset link is no longer valid. Request a new one.');
    var pe = K.checkPassword(pw, ''); if (pe) throw new Error(pe);
    if (pw !== pw2) throw new Error('The two passwords do not match.');
    var r = await raw('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password: pw }) }, st.rec);
    if (!r.ok) {
      var e = await errOf(r), t = e.code + ' ' + e.msg;
      if (/same_password|different from the old/i.test(t)) throw new Error('The new password must be different from your old one.');
      if (r.status === 401 || r.status === 403 || /otp_expired|session_not_found|bad_jwt|expired|invalid/i.test(t) && !pwErr(e)) { st.rec = null; st.mode = 'forgot'; throw new Error('This reset link has expired or was already used. Enter your e-mail address to get a new one.'); }
      var pm = pwErr(e); if (pm) throw new Error(pm);
      throw new Error('Could not change the password (' + r.status + '). Try again.');
    }
    try { await raw('/auth/v1/logout', { method: 'POST' }, st.rec); } catch (e) {}   /* end the recovery session; the person signs in again with the new password */
    st.rec = null; await dropSession();
  }
  async function signOut() {
    try { if (st.sess) await raw('/auth/v1/logout', { method: 'POST' }, st.sess.access); } catch (e) {}   /* offline: local sign-out still happens */
    await dropSession();
  }
  /* A stored session is re-checked with the server when we are online: a deleted or banned user must not keep a working login. Offline: the stored session is trusted. */
  async function verifySession() {
    if (!st.sess || !navigator.onLine) return;
    try {
      var r = await raw('/auth/v1/user', {}, await token());
      if (r.status === 401 || r.status === 403 || r.status === 404) { await dropSession(); st.info = 'Your session has ended. Please sign in again.'; return; }
      if (r.ok) { var u = await r.json(); if (u && u.email && st.sess) { st.sess.email = u.email; ls('pft_sess', JSON.stringify(st.sess)); } }
    } catch (e) { /* offline or Supabase unreachable: keep working with the stored session */ }
  }
  /* Links in Supabase e-mails return to the app with the result in the URL fragment. Read it once, then remove it from the address bar. */
  function readHash() {
    var h = ''; try { h = String(location.hash || ''); } catch (e) {} if (h.length < 2 || h.indexOf('=') < 0) return;
    var p; try { p = new URLSearchParams(h.slice(1)); } catch (e) { return; }
    var type = p.get('type'), err = p.get('error_code') || p.get('error'), tok = p.get('access_token');
    if (!(err || (type && tok))) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (err) { st.mode = /recover|otp_expired|access_denied/i.test(err + ' ' + (p.get('error_description') || '')) ? 'forgot' : 'login'; st.err = /expired|invalid/i.test(p.get('error_description') || err) ? 'That e-mail link has expired or was already used. Request a new one.' : 'The e-mail link could not be used (' + (p.get('error_description') || err) + ').'; return; }
    if (type === 'recovery') { st.rec = tok; st.mode = 'reset'; return; }
    if (type === 'signup' || type === 'email_change' || type === 'invite') { st.mode = 'login'; st.info = 'Your e-mail address is confirmed. Sign in with your password.'; }
  }

  /* ---------- REST helpers ---------- */
  async function api(path, opt) {
    var r = await raw('/rest/v1/' + path, opt || {}, await token());
    if (r.status === 401) { await dropSession(); throw new Error('Your session expired. Please sign in again.'); }
    if (r.status === 403) throw new Error('This account is not the registered owner of this database (permission denied).');
    if (!r.ok) { var t = ''; try { t = (await r.json()).message || ''; } catch (e) {} var er = new Error('Server error ' + r.status + (t ? ': ' + t : '')); er.status = r.status; er.detail = t; throw er; }
    return r;
  }
  async function pullAll() {
    var out = [], off = 0;
    for (;;) {
      var r = await api('pft_records?select=kind,rec_id,payload,deleted,updated_at&kind=neq.backup&kind=neq.keyinfo&order=updated_at.asc,rec_id.asc', { headers: { Range: off + '-' + (off + 499), 'Range-Unit': 'items' } });
      var rows = await r.json(); out = out.concat(rows); if (rows.length < 500) break; off += 500; if (off > 200000) throw new Error('Too many records');
    }
    return out;
  }
  /* Returns the list of "kind/rec_id" the SERVER ACCEPTED. A row the stale-write guard skipped (an older copy must never overwrite a newer one)
     is simply absent from the response, so the caller can tell and re-sync instead of wrongly believing it was saved. */
  async function push(rows) {
    var seen = {}, uniq = [], accepted = {};   /* duplicate prevention: one row per (kind, rec_id) per request */
    rows.forEach(function (r) { var k = r.kind + '/' + r.rec_id; if (seen[k] !== undefined) uniq[seen[k]] = r; else { seen[k] = uniq.length; uniq.push(r); } });
    for (var i = 0; i < uniq.length;) {
      var batch = [], size = 0;
      while (i < uniq.length && batch.length < 25 && (size + uniq[i].payload.length < 4e6 || !batch.length)) { size += uniq[i].payload.length; batch.push(uniq[i++]); }
      var body = batch.map(function (r) { var o = { kind: r.kind, rec_id: r.rec_id, payload: r.payload, deleted: !!r.deleted }; if (r.client_mod && !st.noMod) o.client_mod = r.client_mod; return o; });
      try {
        var res = await api('pft_records?on_conflict=user_id,kind,rec_id&select=kind,rec_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(body) });
        var got = []; try { got = await res.json(); } catch (e) { got = null; }
        if (Array.isArray(got)) got.forEach(function (g) { accepted[g.kind + '/' + g.rec_id] = 1; }); else batch.forEach(function (r) { accepted[r.kind + '/' + r.rec_id] = 1; });
      } catch (e) {
        if (!st.noMod && e.status === 400 && /client_mod/i.test(e.detail || '')) { st.noMod = true; i -= batch.length; continue; }   /* database not migrated yet: still works, without the server-side stale-write guard */
        throw e;
      }
    }
    return accepted;
  }

  /* Optimistic concurrency (the real "never overwrite newer cloud data" guarantee):
       - a record that is NEW to the cloud is inserted only if nobody inserted it meanwhile (ignore-duplicates; a clash is reported back)
       - a record that already exists is updated ONLY IF its version (updated_at) is still the one we pulled (PATCH ... &updated_at=eq.<version>)
     Anything the server refuses is returned as not accepted; the caller keeps the record unsynced and the next pass pulls and merges it. */
  async function pushChecked(rows, vers) {
    var accepted = {}, news = [], upd = [];
    rows.forEach(function (r) { (vers[r.kind + '/' + r.rec_id] ? upd : news).push(r); });
    for (var i = 0; i < news.length;) {
      var batch = [], size = 0;
      while (i < news.length && batch.length < 25 && (size + news[i].payload.length < 4e6 || !batch.length)) { size += news[i].payload.length; batch.push(news[i++]); }
      var body = batch.map(function (r) { var o = { kind: r.kind, rec_id: r.rec_id, payload: r.payload, deleted: !!r.deleted }; if (r.client_mod && !st.noMod) o.client_mod = r.client_mod; return o; });
      try {
        var res = await api('pft_records?on_conflict=user_id,kind,rec_id&select=kind,rec_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify(body) });
        (await res.json()).forEach(function (g) { accepted[g.kind + '/' + g.rec_id] = 1; });
      } catch (e) { if (!st.noMod && e.status === 400 && /client_mod/i.test(e.detail || '')) { st.noMod = true; i -= batch.length; continue; } throw e; }
    }
    for (var j = 0; j < upd.length; j++) {
      var r2 = upd[j], key = r2.kind + '/' + r2.rec_id, b2 = { payload: r2.payload, deleted: !!r2.deleted };
      if (r2.client_mod && !st.noMod) b2.client_mod = r2.client_mod;
      var path = 'pft_records?kind=eq.' + encodeURIComponent(r2.kind) + '&rec_id=eq.' + encodeURIComponent(r2.rec_id) + '&updated_at=eq.' + encodeURIComponent(vers[key]) + '&select=kind,rec_id';
      try {
        var r3 = await api(path, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(b2) }), got = await r3.json();
        if (Array.isArray(got) && got.length) accepted[key] = 1;
      } catch (e) { if (!st.noMod && e.status === 400 && /client_mod/i.test(e.detail || '')) { st.noMod = true; delete b2.client_mod; j--; continue; } throw e; }
    }
    return accepted;
  }

  /* ---------- encryption key ---------- */
  async function loadKey() {
    if (st.key) return true;
    try { var k = await kvGet('ckey'); if (k) { st.key = k; return true; } } catch (e) {}
    return false;
  }
  async function fetchKeyinfo() {
    var r = await api('pft_records?select=payload&kind=eq.keyinfo&rec_id=eq.k');
    var rows = await r.json(); return rows.length ? JSON.parse(rows[0].payload) : null;
  }
  async function unlockWith(pass, create) {
    var info = st.keyinfo || await fetchKeyinfo();
    if (create) {
      if (info) throw new Error('An encryption passphrase already exists for this account. Enter it instead.');
      if (pass.length < 10) throw new Error('Use at least 10 characters for the encryption passphrase.');
      var salt = K.randomSalt(), key = await K.deriveKey(pass, salt);
      info = { salt: salt, iter: K.PBKDF2_ITER, verifier: await K.encrypt(key, 'pft-ok', 'keyinfo/k') };
      await push([{ kind: 'keyinfo', rec_id: 'k', payload: JSON.stringify(info), deleted: false }]);
      st.keyinfo = info; st.key = key; try { await kvPut('ckey', key); } catch (e) {} return;
    }
    if (!info) throw new Error('No encryption passphrase exists yet. Create one.');
    var k2 = await K.deriveKey(pass, info.salt, info.iter);
    var ok = false; try { ok = (await K.decrypt(k2, info.verifier, 'keyinfo/k')) === 'pft-ok'; } catch (e) {}
    if (!ok) throw new Error('Wrong encryption passphrase.');
    st.keyinfo = info; st.key = k2; try { await kvPut('ckey', k2); } catch (e) {}
  }

  /* ---------- sync state (what both sides agreed on). Kept in IndexedDB (not LocalStorage) so it can never fill the small settings store. ---------- */
  var ssKey = function () { return 'syncstate:' + (st.sess && st.sess.uid); };
  async function getSS() {
    if (st.ss && st.ss._k === ssKey()) return st.ss;
    var o = null;
    try { if (PS && PS.P.db) o = await PS.kvGet(ssKey()); } catch (e) {}
    if (!o) { try { o = JSON.parse(ls(ssKey()) || 'null'); } catch (e) {} }
    st.ss = Object.assign({ at: 0, synced: {}, mods: {}, seen: {} }, o || {}); st.ss._k = ssKey(); return st.ss;
  }
  async function putSS(o) {
    st.ss = o; o._k = ssKey();
    try { if (PS && PS.P.db) { await PS.kvPut(ssKey(), o); return; } } catch (e) {}
    ls(ssKey(), JSON.stringify(o));
  }
  /* note when each local record last changed on THIS device (used only to settle a true clash on one record) */
  function stamp(local, ss) {
    var now = Date.now(), firstObs = !ss.at && !Object.keys(ss.seen || {}).length, seen = {};
    ss.mods = ss.mods || {}; ss.seen = ss.seen || {};
    local.forEach(function (r) { seen[r.key] = r.hash; if (ss.seen[r.key] !== r.hash) ss.mods[r.key] = firstObs ? 0 : now; });
    ss.seen = seen; return ss;
  }
  function countPending(local, ss) {
    var sy = ss.synced || {}, n = 0, L = {};
    local.forEach(function (r) { L[r.key] = 1; if (!sy[r.key] || sy[r.key].hash !== r.hash) n++; });
    Object.keys(sy).forEach(function (k) { if (!L[k]) n++; });
    return n;
  }
  function fp(local) { try { return K.chash((local || K.buildRecords(S)).map(function (r) { return r.key + r.hash; }).join('|')); } catch (e) { return ''; } }
  function ok_() { return ON && st.sess && st.key && !st.foreign; }

  /* Manual sync remains available; automatic cloud sync runs when the 7-day interval is due and the app is open/online. */
  var AUTO_SYNC_INTERVAL = 7 * 24 * 60 * 60 * 1000;
  var autoSyncTimer = null, autoSyncDebounceTimer = null, autoSyncRunning = false;
  async function autoSyncIfDue() {
    if (autoSyncRunning || !ok_() || !navigator.onLine) return false;
    autoSyncRunning = true;
    try {
      var ss = await getSS();
      /* Sync immediately when local records are pending; the 7-day interval is only a fallback check. */
      var pendingNow = countPending(K.buildRecords(S), ss);
      if (!pendingNow && ss.at && Date.now() - ss.at < AUTO_SYNC_INTERVAL) return false;
      if (g.PFTApp && g.PFTApp.canSave && g.PFTApp.canSave() && g.PFTApp.unsaved && g.PFTApp.unsaved()) {
        if (!g.PFTApp.autoSave || !(await g.PFTApp.autoSave())) return false;
      }
      await syncNow(false, true);
      return true;
    } catch (e) { st.syncMsg = 'Automatic sync is waiting: ' + (e && e.message || e); rerender(); return false; }
    finally { autoSyncRunning = false; }
  }
  async function syncNow(manual, automatic) {
    if (!ok_()) { if (ON && st.sess && !st.key) { st.sync = 'locked'; if (manual) rerender(); } return; }
    if (st.busy) return;
    if (g.PFTApp && g.PFTApp.canSave() && g.PFTApp.unsaved()) {
      if (automatic && g.PFTApp.autoSave) { if (!(await g.PFTApp.autoSave())) { st.syncMsg = 'Automatic sync is waiting for local data to be saved safely.'; rerender(); return; } }
      else { st.syncMsg = 'You have unsaved changes. Save them first, then Sync now.'; rerender(); return; }
    }
    if (!navigator.onLine) { st.sync = 'offline'; st.syncMsg = 'You are offline. Press Sync now again when the internet is back.'; rerender(); return; }
    st.busy = true; st.sync = 'syncing'; st.syncMsg = 'Syncing...'; st.guard = null; rerender();
    var startFp = '';
    try {
      var ss = JSON.parse(JSON.stringify(await getSS())), now = Date.now(), local = K.buildRecords(S), synced = ss.synced || {};   /* a copy: kept only once the received data is saved */
      startFp = fp(local);
      var first = !ss.at, pristine = first && K.isPristine(S), degraded = !(typeof IDB !== 'undefined' && IDB.ready);
      stamp(local, ss);
      var rows = await pullAll(), remote = [], bad = 0, vers = {};
      for (var i = 0; i < rows.length; i++) {
        var w = rows[i], key = w.kind + '/' + w.rec_id;
        if (!K.ID_RE.test(w.rec_id) || K.KINDS.indexOf(w.kind) < 0) { bad++; continue; }
        vers[key] = w.updated_at;
        if (w.deleted) { remote.push({ key: key, kind: w.kind, rec_id: w.rec_id, deleted: true, hash: 'del', mod: Date.parse(w.updated_at) || 0 }); vers[key] = w.updated_at; continue; }
        try { var env = await K.decrypt(st.key, w.payload, key); remote.push({ key: key, kind: w.kind, rec_id: w.rec_id, data: env.d, hash: K.hashOf(env.d), mod: env.m || 0 }); vers[key] = w.updated_at; }
        catch (e) { bad++; }   /* tampered or wrong-key record: never applied */
      }
      if (bad && !remote.length && rows.length) throw new Error('None of the cloud records could be decrypted. Is the encryption passphrase the one you created?');
      var p = K.plan(local, remote, synced, first, ss.mods, { pristine: pristine });
      if (degraded) p.tomb = [];   /* database not trusted this session: never propagate deletions */
      /* mass-delete guard: a restore, a failed load or a bug must never wipe the cloud copy */
      var nSynced = Object.keys(synced).length;
      if (p.tomb.length > 3 && p.tomb.length > nSynced * 0.25 && !st.allowDel) {
        st.guard = { keys: p.tomb.slice(), n: p.tomb.length };
        throw Object.assign(new Error('Sync paused: ' + p.tomb.length + ' records that exist in the cloud are missing on this device and would be deleted from the cloud. Choose below whether to keep the cloud copy or allow the deletion.'), { guard: true });
      }
      st.allowDel = false;
      var toApply = p.pull.concat(p.merge.map(function (m) { return { kind: m.kind, key: m.key, rec_id: m.rec_id, data: m.data, hash: m.hash, deleted: false }; }));
      if (toApply.length) {
        var cand = JSON.parse(JSON.stringify(S)); K.applyPull(cand, toApply);
        var data = { accounts: cand.accounts, stmts: cand.stmts, dec: cand.dec, ed: cand.ed, del: cand.del, cats: cand.cats, va: cand.va, keep: cand.keep, budget: cand.budget, theme: cand.theme, imps: cand.imps, undo: cand.undo, notes: cand.notes };
        var chk = checkBackup(JSON.stringify({ app: 'pft', v: 3, created: new Date().toISOString(), sum: fnv(JSON.stringify(data)), data: data }));
        if (chk.er) throw new Error('Cloud data failed validation and was NOT applied: ' + chk.er[0]);
        var theme = S.theme; S = Object.assign(DEF(), chk.N); S.theme = theme; norm();   /* on screen only: Manual Save stores it */
      }
      if (p.conflicts.length) {
        var cf = []; try { cf = JSON.parse(ls('pft_conflicts') || '[]'); } catch (e) {}
        for (var c = 0; c < p.conflicts.length; c++) { var cc = p.conflicts[c]; cf.unshift({ at: now, key: cc.key, kept: cc.kept }); if (cc.lost != null && PS && PS.P.db) { try { await PS.kvPut('lost:' + cc.key, { at: now, data: cc.lost }); } catch (e) {} } }
        ls('pft_conflicts', JSON.stringify(cf.slice(0, 30)));
      }
      var up = [];
      for (var j = 0; j < p.push.length; j++) { var r = p.push[j], mo = ss.mods[r.key] || now; up.push({ kind: r.kind, rec_id: r.rec_id, payload: await K.encrypt(st.key, { d: r.data, m: mo }, r.key), deleted: false, client_mod: mo }); }
      for (var m = 0; m < p.merge.length; m++) { var mg = p.merge[m]; up.push({ kind: mg.kind, rec_id: mg.rec_id, payload: await K.encrypt(st.key, { d: mg.data, m: now }, mg.key), deleted: false, client_mod: now }); }
      for (var t = 0; t < p.tomb.length; t++) { var kk = p.tomb[t].split('/'); up.push({ kind: kk[0], rec_id: kk.slice(1).join('/'), payload: await K.encrypt(st.key, { d: null, m: now }, p.tomb[t]), deleted: true, client_mod: now }); }
      var acc = up.length ? await pushChecked(up, vers) : {}, rejected = [];
      up.forEach(function (u) { var k = u.kind + '/' + u.rec_id; if (!acc[k]) rejected.push(k); });

      /* record exactly what both sides now agree on (what was pushed/pulled), not whatever the state is at this instant */
      var ns = {};
      p.same.forEach(function (k) { var l = local.filter(function (x) { return x.key === k; })[0]; if (l) ns[k] = { hash: l.hash }; });
      p.push.forEach(function (r) { ns[r.key] = { hash: r.hash }; });
      p.merge.forEach(function (r) { ns[r.key] = { hash: r.hash }; });
      p.pull.forEach(function (r) { if (!r.deleted) ns[r.key] = { hash: r.hash }; });
      rejected.forEach(function (k) { if (synced[k]) ns[k] = synced[k]; else delete ns[k]; });   /* the server kept a NEWER copy: not synced yet, the next pass pulls and merges it */
      var after = K.buildRecords(S), seen = {}; after.forEach(function (r) { seen[r.key] = r.hash; });
      ss.synced = ns; ss.at = now; ss.seen = seen;
      var changed = {}; after.forEach(function (r) { if (!ns[r.key] || ns[r.key].hash !== r.hash) changed[r.key] = 1; });
      if (toApply.length && automatic && g.PFTApp && g.PFTApp.saveCloudChanges) {
        st.pendSS = ss;
        if (!(await g.PFTApp.saveCloudChanges())) throw new Error('Cloud changes were received but could not be saved to this device. They will be fetched again on the next sync.');
      } else if (toApply.length && !(g.PFTApp && !g.PFTApp.canSave())) st.pendSS = ss;
      else await putSS(ss);
      st.pend = countPending(after, ss);
      st.last = now; st.fails = 0; st.retries = 0;
      st.sync = 'synced'; st.fp = '';
      st.syncMsg = 'Synced. ' + toApply.length + ' received, ' + (p.push.length + p.merge.length + p.tomb.length) + ' sent' + (p.conflicts.length ? ', ' + p.conflicts.length + ' clash(es) resolved without losing data' : '') + (bad ? '. ' + bad + ' cloud record(s) skipped (could not be verified)' : '') + '.' + (toApply.length && !(g.PFTApp && !g.PFTApp.canSave()) ? ' Press Manual Save to store what was received.' : '');
      if (pristine && toApply.length) { var n = S.notes && S.notes.entries ? S.notes.entries.length : 0; try { ui.msg = 'Your cloud data was restored on this device: ' + S.accounts.length + ' accounts, ' + S.stmts.length + ' statements, ' + n + ' Notes entries, categories, settings and balances.'; } catch (e) {} }
      if (toApply.length) { try { ui.my = null; } catch (e) {} }
      st.rej = rejected.length ? (st.rej || 0) + 1 : 0;
      if (rejected.length && st.rej > 4) { st.sync = 'failed'; st.syncMsg = 'Sync could not finish: ' + rejected.length + ' record(s) keep clashing with the cloud copy. Your data on this device is unchanged. Check the other device.'; }
      else if (rejected.length) { st.sync = 'pending'; st.syncMsg += ' ' + rejected.length + ' record(s) were changed elsewhere meanwhile: press Sync now again to merge them.'; }
      if (toApply.length) { try { ui.msg = st.syncMsg; } catch (e) {} }
    } catch (e) {
      var offline = !navigator.onLine || !!(e && e.pftNet);
      st.fails++; st.retries++;
      st.sync = e && e.guard ? 'failed' : offline ? 'offline' : 'failed';
      st.syncMsg = e && e.guard ? e.message : offline ? 'No connection. Nothing was synced; press Sync now when you are online.' : 'Sync failed: ' + (e && e.message || e) + ' Your data on this device is unchanged.';
      if (!st.sess) rerender();
    } finally { st.busy = false; rerender(); }
  }
  /* called on every render: only counts what differs from the last sync. No network, no timers. */
  function refresh() {
    if (!ON || !st.sess) return;
    var local; try { local = K.buildRecords(S); } catch (e) { return; }
    var f = fp(local); if (f === st.fp) return;
    st.fp = f;
    var ssn = st.pendSS || st.ss; if (ssn) { st.pend = countPending(local, ssn); } else { getSS().then(function (x) { st.pend = countPending(K.buildRecords(S), x); rerender(); }); }
  }
  function isSynced() { return !!(ON && st.sess && st.key && st.sync === 'synced' && st.pend === 0 && !st.pendSS && !st.busy); }

  /* After a manual restore: older data must NEVER overwrite newer cloud data, and records missing from the backup must NEVER be deleted from the cloud. */
  async function afterRestore(createdMs) {
    if (!ON || !st.sess) return;
    var ss = await getSS(), local = K.buildRecords(S), mods = {}, seen = {};
    local.forEach(function (r) { mods[r.key] = createdMs || 0; seen[r.key] = r.hash; });
    await putSS({ at: 0, synced: {}, mods: mods, seen: seen }); st.fp = ''; st.pend = local.length;
  }
  /* Manual Save succeeded: now it is safe to record what was synced / restored */
  async function afterSave(restored) {
    var p = st.pendSS; st.pendSS = null; st.fp = '';
    if (restored) await afterRestore(restored.created); else if (p && st.sess && p._k === ssKey()) await putSS(p);
    /* A successful local save should reach the encrypted cloud automatically, without waiting 7 days. */
    if (!restored && ok_() && navigator.onLine) {
      if (autoSyncDebounceTimer) clearTimeout(autoSyncDebounceTimer);
      autoSyncDebounceTimer = setTimeout(function () { autoSyncIfDue(); }, 1800);
    }
  }
  function discardPending() { st.pendSS = null; st.fp = ''; }

  /* ---------- cloud backups ---------- */
  async function backupNow(label) {
    var o = backupObj(), id = 'b_' + Date.now();
    var payload = await K.encrypt(st.key, { label: label || 'manual', counts: o.counts, backup: o }, 'backup/' + id);
    await push([{ kind: 'backup', rec_id: id, payload: payload, deleted: false }]);
    st.backups = null;
  }
  async function listBackups() {
    var r = await api('pft_records?select=rec_id,updated_at&kind=eq.backup&order=updated_at.desc&limit=60');
    st.backups = await r.json();
  }
  async function previewBackup(id) {
    if (!K.ID_RE.test(id)) throw new Error('Invalid backup id.');
    var r = await api('pft_records?select=payload&kind=eq.backup&rec_id=eq.' + encodeURIComponent(id)), rows = await r.json();
    if (!rows.length) throw new Error('That backup no longer exists.');
    var env = await K.decrypt(st.key, rows[0].payload, 'backup/' + id);
    var res = checkBackup(JSON.stringify(env.backup));          /* same strict validation as a file restore */
    ui.rst = Object.assign({ name: 'Cloud backup ' + new Date(+id.slice(2)).toLocaleString(), createdMs: +id.slice(2) }, res);
    ui.tab = 'set';
  }

  var STL = { synced: ['Synced', 'ok'], syncing: ['Syncing…', 'wn'], pending: ['Pending', 'wn'], failed: ['Sync failed', 'dg'], offline: ['Offline', 'wn'], locked: ['Cloud locked', 'wn'], idle: ['Not synced yet', 'wn'] };
  function status() {
    if (!ON) return { k: 'local', label: 'Local only', cls: 'mu' };
    if (!st.sess) return { k: 'local', label: 'Cloud: signed out', cls: 'mu' };
    if (!st.key) return { k: 'locked', label: 'Cloud locked', cls: 'wn' };
    var k = st.busy ? 'syncing' : st.sync === 'synced' && st.pend ? 'pending' : st.sync;
    var x = STL[k] || STL.idle, l = x[0];
    if ((k === 'pending' || k === 'offline' || k === 'failed') && st.pend) l += ' · ' + st.pend;
    return { k: k, label: l, cls: x[1] };
  }
  function chip() {
    var s = status(), tab = typeof ui !== 'undefined' && ui.tab;
    return '<button type="button" class="chip ' + s.cls + '" id="cloud-chip" data-c="chipgo" data-s="' + s.k + '" aria-label="Cloud backup status: ' + esc(s.label) + '"><i></i>' + esc(s.label) + '</button>';
  }
  /* ---- gate: which screen must be shown INSTEAD of the app (''= the app may be shown) ---- */
  function welcomeNeeded() { try { return ON && !ls('pft_welcome_done') && K.isPristine(S) && (!st.sess || st.step !== 'ready' || st.sync === 'syncing'); } catch (e) { return false; } }
  function gateKind() {
    if (ON && st.sess && st.foreign) return 'foreign';
    if (!REQUIRE) return welcomeNeeded() ? 'welcome' : '';       /* optional-login mode (config requireLogin:false): the old local-first behaviour */
    if (!ON) return 'setup';
    if (st.mode === 'reset' && st.rec) return 'reset';
    if (!st.sess) return 'login';
    if (!st.checked) return 'checking';
    var pristine = true; try { pristine = K.isPristine(S); } catch (e) {}
    if (st.step !== 'ready' && pristine) return 'passphrase';    /* new device / new account: the encryption passphrase is needed to restore or start the cloud copy */
    return '';
  }
  /* ---- e-mail + password forms (shared by the gate screen and Settings) ---- */
  function pwField(id, label, ac) {
    return '<label class="fl">' + label + '<span style="display:flex;gap:6px;align-items:center"><input id="' + id + '" type="password" autocomplete="' + ac + '" style="flex:1;min-width:0"><button type="button" data-pw="' + id + '" aria-label="Show password" aria-pressed="false">Show</button></span></label>';
  }
  function emailField() { return '<label class="fl">E-mail address<input id="c-email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="name@example.com" value="' + esc(st.em) + '"></label>'; }
  function diagBtn() { return ON ? '<div style="margin-top:12px"><button data-c="diag" class="sm">Test connection</button></div>' : ''; }
  function authForm(ctx) {
    var d = st.busy ? ' disabled' : '', skip = ctx === 'welcome' && !REQUIRE ? '<button data-c="skip">Continue without cloud</button>' : '', row = '<div class="bt" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">', h = '';
    if (st.mode === 'forgot') {
      return '<p class="mu"><b>Forgot your password?</b> Enter your e-mail address. Supabase will send you a link to choose a new password. Your encryption passphrase does not change.</p>' + emailField() +
        row + '<button class="pri" data-c="forgot"' + d + '>' + (st.busy ? 'Sending...' : 'Send reset link') + '</button><button data-c="mode" data-k="login">Back to sign in</button>' + skip + '</div>' + diagBtn() + diagHtml();
    }
    var reg = st.mode === 'register';
    h += '<div class="bt" style="display:flex;gap:8px;margin:4px 0 8px"><button data-c="mode" data-k="login" class="' + (reg ? '' : 'pri') + '">Sign in</button><button data-c="mode" data-k="register" class="' + (reg ? 'pri' : '') + '">Create account</button></div>';
    h += '<p class="mu">' + (reg ? 'Create your account with your <b>e-mail address</b> and a password (at least 8 characters). Your finance data is stored per account and nobody else can open it.' : 'Sign in with your e-mail address and password to open your finances and to back up and restore them on any device.') + '</p>';
    h += emailField() + pwField('c-pw', 'Password', reg ? 'new-password' : 'current-password');
    if (reg) h += pwField('c-pw2', 'Confirm password', 'new-password');
    h += row + (reg ? '<button class="pri" data-c="register"' + d + '>' + (st.busy ? 'Creating account...' : 'Create account') + '</button>' : '<button class="pri" data-c="login"' + d + '>' + (st.busy ? 'Signing in...' : 'Sign in') + '</button><button data-c="mode" data-k="forgot">Forgot password?</button>') + skip + '</div>';
    if (st.confirmFor) h += '<div class="bt" style="margin-top:10px"><button data-c="resend"' + d + '>Resend confirmation e-mail</button></div>';
    return h + diagBtn() + diagHtml();
  }
  function resetForm() {
    return '<p class="mu"><b>Choose a new password.</b> At least 8 characters.</p>' + pwField('c-npw', 'New password', 'new-password') + pwField('c-npw2', 'Confirm new password', 'new-password') +
      '<div class="bt" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="pri" data-c="setpw"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? 'Saving...' : 'Save new password') + '</button><button data-c="mode" data-k="login">Cancel</button></div>';
  }
  function passphraseForm(inCard) {
    var make = st.step === 'create';
    return '<p class="mu">' + (make ? 'Create an encryption passphrase. Your data is encrypted on this device before it is sent to the cloud. <b>If you lose this passphrase nobody can recover the cloud data.</b>' : 'Enter your encryption passphrase to unlock and restore your cloud data.') + '</p><label class="fl">Encryption passphrase<input id="c-pass" type="password" autocomplete="off"></label>' + (make ? '<label class="fl">Repeat passphrase<input id="c-pass2" type="password" autocomplete="off"></label>' : '') +
      '<div class="bt" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="pri" data-c="unlock"' + (st.busy ? ' disabled' : '') + '>' + (make ? 'Create and continue' : (inCard ? 'Unlock' : 'Unlock and restore')) + '</button><button data-c="logout">Sign out</button>' + (!REQUIRE && !inCard ? '<button data-c="skip">Continue without cloud</button>' : '') + '</div>';
  }
  function foreignHtml() {
    return '<p class="mu"><b>This device holds finance data from a different account.</b> To keep each account\'s data private, it will not be uploaded to or mixed with <b>' + esc(who()) + '</b>. Download a backup of it first if you still need it, then erase it from this device to continue. Your cloud data is not affected.</p>' +
      '<div class="bt" style="display:flex;gap:8px;flex-wrap:wrap"><button data-x="bakdl">Download backup of this device\'s data</button></div>' +
      '<label class="fl" style="margin-top:12px">Type ERASE to confirm<input id="c-erase" type="text" autocomplete="off" autocapitalize="characters"></label>' +
      '<div class="bt" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="dg" data-c="erase"' + (st.busy ? ' disabled' : '') + '>Erase this device\'s data and continue</button><button class="pri" data-c="logout">Sign out</button></div>';
  }
  function lockHtml() {
    var kind = gateKind(), h = '<div class="card" style="margin-top:8vh"><h2>' + (kind === 'welcome' ? 'Welcome to Personal Finance Tracker' : kind === 'reset' ? 'Reset your password' : kind === 'setup' ? 'Setup needed' : kind === 'foreign' ? 'Different account' : kind === 'checking' ? 'Personal Finance Tracker' : kind === 'passphrase' ? 'One more step' : 'Sign in to Personal Finance Tracker') + '</h2>';
    if (st.err) h += '<div class="msg bad" role="alert">' + esc(st.err) + '</div>';
    if (st.info) h += '<div class="msg" role="status">' + esc(st.info) + '</div>';
    if (kind === 'setup') {
      h += '<p class="mu">Sign-in is required to open this app, but no Supabase project is connected. Set <b>SUPABASE_URL</b> and <b>SUPABASE_ANON_KEY</b> as described in SUPABASE_SETUP.md, or connect your project below (public values only).</p>' + cfgForm();
    } else if (kind === 'reset') h += resetForm();
    else if (kind === 'checking') h += '<p class="mu">Checking your session...</p>';
    else if (kind === 'passphrase') h += passphraseForm(false);
    else if (kind === 'foreign') h += foreignHtml();
    else if (kind === 'welcome' && st.sess) h += st.step !== 'ready' ? passphraseForm(false) : '<p class="mu">' + esc(st.syncMsg || 'Restoring your data...') + '</p><div class="bt" style="margin-top:12px"><button data-c="skip">Continue</button></div>';   /* optional-login mode only */
    else h += authForm('welcome');
    return h + '</div>';
  }
  /* shown on every tab: things the owner must see even outside Settings */
  function banner() {
    if (st.guard) return '<div class="msg bad" role="alert"><b>Cloud sync paused.</b> ' + st.guard.n + ' cloud records are missing on this device and would be deleted from the cloud. Nothing has been deleted.<div class="bt" style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="pri" data-c="keepcloud">Keep the cloud copy (bring them back)</button><button data-c="allowdel">Delete them from the cloud too</button></div></div>';
    if (ON && st.sess && !st.key) return '<div class="msg warn">Cloud backup is signed in but locked. <button data-a="tab" data-k="set">Enter your passphrase</button></div>';
    try { if (!REQUIRE && !ON && !ls('pft_welcome_done') && K.isPristine(S)) return '<div class="msg"><b>New phone?</b> Restore your data from your cloud backup (Settings &gt; Cloud backup) or from a backup file (Settings &gt; Restore). <button data-a="tab" data-k="set">Open Settings</button> <button data-c="skip">Hide</button></div>'; } catch (e) {}
    return '';
  }
  function ago(t) { if (!t) return 'never'; var m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(t).toLocaleDateString(); }
  function cfgForm() {
    return '<p class="mu" style="margin:8px 0">Optional cloud backup with your own free Supabase project. Enter only the <b>public</b> Project URL and the <b>anon / publishable</b> key (Supabase &gt; Project settings &gt; API). The <b>service_role / secret</b> key must never be entered. Your data is encrypted on this device before it is uploaded.</p><label class="fl">Project URL<input id="c-url" type="url" inputmode="url" autocomplete="off" placeholder="https://abcdxyz.supabase.co"></label><label class="fl">Anon / publishable key<input id="c-anon" type="password" autocomplete="off" placeholder="eyJ... or sb_publishable_..."></label>' + (st.cfgErr ? '<div class="msg bad" style="margin-top:8px">' + esc(st.cfgErr) + '</div>' : '') + '<div class="bt" style="margin-top:10px"><button class="pri" data-c="cfgsave">Connect</button></div>';
  }
  function card() {
    var nocrypto = !(window.crypto && window.crypto.subtle) ? '<div class="msg bad" role="alert"><b>Cloud backup cannot run on this page.</b> The browser does not offer encryption (Web Crypto) here, which happens when a page is not served over https or localhost. Open the app from your https address instead. Your data is not sent anywhere.</div>' : '';
    if (!ON) return '<div class="card"><h2>Cloud backup and sync</h2>' + nocrypto + '<div class="row" style="border:0;padding:0"><div class="g"><b>' + (PS && PS.P.mode === 'none' ? 'Not stored on this device' : 'Local only') + '</b><div class="mu">' + (PS && PS.P.mode === 'none' ? 'This browser gives the app no storage, so nothing stays on this phone. Cloud backup is the way to keep your data: sign in whenever you open the app and it is restored.' : 'Your data is saved on this device (IndexedDB) and works fully offline.') + '</div></div></div><div class="msg warn" style="margin-top:10px"><b>Cloud backup: NOT CONFIGURED.</b> No Supabase project is connected, so nothing is uploaded and there is no cloud copy. Your data exists only on this device: use Manual Backup regularly.</div>' + cfgForm() + '</div>';
    var cf = []; try { cf = JSON.parse(ls('pft_conflicts') || '[]'); } catch (e) {}
    var s = status(), h = '<div class="card" id="cloud-card"><h2>Cloud backup and sync</h2>';
    if (!st.sess) {
      if (st.err) h += '<div class="msg bad">' + esc(st.err) + '</div>';
      if (st.info) h += '<div class="msg">' + esc(st.info) + '</div>';
      h += authForm('settings');
      return h + (SRC === 'app' ? '<div class="bt" style="margin-top:10px"><button data-c="cfgclear">Disconnect this project</button></div>' : '') + '</div>';
    }
    if (!st.key) {
      var make = st.step === 'create';
      h += '<p class="mu"><b>' + esc(who()) + '</b> is signed in. ' + (make ? 'Create an encryption passphrase. <b>If you lose it nobody can recover the cloud data.</b>' : 'Enter your encryption passphrase to unlock your cloud data on this device.') + '</p>' + (st.err ? '<div class="msg bad">' + esc(st.err) + '</div>' : '') + '<label class="fl">Encryption passphrase<input id="c-pass" type="password" autocomplete="off"></label>' + (make ? '<label class="fl">Repeat passphrase<input id="c-pass2" type="password" autocomplete="off"></label>' : '') + '<div class="bt" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="pri" data-c="unlock"' + (st.busy ? ' disabled' : '') + '>' + (make ? 'Create and continue' : 'Unlock') + '</button><button data-c="logout">Sign out</button></div></div>';
      return h;
    }
    h += '<div class="row" style="border:0;padding:0"><div class="g"><b>' + esc(who()) + '</b><div class="mu"><span class="chip ' + s.cls + '" style="pointer-events:none"><i></i>' + esc(s.label) + '</span> ' + (st.last ? 'Last synced ' + ago(st.last) : 'Not synced yet') + '</div></div><button class="pri" data-c="sync"' + (st.busy ? ' disabled' : '') + '>' + (s.k === 'failed' ? 'Retry now' : 'Sync now') + '</button></div>';
    if (st.syncMsg) h += '<p class="mu" style="margin:8px 0 0">' + esc(st.syncMsg) + '</p>';
    if (st.guard) h += '<div class="msg bad" style="margin-top:10px"><b>Review needed.</b> ' + st.guard.n + ' cloud records are not on this device.<div class="bt" style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="pri" data-c="keepcloud">Keep the cloud copy (bring them back)</button><button class="dg" data-c="allowdel">Delete them from the cloud too</button></div></div>';
    h += '<p class="mu" style="margin:8px 0 0">Everything is encrypted in this browser before upload; the server only stores ciphertext. Changes are saved automatically on this device and synced to the cloud shortly after each save when this app is open and online. If no changes are made, a 7-day background check still runs. You can also sync now at any time.</p>';
    h += '<div class="bt" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button data-c="bak">Back up to cloud now</button><button data-c="baklist">Backup history</button><button data-c="pwmail">Change password by e-mail</button><button data-c="logout">Sign out</button></div>';
    if (st.backups) h += '<div style="margin-top:10px">' + (st.backups.length ? st.backups.map(function (b) { return '<div class="row"><div class="g">' + esc(new Date(+String(b.rec_id).slice(2)).toLocaleString()) + '</div><button data-c="prev" data-k="' + esc(b.rec_id) + '">Review and restore</button></div>'; }).join('') : '<p class="mu">No cloud backups yet.</p>') + '</div>';
    if (cf.length) h += '<p class="mu" style="margin:10px 0 0">' + cf.length + ' sync clash(es) were settled without losing data (settings are merged; for a record edited on two devices the newer edit is kept and the older version is saved on this device). <button data-c="lostdl">Download replaced versions</button></p>';
    return h + '</div>';
  }

  function afterAuthUi() { if (!REQUIRE) return; try { ui.tab = 'home'; ui.msg = ''; } catch (e) {} }   /* mandatory mode: land on the dashboard after sign-in and on a clean screen after sign-out */
  async function act(a, k) {
    try {
      if (a === 'login') {
        var em = (($('#c-email') || {}).value || '').trim(), pw = ($('#c-pw') || {}).value || '';   /* read BEFORE re-rendering */
        st.em = em; st.err = ''; st.info = ''; st.busy = true; rerender();
        try { await signIn(em, pw); st.em = ''; st.mode = 'login'; afterAuthUi(); await afterLogin(); } finally { st.busy = false; }
      } else if (a === 'register') {
        var rm = (($('#c-email') || {}).value || '').trim(), rp = ($('#c-pw') || {}).value || '', rp2 = ($('#c-pw2') || {}).value || '';
        st.em = rm; st.err = ''; st.info = ''; st.busy = true; rerender();
        try {
          var res = await signUp(rm, rp, rp2);
          if (res === 'confirm') { st.mode = 'login'; st.info = 'Account created. We sent a confirmation e-mail to ' + K.normEmail(rm) + '. Open the link in it, then sign in here. (Check your spam folder if it does not arrive.)'; }
          else { st.em = ''; st.mode = 'login'; afterAuthUi(); await afterLogin(); }
        } finally { st.busy = false; }
      } else if (a === 'forgot') {
        var fe = (($('#c-email') || {}).value || '').trim(); st.em = fe; st.err = ''; st.info = ''; st.busy = true; rerender();
        try { var sent = await forgotPassword(fe); st.mode = 'login'; st.info = 'If an account exists for ' + sent + ', a password reset e-mail is on its way. Open the link in it to choose a new password. (Check your spam folder.)'; } finally { st.busy = false; }
      } else if (a === 'setpw') {
        var n1 = ($('#c-npw') || {}).value || '', n2 = ($('#c-npw2') || {}).value || ''; st.err = ''; st.busy = true; rerender();
        try { await setNewPassword(n1, n2); st.mode = 'login'; st.info = 'Your password was changed. Sign in with your new password.'; } finally { st.busy = false; }
      } else if (a === 'resend') {
        st.err = ''; st.busy = true; rerender();
        try { var re = (($('#c-email') || {}).value || '').trim(); await resendConfirm(re || st.confirmFor); st.info = 'Confirmation e-mail sent again. Check your inbox and spam folder.'; } finally { st.busy = false; }
      } else if (a === 'pwmail') {
        st.syncMsg = ''; var me = who(); if (!me) throw new Error('Sign in first.'); await forgotPassword(me); st.syncMsg = 'A password reset e-mail was sent to ' + me + '.';
      } else if (a === 'diag') {
        st.err = ''; st.diag = [{ lvl: 'info', t: 'Checking... (up to ' + Math.round(timeoutMs() / 1000) + ' s)' }]; rerender(); st.diag = await diagnose();
      } else if (a === 'mode') {
        var ev = $('#c-email'); if (ev) st.em = ev.value; st.diag = null; st.mode = k === 'register' || k === 'forgot' ? k : 'login'; st.err = ''; st.info = ''; if (st.mode !== 'login') st.confirmFor = '';
        if (k === 'login' && st.rec) { st.rec = null; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
      } else if (a === 'unlock') {
        var p1 = ($('#c-pass') || {}).value || '', p2 = $('#c-pass2'), p2v = p2 ? p2.value : null;   /* read BEFORE re-rendering */
        st.err = ''; st.busy = true; rerender();
        try {
          if (st.step === 'create' && p2v !== p1) throw new Error('The two passphrases do not match.');
          var make = st.step === 'create', fresh = false; try { fresh = K.isPristine(S); } catch (x) {}
          await unlockWith(p1, make); st.step = 'ready'; st.busy = false; if (!make && fresh) await syncNow(true); else setTimeout(autoSyncIfDue, 1200);   /* the button on a new device says "Unlock and restore" */
        } finally { st.busy = false; }
      } else if (a === 'logout') { await signOut(); st.err = ''; st.sync = 'idle'; st.ss = null; st.mode = 'login'; st.em = ''; st.info = 'You have been signed out.'; afterAuthUi(); try { ls('pft_welcome_done', '1'); } catch (e) {} }
      else if (a === 'erase') {
        if ((($('#c-erase') || {}).value || '').trim() !== 'ERASE') throw new Error('Type ERASE (capital letters) to confirm.');
        st.busy = true; rerender();
        try {
          S = DEF(); norm(); if (!(await persist())) throw new Error('Could not erase the data on this device. Nothing was changed on the server.');
          st.ss = null; ls('pft_conflicts', null); ls('pft_owner_uid', st.sess.uid); st.foreign = false; st.err = ''; afterAuthUi(); await afterLogin();
        } finally { st.busy = false; }
      }
      else if (a === 'skip') { if (!REQUIRE) ls('pft_welcome_done', '1'); }
      else if (a === 'chipgo') { try { ui.tab = 'set'; } catch (e) {} }
      else if (a === 'cfgsave') {
        var u = (($('#c-url') || {}).value || '').trim(), an = (($('#c-anon') || {}).value || '').trim(), er = checkCfg(u, an);
        if (er) { st.cfgErr = er; } else { st.cfgErr = ''; ls('pft_cfg', JSON.stringify({ url: u.replace(/\/+$/, ''), anon: an })); applyCfg(); st.info = 'Connected to your Supabase project. Sign in below.'; }
      } else if (a === 'cfgclear') { await signOut(); ls('pft_cfg', null); applyCfg(); st.sync = 'idle'; }
      else if (a === 'sync') { if (!g.confirm('Sync now? This uploads your saved data to the cloud and merges cloud changes into what is on screen. Records can be updated or removed to match the other device.')) return; await syncNow(true); return; }
      else if (a === 'allowdel') { st.allowDel = true; await syncNow(true); return; }
      else if (a === 'keepcloud') { var ss = await getSS(); (st.guard && st.guard.keys || []).forEach(function (kk) { delete ss.synced[kk]; }); await putSS(ss); st.guard = null; await syncNow(true); return; }
      else if (a === 'lostdl') {
        var out = {}; try { var keys = await PS.kvKeys(); for (var i = 0; i < keys.length; i++) if (String(keys[i]).indexOf('lost:') === 0) out[keys[i]] = await PS.kvGet(keys[i]); } catch (e) {}
        dl('Finance-Tracker-replaced-versions-' + new Date().toISOString().slice(0, 10) + '.json', 'application/json', JSON.stringify(out, null, 1));
      }
      else if (a === 'bak') { await backupNow('manual'); st.syncMsg = 'Backup saved to the cloud.'; try { toast('Cloud backup successful'); } catch (x) {} await listBackups(); }
      else if (a === 'baklist') { await listBackups(); }
      else if (a === 'prev') { await previewBackup(k); }
    } catch (e) {
      if (e && e.pftNet) st.err = e.message;   /* a real network / browser-level failure: message already explains it and carries the technical detail */
      else if (e && (e.name === 'TypeError' || e.name === 'ReferenceError' || e.name === 'RangeError')) { st.err = 'Unexpected error inside the app (' + e.name + ': ' + e.message + '). This is not a network problem. Please report this text.'; try { console.error('[PFT]', e); } catch (x) {} }
      else st.err = String(e && e.message || e);
      if (st.sess && st.key && gateKind() === '') { st.syncMsg = st.err; st.err = ''; }
    }
    rerender();
  }
  /* Data on this device belongs to ONE account. A different account signing in here must never receive (upload) or be mixed with it. */
  function ownerCheck() {
    if (!st.sess) return;
    var owner = ls('pft_owner_uid'), uid = st.sess.uid, pristine = true; try { pristine = K.isPristine(S); } catch (e) {}
    if (!owner || owner === uid || pristine) { ls('pft_owner_uid', uid); st.foreign = false; } else st.foreign = true;
  }
  async function afterLogin() {
    ownerCheck(); if (st.foreign) return;
    if (await loadKey()) { st.step = 'ready'; return; }
    st.keyinfo = await fetchKeyinfo(); st.step = st.keyinfo ? 'unlock' : 'create';
  }

  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-c]'); if (b && !b.disabled) act(b.dataset.c, b.dataset.k); });
  document.addEventListener('keydown', function (e) {
    var id = e.target && e.target.id;
    if (e.key !== 'Enter' || !e.target.closest || !e.target.closest('.card') || !/^c-(email|pw|pw2|npw|npw2|pass|pass2|erase)$/.test(id || '') || st.busy) return;
    act(!st.sess ? (st.mode === 'reset' ? 'setpw' : st.mode === 'register' ? 'register' : st.mode === 'forgot' ? 'forgot' : 'login') : id === 'c-erase' ? 'erase' : 'unlock');
  });
  /* Show / Hide password: pure DOM toggle, so nothing typed is lost */
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-pw]'); if (!b) return;
    var i = document.getElementById(b.dataset.pw); if (!i) return;
    var show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', show ? 'true' : 'false'); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  g.addEventListener('online', function () { if (st.sync === 'offline') { st.sync = 'idle'; st.syncMsg = 'Back online. Checking for changes to sync…'; rerender(); } setTimeout(autoSyncIfDue, 1200); });
  g.addEventListener('offline', function () { if (ok_()) { st.sync = 'offline'; rerender(); } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) autoSyncIfDue(); });
  autoSyncTimer = setInterval(autoSyncIfDue, 15 * 60 * 1000);
  g.addEventListener('hashchange', function () { readHash(); rerender(); });   /* an e-mail link opened in a tab that already has the app */
  loadSess(); readHash();
  if (ON && st.sess && REQUIRE) st.checked = false;   /* the stored session is verified in init() before the app is shown */
  g.PFTCloud = {
    on: ON, required: REQUIRE, diagnose: diagnose,
    gate: function () { return !!gateKind(); }, gateKind: gateKind,
    normEmail: K.normEmail,
    lockHtml: lockHtml, banner: banner, card: function () { return card(); }, chip: chip, refresh: refresh, isSynced: isSynced, afterSave: afterSave, discardPending: discardPending, status: status, syncNow: syncNow, applyCfg: applyCfg,
    _state: function () { return { sync: st.sync, pend: st.pend, step: st.step, last: st.last, retries: st.retries, msg: st.syncMsg, guard: !!st.guard, key: !!st.key, sess: !!st.sess, mode: st.mode, foreign: st.foreign }; },
    init: async function () {
      if (!ON) { st.checked = true; rerender(); return; }
      loadSess();
      try {
        if (st.sess) {
          await verifySession();
          if (st.sess) { try { await afterLogin(); } catch (e) { st.step = 'unlock'; st.err = navigator.onLine ? String(e.message || e) : ''; if (!navigator.onLine) st.sync = 'offline'; } }
        }
      } finally { st.checked = true; rerender(); }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
