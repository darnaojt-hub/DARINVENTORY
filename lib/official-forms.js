'use strict';
/**
 * Official COA forms, in the same layout as the Excel files the GSU used to fill in by hand:
 *   RSMI (Appendix 64) per month or per year, Stock Cards per year, and the RIS slip (Appendix 63).
 */
const { db, today } = require('./db');
const S = require('./services');
const R = require('./ris');
const { Book } = require('./book');
const T = require('./templates/official-forms.json');

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const round2 = (n) => Math.round(n * 100) / 100;
const stockVal = (s) => (/^\d+$/.test(s) ? Number(s) : s || null);      // numbers stay numbers, 87C / PPE-04 stay text
const usDate = (iso) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const badPeriod = () => { throw new S.HttpError(400, 'Choose a valid month.'); };

// ---------------------------------------------------------------- RSMI data
function rsmi(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period || '')) badPeriod();
  const rows = db.prepare(`SELECT r.ris_no, r.id AS ris_id, r.rcc, l.line_no, COALESCE(NULLIF(i.stock_no, ''), l.stock_no) AS stock_no, l.description, l.unit, l.qty_issued AS qty,
      CASE WHEN l.unit_cost > 0 THEN l.unit_cost ELSE COALESCE(i.unit_cost, 0) END AS unit_cost
      FROM ris_lines l JOIN ris r ON r.id = l.ris_id LEFT JOIN items i ON i.id = l.item_id
      WHERE r.period = ? AND r.status = 'ISSUED' AND l.qty_issued > 0 AND l.direct = 0`).all(period);
  rows.sort((a, b) => R.naturalNo(a.ris_no, b.ris_no) || a.ris_id - b.ris_id || a.line_no - b.line_no);
  const recap = new Map();
  for (const r of rows) {
    r.amount = round2(r.qty * r.unit_cost);
    const key = r.stock_no || `?${r.description.toLowerCase()}`;
    const g = recap.get(key) || { stock_no: r.stock_no, description: r.description, qty: 0, amount: 0, costs: new Set() };
    g.qty += r.qty; g.amount = round2(g.amount + r.amount); g.costs.add(r.unit_cost);
    recap.set(key, g);
  }
  const summary = [...recap.values()].map((g) => ({ stock_no: g.stock_no, description: g.description, qty: g.qty, amount: g.amount, mixed: g.costs.size > 1, unit_cost: g.costs.size > 1 ? round2(g.amount / g.qty) : [...g.costs][0] }));
  const [y, m] = period.split('-').map(Number);
  const total = round2(rows.reduce((s, r) => s + r.amount, 0));
  const stamps = round2(summary.filter((g) => /^S-/i.test(g.stock_no)).reduce((s, g) => s + g.amount, 0));
  const direct = db.prepare("SELECT COUNT(*) AS n FROM ris_lines l JOIN ris r ON r.id = l.ris_id WHERE r.period = ? AND r.status = 'ISSUED' AND l.direct = 1 AND l.qty_issued > 0").get(period).n;
  return { period, label: `${MONTHS[m - 1]} ${y}`, rows, recap: summary, units: rows.reduce((s, r) => s + r.qty, 0), total, stamps, supplies: round2(total - stamps),
    slips: new Set(rows.map((r) => r.ris_id)).size, no_stock_no: rows.filter((r) => !r.stock_no).length, direct };
}

const cellsOf = (row, vars = {}) => row.c.map(([st, v]) => {
  const k = typeof v === 'string' && v.match(/^\{\{(\w+)\}\}$/);
  return { s: T.styles[st], v: k ? vars[k[1]] || '' : v ?? null };
});
function block(sh, rows, merges, vars) {
  const r0 = sh.rows.length + 1;
  rows.forEach((r) => sh.row(cellsOf(r, vars), r.h));
  (merges || []).forEach(([c1, o1, c2, o2]) => sh.merge(c1, r0 + o1, c2, r0 + o2));
  return r0;
}
const set = (sh, r, c, v, f) => { const x = sh.rows[r - 1].cells[c - 1]; x.v = v; if (f) x.f = f; };

