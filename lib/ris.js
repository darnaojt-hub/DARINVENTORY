'use strict';
/**
 * RIS slips (Requisition and Issue Slip).
 * Saving a slip posts one stock card entry per issued item, so stock, the stock cards and the RSMI always agree.
 * "Stock Available?" (Yes/No) is worked out from the balance, and a balance can never go below zero.
 */
const { db, tx, now, today } = require('./db');
const S = require('./services');
const { HttpError, invalid, text, isDate, toInt, like, log } = S;

const HEAD = { division: 80, office: 80, rcc: 40, purpose: 300, requested_by: 100, requested_pos: 100, approved_by: 100, approved_pos: 100,
  issued_by: 100, issued_pos: 100, received_by: 100, received_pos: 100 };
const MAX_LINES = 100;

const naturalNo = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });

// ---------------------------------------------------------------- stock card chain
/** Recomputes before/after balances of one item in entry order and stores the final quantity. */
function rechain(itemId) {
  const rows = db.prepare('SELECT id, qty_change, qty_before, qty_after FROM transactions WHERE item_id = ? ORDER BY id').all(itemId);
  const upd = db.prepare('UPDATE transactions SET qty_before = ?, qty_after = ? WHERE id = ?');
  let bal = 0;
  for (const t of rows) {
    const after = bal + t.qty_change;
    if (after < 0) {
      const it = S.getItem(itemId);
      throw new HttpError(409, `Not enough stock of ${S.label(it)}: this change would bring its balance below zero (short by ${-after} ${it.unit}).`);
    }
    if (t.qty_before !== bal || t.qty_after !== after) upd.run(bal, after, t.id);
    bal = after;
  }
  db.prepare('UPDATE items SET quantity = ?, updated_at = ? WHERE id = ? AND quantity <> ?').run(bal, now(), itemId, bal);
  return bal;
}

// ---------------------------------------------------------------- reading
const LINES_SQL = `SELECT l.*, COALESCE(NULLIF(i.stock_no, ''), l.stock_no) AS stock_no, i.item_code, i.name AS item_name, i.quantity AS on_hand
    FROM ris_lines l LEFT JOIN items i ON i.id = l.item_id`;

function getRis(id) {
  const r = db.prepare('SELECT * FROM ris WHERE id = ?').get(id);
  if (!r) throw new HttpError(404, 'RIS not found.');
  r.lines = db.prepare(`${LINES_SQL} WHERE l.ris_id = ? ORDER BY l.line_no, l.id`).all(id);
  return r;
}

function listRis(p = {}) {
  const w = [], a = [];
  if (/^\d{4}-\d{2}$/.test(p.period || '')) { w.push('r.period = ?'); a.push(p.period); }
  const q = text(p.q);
  if (q) {
    w.push(`(r.ris_no LIKE ? ESCAPE '\\' OR r.office LIKE ? ESCAPE '\\' OR r.division LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM ris_lines x
      WHERE x.ris_id = r.id AND (x.description LIKE ? ESCAPE '\\' OR x.stock_no = ? COLLATE NOCASE)))`);
    a.push(like(q), like(q), like(q), like(q), q);
  }
  const rows = db.prepare(`SELECT r.*, COUNT(l.id) AS line_count, COALESCE(SUM(CASE WHEN l.direct = 0 THEN l.qty_issued ELSE 0 END), 0) AS units_issued,
      COALESCE(SUM(l.qty_issued = 0 AND l.direct = 0), 0) AS not_issued
      FROM ris r LEFT JOIN ris_lines l ON l.ris_id = r.id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} GROUP BY r.id`).all(...a);
  return rows.sort((x, y) => (x.period < y.period ? 1 : x.period > y.period ? -1 : naturalNo(y.ris_no, x.ris_no)));
}

const pad = (n) => String(n).padStart(2, '0');
function nextNumber(date) {
  const d = isDate(date) ? date : today();
  const [yy, mm] = [d.slice(2, 4), d.slice(5, 7)];
  let max = 0;
  for (const r of db.prepare("SELECT ris_no FROM ris WHERE period = ? AND status <> 'VOID'").all(d.slice(0, 7))) {
    const m = r.ris_no.match(/^\d{2}\D+0*(\d{1,2})\D+(\d+)$/);
    if (m && Number(m[1]) === Number(mm)) max = Math.max(max, Number(m[2]));
  }
  return `${yy}-${mm}-${pad(max + 1)}`;
}

