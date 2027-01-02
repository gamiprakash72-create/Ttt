/* Bank Statement <-> Notes matching: the rules behind the Matched / Unmatched Bank / Unmatched Notes lists. */
const test = require('node:test'), assert = require('node:assert');
const C = require('../js/notes-core.js');
let n = 0;
const E = (o = {}) => Object.assign({ id: 'n' + (++n), date: '2026-11-03', type: 'expense', amount: 320, desc: 'Swiggy', mode: 'bank', st: 'draft' }, o);
const B = (o = {}) => Object.assign({ id: 'b' + (++n), date: '2026-11-03', debit: 320, credit: 0, desc: 'UPI-SWIGGY ORDER', ref: '' }, o);
const run = (notes, bank, opt) => C.matchViews(C.reconcile(notes.filter(e => e.st !== 'rejected'), bank, opt, [], {}), bank, notes);
const balanced = (V, notes, bank) => { assert.strictEqual(V.matched.length + V.unNotes.length, notes.length); assert.strictEqual(V.matched.length + V.unBank.length, bank.length); };

test('amount, date and party name: a minor date and spelling difference still matches', () => {
  const notes = [E({ desc: 'Swigy' })], bank = [B({ date: '2026-11-04' })], V = run(notes, bank);
  assert.strictEqual(V.matched.length, 1); balanced(V, notes, bank);
});
test('party name given to a bank row counts as description', () => {
  const V = run([E({ desc: 'Ramesh milk' })], [B({ date: '2026-11-04', desc: 'UPI/99887766', party: 'Ramesh' })]);
  assert.strictEqual(V.matched.length, 1);
});
test('a weak candidate stays in BOTH unmatched lists and is offered as a suggestion', () => {
  const notes = [E({ desc: 'Lunch' })], bank = [B({ date: '2026-11-05', desc: 'UPI-XYZ' })], V = run(notes, bank);
  assert.strictEqual(V.matched.length, 0); assert.strictEqual(V.unNotes[0].cand[0].id, bank[0].id); assert.strictEqual(V.suggest[bank[0].id][0].id, notes[0].id); balanced(V, notes, bank);
});
test('one bank row is never used twice, also across a month boundary', () => {
  const notes = [E({ date: '2026-10-31' }), E({ date: '2026-11-01' })], bank = [B({ date: '2026-11-01' })], V = run(notes, bank);
  assert.strictEqual(V.matched.length, 1); balanced(V, notes, bank);
});
test('a payment repeated every day is matched day by day without asking', () => {
  const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04'], notes = days.map(d => E({ date: d, amount: 20, desc: 'Chai' })), bank = days.map(d => B({ date: d, debit: 20, desc: 'UPI-CHAI' }));
  const V = run(notes, bank); assert.strictEqual(V.matched.length, 4); V.matched.forEach(p => assert.strictEqual(p.e.date, p.b.date));
});
test('two saved links to the same bank row: only one counts', () => {
  const bank = [B({ id: 'same' })], notes = [E({ link: { tx: 'same' } }), E({ link: { tx: 'same' }, st: 'approved' })], V = run(notes, bank);
  assert.strictEqual(V.matched.length, 1); balanced(V, notes, bank);
});
test('cash entries are not matched automatically but can be linked by hand', () => {
  assert.strictEqual(run([E({ mode: 'cash' })], [B()]).matched.length, 0);
  assert.strictEqual(run([E({ mode: 'cash', link: { tx: 'c1' } })], [B({ id: 'c1' })]).matched.length, 1);
});
test('a saved manual match wins over amount and date differences', () => {
  const V = run([E({ amount: 100, date: '2026-01-01', link: { tx: 'm1' } })], [B({ id: 'm1' })]);
  assert.strictEqual(V.matched[0].how, 'you');
});
test('an undone pair is not matched again', () => {
  const V = run([E({ no: ['u1'] })], [B({ id: 'u1' })]);
  assert.strictEqual(V.matched.length, 0); assert.strictEqual(V.unNotes[0].cand.length, 0);
});
test('rejected entries and entries whose saved bank row is gone stay listed as unmatched', () => {
  const notes = [E({ st: 'rejected' }), E({ st: 'approved', amount: 999, link: { tx: 'gone', bank: 999 } })], bank = [B()], V = run(notes, bank);
  assert.strictEqual(V.unNotes.length, 2); balanced(V, notes, bank);
});
test('forMonth cuts one month out of the all-month result', () => {
  const R = C.reconcile([E({ date: '2026-10-05' }), E()], [B({ date: '2026-10-05' }), B()], {}, [], {});
  const M = C.forMonth(R, '2026-11'); assert.strictEqual(M.rows.length, 1); assert.strictEqual(M.sum.matched, 1);
});
test('large data: 4000 entries against 4000 bank rows stays quick', () => {
  const notes = [], bank = [];
  for (let i = 0; i < 4000; i++) { const d = new Date(Date.UTC(2025, 0, 1 + (i % 700))).toISOString().slice(0, 10); notes.push(E({ date: d, amount: 10 + i, desc: 'Shop' })); bank.push(B({ date: d, debit: 10 + i, desc: 'SHOP ' + i })); }
  const t = Date.now(), V = run(notes, bank); assert.strictEqual(V.matched.length, 4000); assert.ok(Date.now() - t < 4000, 'took ' + (Date.now() - t) + ' ms');
});