function rsmiSheet(book, data, st) {
  const t = T.rsmi;
  const [y, m] = data.period.split('-').map(Number);
  const sh = book.sheet(`${MONTHS[m - 1]} ${y}`, { widths: t.widths, repeat: [11, 12], margins: [0.4, 0.4, 0.5, 0.5] });
  const vars = { date: `Date : ${data.label}`, entity: st.entity_name, fund: st.fund_cluster, custodian: st.custodian, accounting_staff: st.accounting_staff };
  block(sh, t.head, t.headMerges, vars);
  const a = 13, n = Math.max(data.rows.length, 5), z = a + n - 1;
  for (let i = 0; i < n; i++) {
    const r = data.rows[i], cs = cellsOf(t.item);
    if (r) { cs[0].v = r.ris_no; cs[1].v = r.rcc || null; cs[2].v = stockVal(r.stock_no); cs[3].v = r.description; cs[4].v = r.unit; cs[5].v = r.qty;
      if (r.unit_cost > 0) { cs[6].v = r.unit_cost; cs[7].f = `F${a + i}*G${a + i}`; cs[7].v = r.amount; } }
    sh.row(cs, 16.5);
  }
  const mid = block(sh, t.mid, t.midMerges, vars);
  set(sh, mid, 8, data.total, `SUM(H${a}:H${z})`);
  const b = mid + t.mid.length, k = Math.max(data.recap.length, 5), e = b + k - 1;
  for (let i = 0; i < k; i++) {
    const g = data.recap[i], cs = cellsOf(t.recap), r = b + i;
    if (g) {
      cs[1].v = stockVal(g.stock_no);
      cs[2].v = g.qty; if (g.stock_no) cs[2].f = `SUMIF($C$${a}:$C$${z},B${r},$F$${a}:$F$${z})`;
      if (g.unit_cost > 0) cs[5].v = g.unit_cost;
      cs[6].v = g.amount; cs[6].f = g.mixed ? `SUMIF($C$${a}:$C$${z},B${r},$H$${a}:$H$${z})` : `+F${r}*C${r}`;
    }
    sh.row(cs, t.recap.h || undefined);
  }
  const f = block(sh, t.foot, t.footMerges, vars);
  set(sh, f, 7, data.total, `SUM(G${b}:G${e})`);
  set(sh, f + 2, 7, data.supplies, `+G${f}-G${f + 3}`);
  set(sh, f + 3, 7, data.stamps, `SUMIF(B${b}:B${e},"S-*",G${b}:G${e})`);
  set(sh, f + 5, 7, data.total, `+G${f + 2}+G${f + 3}`);
}

function rsmiBook(period) {
  const st = S.getSettings(), book = new Book();
  if (/^\d{4}$/.test(period || '')) {
    const months = db.prepare("SELECT DISTINCT period FROM ris WHERE period LIKE ? AND status = 'ISSUED' ORDER BY period").all(period + '-%').map((r) => r.period);
    if (!months.length) throw new S.HttpError(404, `No RIS slips are recorded for ${period}.`);
    months.forEach((p) => rsmiSheet(book, rsmi(p), st));
    return { name: `RSMI ${period}.xlsx`, label: period, buf: book.build() };
  }
  const data = rsmi(period);
  rsmiSheet(book, data, st);
  return { name: `RSMI ${data.label}.xlsx`, label: data.label, buf: book.build() };
}

// ---------------------------------------------------------------- stock cards
function cardLines(item, year) {
  const all = db.prepare('SELECT * FROM transactions WHERE item_id = ? ORDER BY id').all(item.id);
  const lines = [];
  let carried = 0, seen = false;
  for (const t of all) {
    if (t.txn_date < `${year}-01-01`) { carried += t.qty_change; seen = true; continue; }
    if (t.txn_date > `${year}-12-31`) continue;
    if (!lines.length && t.type === 'INITIAL') { lines.push({ date: t.txn_date, reference: 'Beginning Balance', office: 'STOCKROOM', beginning: true, qty: t.qty_change }); continue; }
    const base = { date: t.txn_date, reference: t.reference, office: t.party };
    if (t.type === 'ADJUST') { base.reference = t.reference || 'Adjustment'; base.office = t.remarks; }
    if (t.type === 'BORROW' || t.type === 'RETURN') { base.reference = t.type === 'BORROW' ? 'Borrowed' : 'Returned'; }
    if (t.type === 'INITIAL') base.reference = 'Initial stock';
    lines.push(t.qty_change >= 0 ? { ...base, receipt: t.qty_change } : { ...base, issue: -t.qty_change });
  }
  if (!lines.length || !lines[0].beginning) lines.unshift({ date: `${year}-01-01`, reference: 'Beginning Balance', office: 'STOCKROOM', beginning: true, qty: seen ? carried : 0 });
  let bal = 0;
  for (const l of lines) { bal = l.beginning ? l.qty : bal + (l.receipt || 0) - (l.issue || 0); l.balance = bal; }
  return lines;
}
const yearOf = (y) => (/^\d{4}$/.test(y || '') ? y : today().slice(0, 4));

