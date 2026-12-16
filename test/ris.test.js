'use strict';
// RIS posting, balances, RSMI, stock cards and the records loader.   Run:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ims-')), 't.db');
const { db } = require('../lib/db');
const S = require('../lib/services'), R = require('../lib/ris'), F = require('../lib/official-forms'), I = require('../lib/importer');

const mk = (name, stock_no, quantity, unit = 'pc', unit_cost = 0) => S.createItem({ name, stock_no, quantity, unit, unit_cost, category: 'Office Supplies', date_acquired: '2026-01-05', condition: 'Good', reorder_level: 0 });
const qty = (it) => S.getItem(it.id).quantity;
const line = (it, req, iss = req, more = {}) => ({ item_id: it.id, qty_requested: req, qty_issued: iss, ...more });
const slip = (ris_no, lines, more = {}) => ({ ris_no, ris_date: '2026-03-10', office: 'LTID', lines, ...more });
const fields = (fn) => { try { fn(); } catch (e) { return e.fields || { message: e.message }; } assert.fail('should have been refused'); };

const paper = mk('Bond Paper A4', '156', 100, 'ream', 200), pen = mk('Sign Pen Blue', '87C', 10), ink = mk('Ink', '190', 0), stamp = mk('Stamps 5', 'S-03', 50, 'pc', 5);
let first;

test('a RIS deducts stock, sets Yes/No and numbers itself', () => {
  assert.equal(R.nextNumber('2026-03-10'), '26-03-01');
  first = R.save(slip('26-03-01', [line(paper, 20), line(pen, 4), line(ink, 3, 0), { description: 'Arrow flag', unit: 'pad', qty_requested: 3, qty_issued: 0 }, line(stamp, 10)])).ris;
  assert.deepEqual([qty(paper), qty(pen), qty(stamp)], [80, 6, 40]);
  assert.deepEqual(first.lines.map((l) => l.available), [1, 1, 0, 0, 1]);
  assert.equal(R.nextNumber('2026-03-10'), '26-03-02');
});
test('stock never goes below zero', () => {
  assert.match(fields(() => R.save(slip('26-03-02', [line(ink, 3)]))).line_0_qty_issued, /None in stock/);
  assert.match(fields(() => R.save(slip('26-03-02', [line(pen, 4), line(pen, 4)]))).line_1_qty_issued, /Only 2 pc/);
  assert.match(fields(() => R.save(slip('26-03-02', [{ description: 'Unknown', qty_requested: 1, qty_issued: 1 }]))).line_0_qty_issued, /Not in the inventory/);
  assert.equal(qty(pen), 6);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ris').get().n, 1, 'a refused slip leaves nothing behind');
});
test('duplicate numbers and empty slips are refused', () => {
  assert.ok(fields(() => R.save(slip('26-03-01', [line(pen, 1)]))).ris_no);
  assert.ok(fields(() => R.save(slip('26-03-09', []))).lines);
});
test('direct issuance stays on the slip but out of stock and the RSMI', () => {
  R.save(slip('26-03-02', [line(pen, 1), { description: 'Brother ink', unit: 'cart', qty_requested: 2, qty_issued: 2, direct: true }]));
  const d = F.rsmi('2026-03');
  assert.equal(d.direct, 1);
  assert.ok(!d.rows.some((r) => r.description === 'Brother ink'));
});
test('editing keeps the card in order and recomputes later balances', () => {
  R.save({ ...slip('26-03-01', [{ ...line(paper, 25), id: first.lines[0].id }, line(stamp, 10)]) }, first.id);
  assert.deepEqual([qty(paper), qty(pen), qty(stamp)], [75, 9, 40]);
  for (const it of [paper, pen, stamp]) {
    let bal = 0;
    for (const t of db.prepare('SELECT * FROM transactions WHERE item_id = ? ORDER BY id').all(it.id)) { assert.equal(t.qty_before, bal); bal += t.qty_change; assert.equal(t.qty_after, bal); }
    assert.equal(bal, qty(it));
  }
});
test('an edit that would break a later balance is refused', () => {
  const a = R.save(slip('26-03-03', [line(pen, 2)])).ris;
  R.save(slip('26-03-04', [line(pen, 7)]));
  assert.equal(qty(pen), 0);
  assert.ok(fields(() => R.save({ ...slip('26-03-03', [{ ...line(pen, 3), id: a.lines[0].id }]) }, a.id)));
  assert.equal(qty(pen), 0);
});
test('RSMI recapitulation totals match its lines', () => {
  const d = F.rsmi('2026-03');
  assert.equal(d.recap.reduce((s, g) => s + g.qty, 0), d.rows.reduce((s, r) => s + r.qty, 0));
  assert.equal(d.total, 25 * 200 + 10 * 5); assert.equal(d.stamps, 50); assert.equal(d.supplies, 5000);
});
test('stock card starts with the beginning balance and ends at the quantity on hand', () => {
  const c = F.stockCard(paper.id, '2026');
  assert.equal(c.lines[0].reference, 'Beginning Balance'); assert.equal(c.lines[0].balance, 100); assert.equal(c.lines.at(-1).balance, qty(paper));
  const next = F.stockCard(paper.id, '2027'); assert.deepEqual([next.lines.length, next.lines[0].balance], [1, 75]);
});
test('voiding returns the items', () => {
  const v = db.prepare("SELECT id FROM ris WHERE ris_no = '26-03-04'").get();
  R.voidRis(v.id, { reason: 'test' });
  assert.equal(qty(pen), 7);
  assert.equal(R.nextNumber('2026-03-10'), '26-03-04', 'the number can be used again');
});
test('Excel files are produced', () => {
  for (const b of [F.rsmiBook('2026-03'), F.rsmiBook('2026'), F.cardsBook('2026'), F.cardsBook('2026', pen.id), F.risBook(first.id)]) { assert.equal(b.buf.readUInt32LE(0), 0x04034b50); assert.match(b.name, /\.xlsx$/); }
});
test('the records loader is safe to run twice and links slips to card entries', () => {
  const file = { format: 'dar-ims-import', version: 1, title: 'Sample', as_of: '2026-12-01', settings: { custodian: 'Sample Custodian' },
    items: [{ stock_no: '4', name: 'Ballpen Black', unit: 'pc', category: 'Office Supplies', entries: [['2026-01-05', 'Beginning Balance', 'B', 50, 'STOCKROOM', ''], ['2026-02-02', '26.02.01', 'I', 6, 'COA', '']] }],
    ris: [{ ris_no: '26-02-01', date: '2026-02-02', period: '2026-02', office: 'COA', lines: [['4', 'Ballpen Black', 'pc', 6, 1, 6, 0, ''], ['999', 'Old item', 'pc', 2, 1, 2, 0, '']] }] };
  const r = I.run(file);
  assert.deepEqual([r.items, r.ris, r.unposted], [1, 1, 1]);
  assert.equal(S.listItems({ q: '4', sort: 'stock_no' }).items.find((i) => i.stock_no === '4').quantity, 44);
  assert.equal(F.rsmi('2026-02').units, 8);
  const again = I.run(file); assert.deepEqual([again.items, again.ris], [0, 0]);
  const old = R.getRis(db.prepare("SELECT id FROM ris WHERE ris_no = '26-02-01'").get().id);
  R.save({ ...old, lines: old.lines.map((l) => ({ ...l })) }, old.id);           // saving unchanged must not move stock
  assert.equal(S.listItems({ sort: 'stock_no' }).items.find((i) => i.stock_no === '4').quantity, 44);
  assert.throws(() => I.run({ hello: 1 }), /cannot be used/);
});
