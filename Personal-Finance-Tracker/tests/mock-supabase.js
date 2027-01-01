/* LOCAL MOCK of the parts of Supabase the app uses: GoTrue E-MAIL + PASSWORD (signup, password login, refresh, logout, /user, /recover, /resend, PUT /user)
   and PostgREST table `pft_records` with per-user isolation (user_id = caller).
   !!  This is NOT Supabase.  Passing tests against it prove the app's CLIENT logic only (forms, validation, flows, what is sent, how answers are handled).
   !!  They do NOT prove that a real Supabase project, its RLS policies, its e-mail delivery or its redirect allow-list work. Real-project checks: tests/supabase-live-test.js.
   Modelled: user_already_exists / obfuscated duplicate (empty identities) when "Confirm email" is ON, email_not_confirmed, invalid_credentials, weak_password (<6),
   same_password, recovery e-mails (M.mails) with one-time tokens (M.recoveryToken), recover rate limit, signup_disabled, session revocation on logout,
   upsert on (user_id,kind,rec_id), server-side updated_at, the client_mod stale-write guard (schema trigger), the kind CHECK list, payload size limit, Range paging, fault injection. */
const KINDS = ['account', 'stmt', 'meta', 'keyinfo', 'backup', 'note', 'ntrash'];
function createMock(opts) {
  opts = opts || {};
  const M = { users: {}, tokens: {}, recTokens: {}, revoked: new Set(), signupOpen: true, confirmRequired: false, mails: [], authLog: [], restBodies: [], rows: new Map(), log: [], fail: null, down: false, legacySchema: !!opts.legacySchema, clock: 1000, n: 0, recoverLimit: false, lastRecover: {}, mailBroken: false };
  const em = x => String(x || '').trim().toLowerCase();
  M.addUser = (email, password, confirmed = true) => { const e = em(email), id = 'u-' + (++M.n) + '-' + e.split('@')[0]; M.users[e] = { id, email: e, password, confirmed }; return id; };
  M.confirm = email => { M.users[em(email)].confirmed = true; };
  M.deleteUser = email => { const x = M.users[em(email)]; if (x) { delete M.users[em(email)]; M.revoked.add(x.id); } };
  M.rowsOf = uid => [...M.rows.values()].filter(r => r.user_id === uid);
  M.now = () => Date.now() + (M.skew || 0);
  M.lastMail = (to, type) => [...M.mails].reverse().find(m => m.to === em(to) && (!type || m.type === type));
  /* the one-time token a recovery e-mail link carries: the test opens  <app>#access_token=<token>&type=recovery  exactly like Supabase's redirect does */
  M.recoveryToken = email => { const m = M.lastMail(email, 'recover'); return m ? m.token : null; };
  const tok = u => { const t = 'tok-' + u.id + '-' + (++M.n); M.tokens[t] = u.id; return t; };
  const authUser = h => { const a = (h.authorization || h.Authorization || '').replace(/^Bearer /, ''); return M.tokens[a] || M.recTokens[a] || null; };
  const byId = id => Object.values(M.users).find(z => z.id === id);
  const userOut = x => ({ id: x.id, email: x.email, identities: [{ provider: 'email' }] });
  const J = (status, body, extra) => ({ status, headers: Object.assign({ 'content-type': 'application/json', 'access-control-allow-origin': '*' }, extra || {}), body: JSON.stringify(body) });
  const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  M.handle = function (method, urlStr, headers, bodyText) {
    const u = new URL(urlStr), p = u.pathname; headers = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    M.log.push(method + ' ' + p + u.search.slice(0, 60));
    if (method === 'OPTIONS') return { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: '' };
    if (M.down) return { status: 0, abort: true };
    if (M.fail && M.fail.times > 0 && p.startsWith('/rest/')) { M.fail.times--; return M.fail.kind === 'abort' ? { status: 0, abort: true } : J(M.fail.status || 500, { message: 'injected failure' }); }
    let body = {}; try { body = bodyText ? JSON.parse(bodyText) : {}; } catch (e) {}
    if (p === '/auth/v1/token') {
      const gt = u.searchParams.get('grant_type');
      if (gt === 'password') {
        M.authLog.push({ path: p, body });
        if (body.phone) return J(400, { code: 400, error_code: 'phone_provider_disabled', msg: 'Unsupported phone provider' });
        const x = body.email ? M.users[em(body.email)] : null; if (!x || x.password !== body.password) return J(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        if (!x.confirmed) return J(400, { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        M.revoked.delete(x.id); return J(200, { access_token: tok(x), refresh_token: 'r-' + x.id, expires_in: 3600, user: userOut(x) });
      }
      if (gt === 'refresh_token') { const x = Object.values(M.users).find(z => 'r-' + z.id === body.refresh_token); if (!x || M.revoked.has(x.id)) return J(400, { code: 400, error_code: 'refresh_token_not_found', message: 'bad refresh' }); return J(200, { access_token: tok(x), refresh_token: 'r-' + x.id, expires_in: 3600, user: userOut(x) }); }
    }
    if (p === '/auth/v1/signup') {
      M.authLog.push({ path: p, body, redirect: u.searchParams.get('redirect_to') });
      if (!M.signupOpen) return J(422, { code: 422, error_code: 'signup_disabled', msg: 'Signups not allowed for this instance' });
      if (body.phone) return J(400, { code: 400, error_code: 'phone_provider_disabled', msg: 'Unsupported phone provider' });
      const e = em(body.email); if (!EMAIL.test(e)) return J(422, { code: 422, error_code: 'validation_failed', msg: 'Unable to validate email address: invalid format' });
      if (!body.password || body.password.length < 6) return J(422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
      if (M.users[e]) return M.confirmRequired ? J(200, { id: 'fake-' + (++M.n), email: e, identities: [] }) : J(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
      M.addUser(e, body.password, !M.confirmRequired); const x = M.users[e]; M.log.push('SIGNUP ' + e);
      if (M.confirmRequired) { M.mails.push({ type: 'confirm', to: e, redirect: u.searchParams.get('redirect_to') }); return J(200, userOut(x)); }   /* "Confirm email" ON: no session until the link is opened */
      return J(200, { access_token: tok(x), refresh_token: 'r-' + x.id, expires_in: 3600, user: userOut(x) });
    }
    if (p === '/auth/v1/resend') {
      const e = em(body.email); if (M.users[e] && !M.users[e].confirmed) M.mails.push({ type: 'confirm', to: e, redirect: u.searchParams.get('redirect_to') });
      return J(200, {});
    }
    if (p === '/auth/v1/recover') {
      M.authLog.push({ path: p, body, redirect: u.searchParams.get('redirect_to') });
      const e = em(body.email); if (!EMAIL.test(e)) return J(400, { code: 400, error_code: 'validation_failed', msg: 'Unable to validate email address: invalid format' });
      if (M.mailBroken) return J(500, { code: 500, error_code: 'unexpected_failure', msg: 'Error sending recovery email' });
      if (M.recoverLimit && M.lastRecover[e] && M.now() - M.lastRecover[e] < 60000) return J(429, { code: 429, error_code: 'over_email_send_rate_limit', msg: 'For security purposes, you can only request this after 60 seconds.' });
      M.lastRecover[e] = M.now();
      const x = M.users[e];
      if (x) { const t = 'rec-' + x.id + '-' + (++M.n); M.recTokens[t] = x.id; M.mails.push({ type: 'recover', to: e, token: t, redirect: u.searchParams.get('redirect_to') }); }
      return J(200, {});   /* identical answer for known and unknown addresses */
    }
    if (p === '/auth/v1/user' && method === 'PUT') {
      const uid = authUser(headers), x = uid && byId(uid); if (!x || M.revoked.has(uid)) return J(401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT: token is expired' });
      if (body.password !== undefined) {
        if (String(body.password).length < 6) return J(422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
        if (body.password === x.password) return J(422, { code: 422, error_code: 'same_password', msg: 'New password should be different from the old password.' });
        x.password = body.password; M.log.push('PASSWORD-CHANGED ' + x.email);
      }
      return J(200, userOut(x));
    }
    if (p === '/auth/v1/settings' && method === 'GET') return J(200, { external: { email: true, phone: false }, disable_signup: !M.signupOpen, mailer_autoconfirm: !M.confirmRequired });
    if (p === '/auth/v1/user' && method === 'GET') { const uid = authUser(headers); const x = uid && byId(uid); return x && !M.revoked.has(uid) ? J(200, userOut(x)) : J(401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }); }
    if (p === '/auth/v1/logout') { const uid = authUser(headers); const bt = (headers.authorization || '').replace(/^Bearer /, ''); delete M.recTokens[bt]; delete M.tokens[bt]; /* a logged-out session token is dead for good (GoTrue deletes the session) */ if (uid) M.revoked.add(uid); return { status: 204, headers: { 'access-control-allow-origin': '*' }, body: '' }; }   /* default scope = global: refresh tokens die; the short-lived access token lives until it expires, as in GoTrue */
    if (p === '/rest/v1/pft_records') {
      M.restBodies.push(bodyText || '');
      const uid = authUser(headers); if (!uid) return J(401, { message: 'JWT expired or missing' });
      if (method === 'GET') {
        let rows = M.rowsOf(uid);
        for (const [k, v] of u.searchParams) { const m = /^(eq|neq)\.(.*)$/.exec(v); if (!m || !['kind', 'rec_id'].includes(k)) continue; rows = rows.filter(r => m[1] === 'eq' ? String(r[k]) === m[2] : String(r[k]) !== m[2]); }
        const ord = u.searchParams.get('order') || ''; if (ord.startsWith('updated_at.desc')) rows.sort((a, b) => b.updated_at - a.updated_at); else rows.sort((a, b) => a.updated_at - b.updated_at || (a.rec_id < b.rec_id ? -1 : 1));
        const off = +u.searchParams.get('offset') || 0, lim = u.searchParams.get('limit') ? +u.searchParams.get('limit') : Infinity;
        const rg = /^(\d+)-(\d+)$/.exec(headers.range || ''); let a = off, b = off + lim;
        if (rg) { a = +rg[1]; b = +rg[2] + 1; }
        const sel = (u.searchParams.get('select') || '*').split(',');
        return J(200, rows.slice(a, b).map(r => sel[0] === '*' ? r : Object.fromEntries(sel.map(c => [c, c === 'updated_at' ? new Date(r.updated_at).toISOString() : r[c]]))));
      }
      if (method === 'POST') {
        const list = Array.isArray(body) ? body : [body];
        for (const r of list) {
          if (!KINDS.includes(r.kind)) return J(400, { message: 'new row violates check constraint "pft_records_kind_check"' });
          if (!/^[A-Za-z0-9_:\-]{1,80}$/.test(r.rec_id || '')) return J(400, { message: 'new row violates check constraint (rec_id)' });
          if (String(r.payload || '').length > 12000000) return J(400, { message: 'payload too large' });
          if (M.legacySchema && 'client_mod' in r) return J(400, { code: 'PGRST204', message: "Could not find the 'client_mod' column of 'pft_records' in the schema cache" });
        }
        const accepted = [];
        for (const r of list) {
          const key = uid + '|' + r.kind + '|' + r.rec_id, old = M.rows.get(key);
          if (old && /ignore-duplicates/.test(headers.prefer || '')) { M.log.push('DUP-IGNORED ' + r.kind + '/' + r.rec_id); continue; }
          if (old && !M.legacySchema && r.client_mod != null && old.client_mod != null && r.client_mod < old.client_mod) { M.log.push('STALE-IGNORED ' + r.kind + '/' + r.rec_id); continue; }   /* trigger pft_guard_stale */
          M.rows.set(key, { user_id: uid, kind: r.kind, rec_id: r.rec_id, payload: r.payload, deleted: !!r.deleted, client_mod: r.client_mod == null ? (old ? old.client_mod : null) : r.client_mod, updated_at: ++M.clock }); accepted.push({ user_id: uid, kind: r.kind, rec_id: r.rec_id });
        }
        const wantRep = /return=representation/.test(headers.prefer || '');   /* PostgREST: RETURNING omits rows the stale-guard trigger skipped */
        return { status: 201, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: wantRep ? JSON.stringify(accepted) : '' };
      }
      if (method === 'PATCH') {   /* conditional update: filters kind, rec_id, updated_at (optimistic concurrency) */
        let rows = M.rowsOf(uid);
        for (const [k, v] of u.searchParams) { const mm = /^eq\.(.*)$/.exec(v); if (!mm) continue; if (k === 'updated_at') rows = rows.filter(r => new Date(r.updated_at).toISOString() === mm[1]); else if (['kind', 'rec_id'].includes(k)) rows = rows.filter(r => String(r[k]) === mm[1]); }
        if (M.legacySchema && 'client_mod' in body) return J(400, { code: 'PGRST204', message: "Could not find the 'client_mod' column of 'pft_records' in the schema cache" });
        const out = [];
        rows.forEach(old => { if (body.client_mod != null && old.client_mod != null && body.client_mod < old.client_mod) { M.log.push('STALE-IGNORED ' + old.kind + '/' + old.rec_id); return; } Object.assign(old, { payload: body.payload, deleted: !!body.deleted, client_mod: body.client_mod == null ? old.client_mod : body.client_mod, updated_at: ++M.clock }); out.push({ kind: old.kind, rec_id: old.rec_id }); });
        return J(200, out);
      }
      if (method === 'DELETE') {
        let rows = M.rowsOf(uid);
        for (const [k, v] of u.searchParams) { const m = /^eq\.(.*)$/.exec(v); if (m && ['kind', 'rec_id'].includes(k)) rows = rows.filter(r => String(r[k]) === m[1]); }
        rows.forEach(r => M.rows.delete(r.user_id + '|' + r.kind + '|' + r.rec_id)); return { status: 204, headers: { 'access-control-allow-origin': '*' }, body: '' };
      }
    }
    return J(404, { message: 'not found: ' + p });
  };
  /* attach to a Playwright BrowserContext so https://<project>.supabase.co/* is answered by this mock */
  M.attach = async function (ctx, host) {
    await ctx.route('https://' + host + '/**', async route => {
      const rq = route.request(), r = M.handle(rq.method(), rq.url(), rq.headers(), rq.postData());
      if (r.abort) return route.abort('internetdisconnected');
      return route.fulfill({ status: r.status, headers: r.headers, body: r.body });
    });
  };
  return M;
}
module.exports = { createMock };
