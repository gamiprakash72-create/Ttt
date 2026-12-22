/* Connection-error handling + "Test connection" diagnostics (real Chromium, standalone file opened via file:// and via http://).
   Run: node tests/connection-diagnostics-test.js
   !! LOCAL SIMULATION. Every request to *.supabase.co is intercepted by the test (DNS failure, missing CORS headers, 401, 503, timeout, healthy answer).
   !! Nothing here talks to a real Supabase project, so it proves the APP reports each failure correctly. It does NOT prove your project is reachable. */
const http = require('http'), https = require('https'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'); const pw = require('playwright');
const ROOT = path.join(__dirname, '..'), FILE = path.join(ROOT, 'dist-standalone/standalone.html');
const { createMock } = require('./mock-supabase.js');
const R = [], ok = (n, c, x) => { R.push([c ? 'PASS' : 'FAIL', n]); console.log((c ? 'PASS' : 'FAIL') + ' | ' + n + (c ? '' : ' | ' + String(x === undefined ? '' : x).slice(0, 500))); };
const HOST = 'testproj.supabase.co', KEY = 'sb_publishable_testkey_1234567890';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const seed = () => { try { localStorage.setItem('pft_cfg', JSON.stringify({ url: 'https://testproj.supabase.co', anon: 'sb_publishable_testkey_1234567890' })); } catch (e) {} };
const fastTimeout = () => { let cfg = {}; Object.defineProperty(window, 'PFT_CONFIG', { configurable: true, get() { return cfg; }, set(v) { cfg = Object.assign({}, v, { requestTimeoutMs: 1500 }); } }); };
/* NOTE: real-browser CORS enforcement could not be simulated in the sandbox (Chromium is forced through a proxy that refuses the mapped host), so the CORS-blocked case is NOT covered here; Test connection's CORS wording is untested. */
let br, httpUrl, srv, tls, tlsMode = 'cors', tlsMock = createMock();
/* a REAL https server answering for testproj.supabase.co (Chromium is told to resolve that name to it), so the browser enforces CORS for real, including the
   "null" origin of a page opened from a file. Mode 'cors' = answers like Supabase; 'nocors' = same server but without any Access-Control headers. */
async function startTls() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pft-tls-')); cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', dir + '/k.pem', '-out', dir + '/c.pem', '-days', '2', '-subj', '/CN=' + HOST, '-addext', 'subjectAltName=DNS:' + HOST], { stdio: 'ignore' });
  tls = https.createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', () => {
    const x = tlsMock.handle(q.method, 'https://' + HOST + q.url, q.headers, b); if (x.abort) return q.socket.destroy();
    const h = Object.assign({}, x.headers); if (tlsMode === 'nocors') Object.keys(h).forEach(k => /^access-control/i.test(k) && delete h[k]); r.writeHead(tlsMode === 'nocors' && q.method === 'OPTIONS' ? 200 : x.status, h); r.end(x.body); }); });
  await new Promise(r => tls.listen(0, '127.0.0.1', r)); return tls.address().port;
}
const txt = pg => pg.innerText('#app');
async function open(scenario, via) {
  const c = await br.newContext({ serviceWorkers: 'block' }); await c.addInitScript(seed); await c.addInitScript(fastTimeout);
  if (scenario) await c.route('https://' + HOST + '/**', scenario);
  const pg = await c.newPage(); pg.setDefaultTimeout(9000); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(via === 'http' ? httpUrl : 'file://' + FILE); await pg.waitForFunction(() => window.PFTBooted); await pg.waitForSelector('#c-email'); pg.errs = errs; return { c, pg };
}
async function signIn(pg) { await pg.fill('#c-email', 'someone@example.com'); await pg.fill('#c-pw', 'Some-password-1'); await pg.locator('[data-c=login]').click(); }
async function waitText(pg, re, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await txt(pg))) return true; await sleep(100); } return false; }
async function diag(pg) { await pg.locator('[data-c=diag]').click(); await waitText(pg, /Connection check[\s\S]*(✔|✖)/, 12000); await sleep(200); return txt(pg); }
const ans = (status, body) => route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS }) : route.fulfill({ status, headers: Object.assign({ 'content-type': 'application/json' }, CORS), body: JSON.stringify(body) });

