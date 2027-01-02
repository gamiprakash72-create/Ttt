/* Browser test for the Bank Statement <-> Notes matching screen (Playwright + Chromium, real clicks and reloads).
   Run: node tests/match-browser-test.js    SHOTS=<folder> also writes screenshots. The cloud config is blanked in the test server only. */
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
require('./no-gate.js'); const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..'), R = [], OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'pft-match-')), SHOTS = process.env.SHOTS;
const ok = (n, c, x = '') => R.push([c ? 'PASS' : 'FAIL', n, c ? '' : String(x).slice(0, 300)]);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const serve = () => new Promise(done => { const srv = http.createServer((q, s) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  if (p === '/config.js') { s.writeHead(200, { 'Content-Type': 'text/javascript' }); return s.end('window.PFT_CONFIG={supabaseUrl:"",supabaseAnonKey:""};'); }
  const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end('nf'); }
  s.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); });
  srv.listen(0, '127.0.0.1', () => done({ srv, url: 'http://127.0.0.1:' + srv.address().port + '/' })); });
const CSV = `Account Number: XXXXXXXX4821
Date,Narration,Reference,Debit,Credit
01/11/2026,SALARY ACME LTD,SAL1101,,85000
03/11/2026,UPI-SWIGGY ORDER,UPI111111111,320,
07/11/2026,UPI-9988776655,UPI222222222,450,
09/11/2026,UPI-BESCOM ELECTRIC,UPI333333333,1200,
12/11/2026,ATM WITHDRAWAL,ATM444444444,2000,
`;
(async () => {
  const br = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] }), { srv, url } = await serve();
  const ctx = await br.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });
  const pg = await ctx.newPage(), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  pg.on('dialog', d => d.accept());
  await pg.goto(url); await pg.waitForSelector('.nav');
  const ev = (f, a) => pg.evaluate(f, a), wait = (ms = 150) => pg.waitForTimeout(ms);
  const tap = async sel => { await pg.locator(sel).first().tap(); await wait(); };
  const counts = () => ev(() => Object.fromEntries([...document.querySelectorAll('.tile')].map(t => [t.dataset.k, +t.querySelector('b').textContent])));
  const C = o => JSON.stringify([o.bank, o.notes, o.matched, o.ubank, o.unotes]);
  const saved = async () => { await pg.waitForFunction(() => !IDB.dirty, null, { timeout: 8000 }); await wait(); };
  const reload = async () => { await pg.reload(); await pg.waitForSelector('.nav'); await wait(300); };
  const openMatch = async () => { await tap('.nav [data-k=verify]'); };
  const noOverflow = async label => { const w = await ev(() => [document.documentElement.scrollWidth, innerWidth]); ok('no sideways scrolling: ' + label, w[0] <= w[1], w); };
  const shot = async (name, full) => { if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: !!full }); };

  await ev(() => { S.accounts.push({ id: 'a1', bank: 'HDFC Bank', holder: 'Test', number: '', last4: '4821', nick: 'Salary' }); render(); });
  await tap('.nav [data-k=tx]'); await tap('.seg [data-k=st]');
  const f = path.join(OUT, 'a.csv'); fs.writeFileSync(f, CSV); await pg.setInputFiles('#file', f); await wait(800);
  await ev(() => { const C = PFTNotesCore, add = (id, date, amount, desc, type, st, mode) => { const e = C.mkEntry({ id, date, amount, desc, type: type || 'expense', mode }); e.st = st || 'draft'; S.notes.entries.push(e); };
    add('salary', '2026-11-01', 85000, 'Salary', 'income');
    add('swiggy', '2026-11-04', 320, 'Swigy dinner');                    /* one day and one letter off: automatic */
    add('grocer', '2026-11-08', 450, 'Vegetables', 'expense', 'approved'); /* APPROVED + only a possible match: the button that used to refuse */
    add('power', '2026-11-09', 1250, 'Electricity');                      /* amount differs: manual */
    add('chai', '2026-11-10', 20, 'Chai', 'expense', 'draft', 'cash');
    save(); render(); });
  await tap('[data-a=msave], [data-x=msave]'); await saved();
  const original = await ev(() => JSON.stringify([S.stmts, S.notes.entries.map(e => [e.id, e.date, e.amount, e.desc, e.type, e.st])]));

  ok('Home shows the matching summary', await ev(() => { ui.tab = 'home'; render(); return /Bank ↔ Notes matching/.test(document.body.innerText); }));
  await shot('1-home-card'); await tap('#home-match [data-n=bm_open]');
  let c = await counts();
  ok('counts: 5 bank, 5 notes, 2 matched, 3 unmatched bank, 2 unmatched notes (+1 pending)', C(c) === '[5,5,2,3,2]', C(c));
  ok('matched pairs show both sources and Confirmed', await ev(() => [...document.querySelectorAll('.card.pair')].every(p => p.querySelector('.src.bank') && p.querySelector('.src.note') && /Confirmed/.test(p.innerText))));
  await noOverflow('matched'); await shot('2-matched', true);
  await tap('[data-n=bm_tab][data-k=pending]');
  ok('Unmatched Notes lists only Notes cards plus the suggestion', await ev(() => /Pending Verification/.test(document.body.innerText) && /Possible match/.test(document.body.innerText)));
  await noOverflow('unmatched notes'); await shot('3-unmatched-notes', true);

  /* confirm on an APPROVED entry, then refresh immediately after the save */
  await tap('[data-n=cf][data-k=grocer]');
  c = await counts(); ok('Yes, confirm: both move to Matched at once', C(c) === '[5,5,3,2,2]', C(c));
  ok('approved entry stays approved, amount unchanged', await ev(() => { const e = S.notes.entries.find(x => x.id === 'grocer'); return e.st === 'approved' && e.amount === 450 && !!e.link; }));
  await saved(); ok('saved on the device without pressing Manual Save', await ev(() => !IDB.dirty));
  await reload(); await openMatch(); c = await counts(); ok('confirmed match survives a page refresh', C(c) === '[5,5,3,2,2]', C(c));

  /* manual match from the Notes side */
  await tap('[data-n=bm_tab][data-k=unotes]'); await tap('[data-n=bm_pick][data-k="n:power"]');
  const bankId = await ev(() => [...document.querySelectorAll('#bm-sel option')].find(o => /BESCOM/.test(o.textContent)).value);
  await tap('[data-n=bm_link]'); ok('confirm with nothing chosen changes nothing and says why', /Choose a transaction first/.test(await ev(() => document.body.innerText)) && (await counts()).matched === 3);
  await tap('[data-n=bm_tab][data-k=unotes]'); await tap('[data-n=bm_pick][data-k="n:power"]'); await pg.selectOption('#bm-sel', bankId); await shot('4-manual-match');
  await tap('[data-n=bm_link]'); await tap('[data-x=askyes]'); c = await counts(); ok('manual match moves both into Matched', C(c) === '[5,5,4,1,1]', C(c));
  await saved();

  /* undo */
  await tap('[data-n=bm_tab][data-k=matched]'); await tap('[data-n=bm_unlink][data-k=power]'); c = await counts();
  ok('Undo match returns both to the unmatched lists', C(c) === '[5,5,3,2,2]', C(c)); await saved();
  await tap('[data-n=bm_unlink][data-k=swiggy]'); await saved(); await reload(); await openMatch(); c = await counts();
  ok('undoing an automatic match stays undone after refresh', C(c) === '[5,5,2,3,3]', C(c));

  /* manual match from the Bank side */
  await tap('[data-n=bm_tab][data-k=ubank]'); await noOverflow('unmatched bank'); await shot('5-unmatched-bank', true);
  const swiggyTx = await ev(() => S.stmts[0].txns[1].id);
  await tap('[data-n=bm_pick][data-k="b:' + swiggyTx + '"]'); await pg.selectOption('#bm-sel', 'swiggy'); await tap('[data-n=bm_link]'); await tap('[data-x=askyes]'); c = await counts();
  ok('manual match from the bank side', C(c) === '[5,5,3,2,2]', C(c));
  await tap('#bm-last [data-n=bm_unlink]'); ok('Undo in the message bar works', (await counts()).matched === 2);
  await tap('[data-n=bm_pick][data-k="b:' + swiggyTx + '"]'); await pg.selectOption('#bm-sel', 'swiggy'); await tap('[data-n=bm_link]'); await tap('[data-x=askyes]'); await saved();
  ok('a matched bank row cannot be given to a second entry', await ev(id => { PFTNotesUI.transactionReconcileView(ui.E); const b = document.createElement('button'); b.dataset.n = 'cf'; b.dataset.k = 'power'; b.dataset.t = id; document.body.appendChild(b); b.click(); b.remove(); return !S.notes.entries.find(e => e.id === 'power').link; }, swiggyTx));

  await openMatch(); await tap('[data-n=bm_tab][data-k=bank]'); ok('all bank list has only Bank Statement cards', await ev(() => document.querySelectorAll('.src.bank').length === 5 && !document.querySelector('.src.note')));
  await tap('[data-n=bm_tab][data-k=notes]'); ok('all notes list has only Notes cards', await ev(() => document.querySelectorAll('.src.note').length === 5 && !document.querySelector('.src.bank')));
  ok('bank data and Notes amounts/dates/status are unchanged, nothing added', await ev(() => JSON.stringify([S.stmts, S.notes.entries.map(e => [e.id, e.date, e.amount, e.desc, e.type, e.st])])) === original);

  /* Add to my Notes: one entry, matched, no duplicate */
  await tap('[data-n=bm_tab][data-k=ubank]'); const before = await ev(() => S.notes.entries.length); await tap('[data-n=addbank]');
  ok('Add to my Notes creates exactly one linked entry', await ev(() => S.notes.entries.length) === before + 1 && (await counts()).matched === 4);

  /* the older Reconcile screen uses the same matches */
  await tap('[data-n=bm_rec]'); ok('Notes → Reconcile opens and still works', /Matched with your bank statement/.test(await ev(() => document.body.innerText)));
  await openMatch(); await ev(() => { S.theme = 'dark'; render(); }); await tap('[data-n=bm_tab][data-k=matched]'); await noOverflow('dark theme'); await shot('6-dark');
  ok('Transactions view switcher is still there (All tab reachable)', await ev(() => { ui.tab = 'tx'; render(); return !!document.querySelector('[data-x=tv][data-k=all]'); }));
  await tap('.nav [data-k=tx]'); ok('All transactions list still works', await ev(() => document.querySelectorAll('#txres .tc').length === 5));
  ok('no console or page errors', !errs.length, errs.join(' | '));

  await br.close(); srv.close();
  R.forEach(r => console.log(r.join(' | '))); const bad = R.filter(r => r[0] === 'FAIL').length;
  console.log(`\n${R.length - bad} passed, ${bad} failed (of ${R.length})`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); R.forEach(r => console.log(r.join(' | '))); process.exit(3); });