function stockCard(id, year) {
  const item = S.getItem(id);
  if (!item) throw new S.HttpError(404, 'Item not found.');
  const y = yearOf(year);
  return { item, year: y, lines: cardLines(item, y), entity: S.getSettings().card_entity, fund_cluster: S.getSettings().fund_cluster };
}

function cardSheet(book, item, year, st) {
  const t = T.card;
  const sh = book.sheet(`${item.stock_no || item.item_code} ${item.name}`, { widths: t.widths, paper: 5, margins: [0.39, 0.39, 0.39, 0.39], repeat: [1, 13] });
  block(sh, t.head, t.headMerges, {});
  set(sh, 6, 1, [['Entity Name: ', 0], [st.card_entity, 1]]); set(sh, 6, 7, st.fund_cluster);
  set(sh, 8, 2, item.card_item || item.name); set(sh, 8, 7, stockVal(item.stock_no || ''));
  set(sh, 9, 2, item.description || ''); set(sh, 10, 1, [['Unit of Measurement : ', 0], [item.unit, 0]]);
  const lines = cardLines(item, year), n = Math.max(32, lines.length + 2);
  for (let i = 0; i < n; i++) {
    const l = lines[i], cs = cellsOf(t.line), r = 14 + i;
    cs[4].s = { ...cs[4].s, n: 'General', shrink: 1 }; cs[1].s = { ...cs[1].s, shrink: 1 };
    if (l) {
      cs[0].v = usDate(l.date); cs[1].v = l.reference; cs[4].v = l.office;
      if (l.beginning) { cs[3].v = l.qty; cs[5].v = l.qty; }
      else { if (l.receipt) cs[2].v = l.receipt; if (l.issue) cs[3].v = l.issue; cs[5].v = l.balance; cs[5].f = l.receipt ? `F${r - 1}+C${r}` : `F${r - 1}-D${r}`; }
    }
    sh.row(cs, 30.95);
  }
}

function cardsBook(year, id) {
  const st = S.getSettings(), book = new Book(), y = yearOf(year);
  if (id) {
    const it = S.getItem(id);
    if (!it) throw new S.HttpError(404, 'Item not found.');
    cardSheet(book, it, y, st);
    return { name: `Stock Card ${it.stock_no || it.item_code} ${y}.xlsx`.replace(/[^\w .()-]/g, ''), label: `${S.label(it)}, ${y}`, buf: book.build() };
  }
  const items = db.prepare("SELECT * FROM v_items WHERE COALESCE(stock_no, '') <> ''").all().sort((a, b) => cardOrder(a.stock_no, b.stock_no));
  if (!items.length) throw new S.HttpError(404, 'No items have a stock number yet. Add stock numbers in Inventory, or load your records in Settings.');
  items.forEach((it) => cardSheet(book, it, y, st));
  return { name: `OFFICE SUPPLIES - GSU Stock Cards ${y}.xlsx`, label: `${items.length} cards, ${y}`, buf: book.build() };
}
const cardOrder = (a, b) => (/^\d/.test(b) - /^\d/.test(a)) || R.naturalNo(a, b);      // 1, 2 ... 209, then ES-, JS-, PPE-, S-