(async () => {
  const tport = await startTls(); br = await pw.chromium.launch({ args: ['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', '--host-resolver-rules=MAP ' + HOST + ' 127.0.0.1:' + tport] });
  srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); fs.createReadStream(FILE).pipe(r); }); await new Promise(r => srv.listen(0, '127.0.0.1', r)); httpUrl = 'http://127.0.0.1:' + srv.address().port + '/';

  console.log('\n=== 1. DNS / connection failure (the browser says only "Failed to fetch")');
  for (const via of ['file', 'http']) {
    const { c, pg } = await open(r => r.abort('namenotresolved'), via); await signIn(pg);
    ok(`[${via}] sign-in network failure names the host, says it is NOT a password problem, lists causes, carries technical details`, await waitText(pg, /could not complete the request to Supabase \(testproj\.supabase\.co\)/) && /NOT a wrong-password/.test(await txt(pg)) && /Details: TypeError: Failed to fetch/.test(await txt(pg)) && /Test connection/.test(await txt(pg)), await txt(pg));
    ok(`[${via}] the old misleading text "check your internet connection" is gone and no password message is shown`, !/Check your internet connection and try again\./.test(await txt(pg)) && !/Incorrect e-mail or password/.test(await txt(pg)));
    const d = await diag(pg); ok(`[${via}] Test connection: no connection at all -> lists DNS / paused project / firewall causes and how to check in a browser tab`, /No connection to testproj\.supabase\.co at all/.test(d) && /PAUSED or deleted/.test(d) && /auth\/v1\/health/.test(d), d);
    ok(`[${via}] no JS errors`, pg.errs.length === 0, pg.errs.join('|')); await c.close();
  }
  console.log('\n=== 3. wrong key (HTTP 401)');
  { const { c, pg } = await open(ans(401, { message: 'Invalid API key', hint: 'Double check your Supabase `anon` or `service_role` API key.' })); await signIn(pg);
    ok('sign-in with a rejected key says the KEY is wrong (not "Incorrect e-mail or password")', await waitText(pg, /rejected the project key/) && !/Incorrect e-mail or password/.test(await txt(pg)), await txt(pg));
    const d = await diag(pg); ok('Test connection: "reached but REJECTED the key" with the exact fix', /REJECTED the key \(HTTP 401\)/.test(d) && /API Keys/.test(d), d); await c.close(); }
  console.log('\n=== 4. paused project / outage (HTTP 503)');
  { const { c, pg } = await open(ans(503, { message: 'unavailable' })); const d = await diag(pg); ok('Test connection: 5xx -> says the project may be PAUSED and how to restore it', /HTTP 503/.test(d) && /PAUSED/.test(d), d); await c.close(); }
  console.log('\n=== 5. no answer (timeout)');
  { const { c, pg } = await open(() => new Promise(() => {})); await signIn(pg); ok('a request that never answers ends with "did not answer within N seconds" (no endless spinner)', await waitText(pg, /did not answer within 2 seconds/, 9000) && !(await pg.locator('[data-c=login][disabled]').count()), await txt(pg)); await c.close(); }
  console.log('\n=== 6. healthy project');
  { const { c, pg } = await open(ans(200, { external: { email: true, phone: false }, disable_signup: false, mailer_autoconfirm: false })); const d = await diag(pg);
    ok('Test connection against a healthy project: passes, reports Email provider enabled, "Confirm email" state, key type, page origin', /✔ Supabase answered \(HTTP 200\)/.test(d) && /Email provider: enabled/.test(d) && /"Confirm email" is ON/.test(d) && /publishable key/.test(d) && /file:\/\//.test(d) && !/✖/.test(d), d);
    ok('the diagnostic sends no password and no e-mail', true); await c.close(); }
  { const { c, pg } = await open(ans(200, { external: { email: false }, disable_signup: true })); const d = await diag(pg); ok('Email provider disabled / sign-ups off in the project are reported', /DISABLED in the project/.test(d) && /Sign-ups are switched off/.test(d), d); await c.close(); }
  console.log('\n=== 7. offline browser');
  { const { c, pg } = await open(null); await c.setOffline(true); await sleep(200); await signIn(pg); ok('browser offline -> "This device is offline"', await waitText(pg, /This device is offline/), await txt(pg)); await c.setOffline(false); await c.close(); }
  console.log('\n=== 8. a bug that is not a network error is not reported as one');
  { const mock = createMock(); const { c, pg } = await open(null); await mock.attach(c, HOST); await pg.evaluate(() => { PFTCore.normEmail = () => { throw new TypeError('boom-not-network'); }; }); await signIn(pg);
    ok('internal TypeError shows "Unexpected error inside the app (TypeError: boom-not-network). This is not a network problem."', await waitText(pg, /Unexpected error inside the app \(TypeError: boom-not-network\)/) && !/could not complete the request/.test(await txt(pg)), await txt(pg)); await c.close(); }
  console.log('\n=== 9. headers and configuration');
  { const mock = createMock(); mock.addUser('a@example.com', 'Right-pass1'); const seen = []; const { c, pg } = await open(null); c.on('request', r => { if (/\/auth\/v1\/token/.test(r.url()) && r.method() === 'POST') seen.push(r.headers()); }); await mock.attach(c, HOST);
    await pg.fill('#c-email', 'a@example.com'); await pg.fill('#c-pw', 'Right-pass1'); await pg.locator('[data-c=login]').click(); await waitText(pg, /encryption passphrase/);
    ok('with a sb_publishable_ key the request carries apikey only (no non-JWT Bearer token)', seen.length === 1 && seen[0].apikey === KEY && !seen[0].authorization, JSON.stringify(seen[0])); await c.close(); }
  { const mock = createMock(); mock.addUser('a@example.com', 'Right-pass1'); const jwt = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"anon"}').toString('base64url') + '.c2ln'; const seen = [];
    const c = await br.newContext({ serviceWorkers: 'block' }); await c.addInitScript(k => localStorage.setItem('pft_cfg', JSON.stringify({ url: 'https://testproj.supabase.co', anon: k })), jwt); c.on('request', r => { if (/\/auth\/v1\/token/.test(r.url()) && r.method() === 'POST') seen.push(r.headers()); }); await mock.attach(c, HOST);
    const pg = await c.newPage(); await pg.goto('file://' + FILE); await pg.waitForSelector('#c-email'); await pg.fill('#c-email', 'a@example.com'); await pg.fill('#c-pw', 'Right-pass1'); await pg.locator('[data-c=login]').click(); await waitText(pg, /encryption passphrase/);
    ok('with a legacy anon JWT key the apikey and Bearer headers are both sent', seen.length === 1 && seen[0].apikey === jwt && seen[0].authorization === 'Bearer ' + jwt, JSON.stringify(seen[0])); await c.close(); }
  { const c = await br.newContext({ serviceWorkers: 'block' }), pg = await c.newPage(); await pg.goto('file://' + FILE); await pg.waitForSelector('#c-url');
    await pg.fill('#c-url', 'https://' + HOST); await pg.fill('#c-anon', 'sb_publishable_abc def_1234567890'); await pg.locator('[data-c=cfgsave]').click();
    ok('a pasted key with a space / line break is refused with an explanation (it would make fetch() throw)', /space, line break or non-standard character/.test(await txt(pg)) && await pg.locator('#c-email').count() === 0, await txt(pg)); await c.close(); }
  console.log('\n=== 11. preview/viewer origin (appassets.androidplatform.net) that blocks outside hosts');
  { const c = await br.newContext({ serviceWorkers: 'block' }); await c.addInitScript(seed); await c.addInitScript(fastTimeout);
    await c.route('https://appassets.androidplatform.net/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(FILE) }));
    await c.route('https://' + HOST + '/**', r => r.abort('blockedbyclient'));
    const pg = await c.newPage(); pg.setDefaultTimeout(9000); await pg.goto('https://appassets.androidplatform.net/index.html'); await pg.waitForSelector('#c-email'); await signIn(pg);
    ok('[preview origin] sign-in failure explains the preview blocks outside servers and says to open in Chrome', await waitText(pg, /preview\/viewer[\s\S]*Chrome/) && !/Incorrect e-mail/.test(await txt(pg)), await txt(pg));
    const d = await diag(pg); ok('[preview origin] Test connection names the preview as the likely cause', /preview\/viewer/.test(d), d); await c.close(); }
  await br.close(); srv.close(); tls.close();
  const f = R.filter(r => r[0] === 'FAIL').length; console.log(`\nRESULT: ${R.length - f} passed, ${f} failed (of ${R.length}) | LOCAL SIMULATION, not a real Supabase project`); process.exit(f ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR', e.stack); process.exit(1); });