/** Everything the entry form needs: items with balances, next number, offices with the people last used for each. */
function formData(date) {
  const offices = {};
  for (const r of db.prepare("SELECT division, office, rcc, purpose, requested_by, requested_pos, received_by, received_pos FROM ris WHERE office <> '' AND status <> 'VOID' ORDER BY ris_date, id").all()) {
    const o = offices[r.office.toLowerCase()] ||= { office: r.office };
    for (const k of ['division', 'rcc', 'purpose', 'requested_by', 'requested_pos', 'received_by', 'received_pos']) if (r[k]) o[k] = r[k];
  }
  const s = S.getSettings();
  return {
    next_no: nextNumber(date),
    items: db.prepare("SELECT id, item_code, stock_no, name, unit, quantity FROM items ORDER BY (COALESCE(stock_no,'') = ''), CAST(stock_no AS INTEGER), stock_no, name").all(),
    offices: Object.values(offices).sort((a, b) => a.office.localeCompare(b.office)),
    defaults: { approved_by: s.approved_by, approved_pos: s.approved_pos, issued_by: s.issued_by, issued_pos: s.issued_pos, fund_cluster: s.fund_cluster }
  };
}

// ---------------------------------------------------------------- saving
function validate(body, current) {
  const e = {}, v = {};
  v.ris_no = text(body.ris_no);
  if (!v.ris_no) e.ris_no = 'Enter the RIS number.';
  else if (v.ris_no.length > 30) e.ris_no = 'Too long (max 30 characters).';
  else {
    const dup = db.prepare("SELECT id FROM ris WHERE ris_no = ? COLLATE NOCASE AND status <> 'VOID' AND id <> ?").get(v.ris_no, current ? current.id : 0);
    if (dup) e.ris_no = `RIS ${v.ris_no} is already recorded.`;
  }
  v.ris_date = text(body.ris_date) || today();
  if (!isDate(v.ris_date)) e.ris_date = 'Enter a valid date.';
  else if (v.ris_date > today()) e.ris_date = 'Date cannot be in the future.';
  for (const [k, max] of Object.entries(HEAD)) {
    v[k] = text(body[k]);
    if (v[k].length > max) e[k] = `Too long (max ${max} characters).`;
  }
  if (!v.office) e.office = 'Enter the office or person receiving the items.';

  const old = new Map((current ? current.lines : []).map((l) => [l.id, l]));
  // what is available to this slip = balance now + what this slip already took
  const free = new Map();
  const freeOf = (it) => {
    if (!free.has(it.id)) {
      let n = it.quantity;
      for (const l of old.values()) if (l.item_id === it.id && l.txn_id) n += l.qty_issued;
      free.set(it.id, n);
    }
    return free.get(it.id);
  };

  const raw = Array.isArray(body.lines) ? body.lines : [];
  v.lines = [];
  if (raw.length > MAX_LINES) e.lines = `A slip can have up to ${MAX_LINES} items.`;
  raw.slice(0, MAX_LINES).forEach((b, i) => {
    const err = (k, m) => { e[`line_${i}_${k}`] = m; };
    const prev = old.get(toInt(b.id)) || null;
    const itemId = toInt(b.item_id);
    const it = itemId > 0 ? S.getItem(itemId) : null;
    if (itemId > 0 && !it) return err('item', 'This item no longer exists.');
    const l = { prev, item: it, item_id: it ? it.id : null, stock_no: it ? it.stock_no || '' : '', description: text(b.description) || (it ? it.name : ''),
      unit: text(b.unit) || (it ? it.unit : ''), direct: b.direct ? 1 : 0, remarks: text(b.remarks), unposted: 0 };
    if (!l.description) return err('item', 'Choose an item or type its description.');
    if (l.description.length > 150) err('item', 'Too long (max 150 characters).');
    if (l.unit.length > 20) err('unit', 'Too long (max 20 characters).');
    if (l.remarks.length > 120) err('remarks', 'Too long (max 120 characters).');
    l.qty_requested = toInt(b.qty_requested);
    if (!(l.qty_requested >= 1 && l.qty_requested <= 1000000)) err('qty_requested', 'Enter the quantity requested.');
    l.qty_issued = b.qty_issued === '' || b.qty_issued == null ? 0 : toInt(b.qty_issued);
    if (!(l.qty_issued >= 0 && l.qty_issued <= 1000000)) return err('qty_issued', 'Enter a whole number, 0 or more.');

    if (l.direct) { l.available = 1; l.unit_cost = prev ? prev.unit_cost : 0; v.lines.push(l); return; }
    if (!it) {
      if (prev && prev.unposted && !prev.item_id && prev.qty_issued === l.qty_issued) { l.unposted = 1; l.stock_no = prev.stock_no; l.available = prev.available; l.unit_cost = prev.unit_cost; v.lines.push(l); return; }
      if (l.qty_issued > 0) err('qty_issued', 'Not in the inventory. Choose the item by its stock number, or tick Direct.');
      l.available = 0; l.unit_cost = 0; v.lines.push(l); return;
    }
    if (prev && prev.unposted && prev.item_id === it.id && prev.qty_issued === l.qty_issued) {   // imported record, stock was never moved
      l.unposted = 1; l.available = prev.available; l.unit_cost = prev.unit_cost; v.lines.push(l); return;
    }
    const n = freeOf(it);
    l.available = n > 0 ? 1 : 0;
    l.unit_cost = prev && prev.item_id === it.id && prev.unit_cost ? prev.unit_cost : it.unit_cost;
    if (l.qty_issued > n) err('qty_issued', n > 0 ? `Only ${n} ${it.unit} in stock.` : 'None in stock. Issue 0, or record the delivery in Stock In first.');
    free.set(it.id, Math.max(0, n - l.qty_issued));
    v.lines.push(l);
  });
  if (!raw.length) e.lines = 'Add at least one item.';
  if (Object.keys(e).length) invalid(e, e.lines || 'Please correct the highlighted fields.');
  return v;
}

