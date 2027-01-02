/* Entry-saving stress test (Playwright + Chromium, local, no Supabase): Notes > Daily income/expense, rapid consecutive adds, approve, reload,
   and storage failure modes. Prints PASS/FAIL. Run: node tests/save-stress-test.js */
const fs = require('fs'), path = require('path');
let pw; try { pw = require('./no-gate.js') && require('playwright'); } catch (e) { console.error('Playwright is not installed.'); process.exit(2); }
const FILE = path.join(__dirname, '..', 'dist-standalone', 'standalone.html'), R = [];
const ok = (n, c, x = '') => { R.push([c ? 'PASS' : 'FAIL', n]); console.log((c ? 'PASS' : 'FAIL') + ' | ' + n + (c ? '' : ' | ' + String(x).slice(0, 500))); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function boot(br, init, url) {
  const c = await br.newContext({ viewport: { width: 393, height: 851 }, serviceWorkers: 'block' }); if (init) await c.addInitScript(init);
  const pg = await c.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.errs = errs;
  await pg.goto(url || 'file://' + FILE); await pg.waitForSelector('.nav'); await sleep(300); return { c, pg };
}
async function addEntry(pg, type, amt, desc) {
  await pg.click('.nav button[data-k="notes"]').catch(() => {}); await sleep(40);
  const t = pg.locator('[data-n="d_type"][data-k="' + type + '"]'); if (await t.count()) await t.click();
  await pg.fill('#de-amt', String(amt)); await pg.fill('#de-desc', desc); await pg.click('[data-n="d_add"]');
}
const state = pg => pg.evaluate(() => ({ n: S.notes.entries.length, sum: S.notes.entries.reduce((a, e) => a + e.amount, 0), mode: IDB.mode, pending: IDB.pending, why: IDB.why, err: IDB.err, ready: IDB.ready, msg: ui.msg || '' }));
(async () => {
  const br = await pw.chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  console.log('=== A. normal browser: 12 consecutive adds, then reload');
  { const { c, pg } = await boot(br); await pg.click('.nav button[data-k="notes"]'); await sleep(100);
    for (let i = 1; i <= 12; i++) await addEntry(pg, i % 2 ? 'income' : 'expense', 100 + i, 'entry ' + i);
    await sleep(800); let s = await state(pg);
    ok('A1 12 entries present, storage mode is IndexedDB, nothing pending/failed', s.n === 12 && s.mode === 'idb' && !s.pending && !s.err, JSON.stringify(s));
    ok('A2 no red save-error banner is visible', !(await pg.locator('.msg.bad').count()), await pg.locator('.msg.bad').first().innerText().catch(() => ''));
    const sum = s.sum; await pg.reload(); await pg.waitForSelector('.nav'); await sleep(500); s = await state(pg);
    ok('A3 after reload all 12 entries and the same amounts are still there', s.n === 12 && s.sum === sum, JSON.stringify(s));
    ok('A4 no JS errors', pg.errs.length === 0, pg.errs.join('|')); await c.close(); }
  console.log('=== B. rapid double-click on Add (repeated submission)');
  { const { c, pg } = await boot(br); await pg.click('.nav button[data-k="notes"]'); await sleep(100);
    await pg.fill('#de-amt', '250'); await pg.fill('#de-desc', 'double tap'); await pg.dblclick('[data-n="d_add"]'); await sleep(600);
    const s = await state(pg); ok('B1 a double tap adds ONE entry or asks before adding the duplicate (never silently two)', s.n === 1 || (s.n === 1 && /identical/.test(await pg.innerText('body'))), JSON.stringify(s)); await c.close(); }
  console.log('=== C. IndexedDB unavailable (private mode / restricted WebView)');
  { const { c, pg } = await boot(br, () => { try { Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }); } catch (e) {} });
    await pg.click('.nav button[data-k="notes"]'); await sleep(100); await addEntry(pg, 'income', 500, 'no idb'); await sleep(3500); const s = await state(pg);
    const body = await pg.innerText('body'); console.log('   mode=' + s.mode + ' pending=' + s.pending + ' n=' + s.n);
    ok('C1 entry kept on screen, and the app tells the truth about storage (never a fake "Saved")', s.n === 1 && (s.mode === 'ls' || /NOT|not saved|no storage|nothing can be saved/i.test(body)), JSON.stringify(s) + body.slice(0, 200));
    await pg.reload(); await pg.waitForSelector('.nav'); await sleep(400); const s2 = await state(pg);
    ok('C2 with localStorage fallback the entry survives reload', s.mode !== 'ls' || s2.n === 1, JSON.stringify(s2)); await c.close(); }
  console.log('=== D. IndexedDB write fails (quota / aborted)');
  { const { c, pg } = await boot(br); await pg.click('.nav button[data-k="notes"]'); await sleep(100);
    await pg.evaluate(() => { const o = IDBObjectStore.prototype.put; window.__fail = true; IDBObjectStore.prototype.put = function () { if (window.__fail) throw new DOMException('quota', 'QuotaExceededError'); return o.apply(this, arguments); }; });
    await addEntry(pg, 'expense', 300, 'fails'); await sleep(3500); let s = await state(pg);
    ok('D1 a failed write is reported (pending + message), the entry stays on screen, nothing silently lost', s.n === 1 && s.pending && !!s.err, JSON.stringify(s));
    await pg.evaluate(() => { window.__fail = false; }); await pg.evaluate(() => X('msave')); await sleep(1500); s = await state(pg);
    ok('D2 after the storage problem is gone, Retry saves it and clears the error', !s.pending && !s.err, JSON.stringify(s));
    await pg.reload(); await pg.waitForSelector('.nav'); await sleep(400); ok('D3 and it survives a reload', (await state(pg)).n === 1); await c.close(); }
  console.log('=== E. offline');
  { const { c, pg } = await boot(br); await c.setOffline(true); await pg.click('.nav button[data-k="notes"]'); await sleep(80); await addEntry(pg, 'income', 700, 'offline add'); await sleep(500);
    const s = await state(pg); ok('E1 adding while offline works and is stored on the device', s.n === 1 && !s.pending && s.mode === 'idb', JSON.stringify(s)); await c.close(); }
  await br.close(); const f = R.filter(r => r[0] === 'FAIL').length; console.log(`\nRESULT: ${R.length - f} passed, ${f} failed (of ${R.length}) | LOCAL, no Supabase`); process.exit(f ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR', e.stack); process.exit(1); });