// ---------------------------------------------------------------- RIS slip (Appendix 63)
function risBook(id) {
  const r = R.getRis(id), st = S.getSettings(), book = new Book();
  const TNR = 'Times New Roman';
  const s = (o = {}) => ({ f: [TNR, o.z || 11, o.b || 0, o.i || 0, 0], h: o.h || null, v: o.v || 'center', w: o.w || 0, b: o.x || [], n: 'General', shrink: o.shrink });
  const th = 'thin', M = 'medium', box = [th, th, th, th];
  const sh = book.sheet(`RIS ${r.ris_no}`, { widths: [11, 8.5, 38, 11, 7.5, 7.5, 11, 22], margins: [0.5, 0.5, 0.6, 0.5] });
  const row = (cells, h) => sh.row(cells, h);
  const fill = (style, n = 8) => Array.from({ length: n }, () => ({ s: style, v: null }));
  let c = fill(s()); c[7] = { s: s({ i: 1, h: 'right' }), v: 'Appendix 63' }; row(c, 18);
  c = fill(s({ b: 1, z: 14, h: 'center' })); c[0].v = 'REQUISITION AND ISSUE SLIP'; let n = row(c, 24); sh.merge(1, n, 8, n);
  row(fill(s()), 8);
  c = fill(s({ b: 1 })); c[0].v = `Entity Name : ${st.entity_name}`; c[6].v = `Fund Cluster : ${st.fund_cluster}`; row(c, 18);
  const L = [M, null, M, null], LR = [null, M, M, null], mid = [null, null, M, null];
  c = [{ s: s({ x: L }), v: `Division : ${r.division}` }, ...fill(s({ x: mid }), 4), { s: s({ x: [M, null, M, null] }), v: `Responsibility Center Code : ${r.rcc}` }, { s: s({ x: mid }) }, { s: s({ x: LR }) }]; row(c, 18);
  c = [{ s: s({ x: [M, null, null, null] }), v: `Office : ${r.office}` }, ...fill(s(), 4), { s: s({ x: [M, null, null, null] }), v: `RIS No. : ${r.ris_no}` }, { s: s() }, { s: s({ x: [null, M, null, null] }) }]; row(c, 18);
  const hd = s({ b: 1, i: 1, h: 'center', x: [M, M, M, M] });
  c = fill(hd); c[0].v = 'Requisition'; c[4].v = 'Stock Available?'; c[6].v = 'Issue'; n = row(c, 18); sh.merge(1, n, 4, n); sh.merge(5, n, 6, n); sh.merge(7, n, 8, n);
  row(['Stock No.', 'Unit', 'Description', 'Quantity', 'Yes', 'No', 'Quantity', 'Remarks'].map((v) => ({ s: s({ h: 'center', x: [M, M, M, M], z: 10 }), v })), 18);
  const C = s({ h: 'center', x: box }), D = s({ x: box, shrink: 1 });
  const total = Math.max(r.lines.length, 20);
  for (let i = 0; i < total; i++) {
    const l = r.lines[i];
    row([C, C, D, C, C, C, C, D].map((st_, k) => ({ s: st_, v: l ? [stockVal(l.stock_no), l.unit, l.description, l.qty_requested, l.available ? '✓' : null, l.available ? null : '✓',
      l.qty_issued > 0 ? l.qty_issued : '-', [l.direct ? 'Direct issuance' : '', l.remarks].filter(Boolean).join(' - ') || null][k] : null })), 18);
  }
  c = fill(s({ x: [null, null, M, null] })); c[0] = { s: s({ x: [M, null, M, null] }), v: `Purpose : ${r.purpose}` }; c[7] = { s: s({ x: [null, M, M, null] }) }; n = row(c, 24); sh.merge(1, n, 8, n);
  const people = [['Requested by:', r.requested_by, r.requested_pos], ['Approved by:', r.approved_by, r.approved_pos], ['Issued by:', r.issued_by, r.issued_pos], ['Received by:', r.received_by, r.received_pos]];
  const span = [[3, 3], [4, 5], [6, 7], [8, 8]];
  const line = (label, vals, o) => {
    const cs = fill(s({ x: box })); cs[0] = { s: s({ x: box }), v: label };
    vals.forEach((v, k) => { for (let j = span[k][0]; j <= span[k][1]; j++) cs[j - 1] = { s: s({ x: box, shrink: 1, ...o }), v: j === span[k][0] ? v : null }; });
    const q = row(cs, o.row || 18); sh.merge(1, q, 2, q); sh.merge(4, q, 5, q); sh.merge(6, q, 7, q);
  };
  line('', people.map((p) => p[0]), { b: 1 });
  line('Signature :', ['', '', '', ''], { row: 34 });
  line('Printed Name :', people.map((p) => p[1]), { b: 1, h: 'center' });
  line('Designation :', people.map((p) => p[2]), { h: 'center' });
  line('Date :', ['', '', usDate(r.ris_date), usDate(r.ris_date)], { h: 'center' });
  return { name: `RIS ${r.ris_no}.xlsx`.replace(/[^\w .()-]/g, ''), label: r.ris_no, buf: book.build() };
}

module.exports = { rsmi, rsmiBook, stockCard, cardsBook, risBook, cardOrder, MONTHS };