const HEAD_KEYS = Object.keys(HEAD);

function save(body, id = null) {
  const current = id ? getRis(id) : null;
  if (current && current.status === 'VOID') throw new HttpError(409, 'This RIS was voided and can no longer be changed.');
  return tx(() => {
    const v = validate(body, current);
    const ts = now(), period = v.ris_date.slice(0, 7);
    let risId = id;
    if (current) {
      db.prepare(`UPDATE ris SET ris_no=?, ris_date=?, period=?, ${HEAD_KEYS.map((k) => k + '=?').join(', ')}, updated_at=? WHERE id=?`)
        .run(v.ris_no, v.ris_date, period, ...HEAD_KEYS.map((k) => v[k]), ts, id);
    } else {
      risId = Number(db.prepare(`INSERT INTO ris (ris_no, ris_date, period, ${HEAD_KEYS.join(', ')}, created_at, updated_at) VALUES (?,?,?,${HEAD_KEYS.map(() => '?').join(',')},?,?)`)
        .run(v.ris_no, v.ris_date, period, ...HEAD_KEYS.map((k) => v[k]), ts, ts).lastInsertRowid);
    }

    const touched = new Set(), kept = new Set(), lineIds = new Set();
    const oldLines = current ? current.lines : [];
    v.lines.forEach((l, i) => {
      const post = !l.direct && !l.unposted && l.item && l.qty_issued > 0;
      let txnId = null;
      if (post) {
        const same = l.prev && l.prev.txn_id && l.prev.item_id === l.item_id && !kept.has(l.prev.txn_id) ? l.prev.txn_id : null;
        if (same) {                                         // keep its place on the stock card
          db.prepare('UPDATE transactions SET qty_change=?, txn_date=?, party=?, reference=?, remarks=? WHERE id=?').run(-l.qty_issued, v.ris_date, v.office, v.ris_no, l.remarks, same);
          txnId = same;
        } else {
          txnId = Number(db.prepare(`INSERT INTO transactions (item_id, item_code, item_name, category, unit, type, qty_change, qty_before, qty_after, txn_date, party, reference, remarks, created_at)
              VALUES (?,?,?,?,?,'OUT',?,0,0,?,?,?,?,?)`)
            .run(l.item.id, l.item.item_code, l.item.name, l.item.category, l.item.unit, -l.qty_issued, v.ris_date, v.office, v.ris_no, l.remarks, ts).lastInsertRowid);
        }
        kept.add(txnId); touched.add(l.item_id);
      }
      const cols = [i + 1, l.item_id, l.stock_no, l.description, l.unit, l.qty_requested, l.available, l.qty_issued, l.direct, l.unposted, l.unit_cost || 0, l.remarks, txnId];
      if (l.prev && !lineIds.has(l.prev.id)) {
        db.prepare('UPDATE ris_lines SET line_no=?, item_id=?, stock_no=?, description=?, unit=?, qty_requested=?, available=?, qty_issued=?, direct=?, unposted=?, unit_cost=?, remarks=?, txn_id=? WHERE id=?').run(...cols, l.prev.id);
        lineIds.add(l.prev.id);
      } else {
        db.prepare('INSERT INTO ris_lines (line_no, item_id, stock_no, description, unit, qty_requested, available, qty_issued, direct, unposted, unit_cost, remarks, txn_id, ris_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...cols, risId);
      }
    });
    for (const l of oldLines) {
      if (l.txn_id && !kept.has(l.txn_id)) { db.prepare('DELETE FROM transactions WHERE id = ?').run(l.txn_id); if (l.item_id) touched.add(l.item_id); }
      if (!lineIds.has(l.id)) db.prepare('DELETE FROM ris_lines WHERE id = ?').run(l.id);
    }
    touched.forEach(rechain);

    const issued = v.lines.filter((l) => l.qty_issued > 0 && !l.direct).length;
    log('stock', current ? 'RIS updated' : 'RIS recorded', `${v.ris_no} - ${v.office}: ${issued} of ${v.lines.length} item(s) issued`);
    const low = [...touched].map((x) => S.getItem(x)).filter((x) => x && x.quantity <= x.reorder_level).map((x) => ({ name: x.name, quantity: x.quantity, unit: x.unit }));
    return { ris: getRis(risId), low };
  });
}

function voidRis(id, body) {
  const r = getRis(id);
  if (r.status === 'VOID') throw new HttpError(409, 'This RIS is already voided.');
  const reason = text(body.reason).slice(0, 200);
  return tx(() => {
    const touched = new Set();
    for (const l of r.lines) if (l.txn_id) { db.prepare('DELETE FROM transactions WHERE id = ?').run(l.txn_id); if (l.item_id) touched.add(l.item_id); }
    db.prepare('UPDATE ris_lines SET txn_id = NULL WHERE ris_id = ?').run(id);
    db.prepare("UPDATE ris SET status = 'VOID', updated_at = ? WHERE id = ?").run(now(), id);
    touched.forEach(rechain);
    log('stock', 'RIS voided', `${r.ris_no} - ${r.office}${reason ? ': ' + reason : ''}. Issued items were returned to stock.`);
    return { ris: getRis(id) };
  });
}

// ---------------------------------------------------------------- form settings
const FORM_KEYS = ['entity_name', 'card_entity', 'fund_cluster', 'approved_by', 'approved_pos', 'issued_by', 'issued_pos', 'custodian', 'accounting_staff'];
function updateFormSettings(body) {
  const vals = {}, e = {};
  for (const k of FORM_KEYS) { vals[k] = text(body[k]); if (vals[k].length > 100) e[k] = 'Too long (max 100 characters).'; }
  if (Object.keys(e).length) invalid(e);
  tx(() => {
    for (const k of FORM_KEYS) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, vals[k]);
    log('settings', 'Official form details updated', '');
  });
  return S.getSettings();
}

module.exports = { getRis, listRis, nextNumber, formData, save, voidRis, rechain, naturalNo, updateFormSettings, FORM_KEYS };
