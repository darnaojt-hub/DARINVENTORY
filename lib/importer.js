'use strict';
/**
 * One-time loader for records that were kept in Excel (stock cards + RSMI), from a DAR-IMS import file (JSON).
 * Safe to run again: stock numbers and RIS numbers that already exist are skipped, and nothing is overwritten.
 */
const { db, tx, now } = require('./db');
const S = require('./services');
const R = require('./ris');
const { HttpError, text, isDate, toInt, log } = S;

const FORMAT = 'dar-ims-import';
const refKey = (r) => { const m = String(r || '').match(/\d+/g); return m && m.length === 3 ? m.map(Number).join('-') : ''; };
const bad = (m) => { throw new HttpError(422, `This import file cannot be used: ${m}`); };

function check(d) {
  if (!d || d.format !== FORMAT || d.version !== 1 || !Array.isArray(d.items) || !Array.isArray(d.ris)) bad('it is not a DAR-IMS import file.');
  for (const it of d.items) {
    if (!text(it.stock_no) || !text(it.name) || !text(it.unit) || !Array.isArray(it.entries)) bad('an item is missing its stock number, name or unit.');
    for (const [date, , kind, qty] of it.entries) if (!isDate(date) || !'BRI'.includes(kind) || !(toInt(qty) >= 0)) bad(`stock no. ${it.stock_no} has an invalid entry.`);
  }
  for (const r of d.ris) {
    if (!text(r.ris_no) || !isDate(r.date) || !/^\d{4}-\d{2}$/.test(r.period) || !Array.isArray(r.lines)) bad('a RIS record is incomplete.');
    for (const l of r.lines) if (!text(l[1]) || !(toInt(l[3]) >= 0) || !(toInt(l[5]) >= 0)) bad(`RIS ${r.ris_no} has an invalid line.`);
  }
}

const existingStock = () => new Set(db.prepare("SELECT UPPER(stock_no) AS s FROM items WHERE COALESCE(stock_no,'') <> ''").all().map((r) => r.s));
const existingRis = () => new Set(db.prepare("SELECT UPPER(ris_no) AS s FROM ris WHERE status <> 'VOID'").all().map((r) => r.s));

function preview(d) {
  check(d);
  const st = existingStock(), rs = existingRis();
  const items = d.items.filter((i) => !st.has(text(i.stock_no).toUpperCase())), ris = d.ris.filter((r) => !rs.has(text(r.ris_no).toUpperCase()));
  return {
    title: text(d.title), items: items.length, items_skipped: d.items.length - items.length, entries: items.reduce((s, i) => s + i.entries.length, 0),
    ris: ris.length, ris_skipped: d.ris.length - ris.length, ris_lines: ris.reduce((s, r) => s + r.lines.length, 0),
    needs_count: items.filter((i) => i.needs_count).map((i) => `${text(i.stock_no)} ${text(i.name)}`),
    notes: (Array.isArray(d.notes) ? d.notes : []).map(text).filter(Boolean).slice(0, 20)
  };
}

function run(d) {
  const plan = preview(d);
  return tx(() => {
    const st = existingStock(), rs = existingRis(), ts = now();
    const insCat = db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)');
    const insItem = db.prepare(`INSERT INTO items (item_code, name, category, description, quantity, unit, unit_cost, date_acquired, location, condition, reorder_level, remarks, stock_no, card_item, created_at, updated_at)
        VALUES (NULL,?,?,?,0,?,?,?,?,'Good',?,?,?,?,?,?)`);
    const insTxn = db.prepare(`INSERT INTO transactions (item_id, item_code, item_name, category, unit, type, qty_change, qty_before, qty_after, txn_date, party, reference, remarks, created_at)
        VALUES (?,?,?,?,?,?,?,0,0,?,?,?,?,?)`);
    for (const it of d.items) {
      const no = text(it.stock_no);
      if (st.has(no.toUpperCase())) continue;
      const category = text(it.category) || 'Others', name = text(it.name).slice(0, 120), unit = text(it.unit).slice(0, 20);
      insCat.run(category);
      const id = Number(insItem.run(name, category, text(it.description), unit, Number(it.unit_cost) || 0, it.entries[0] ? it.entries[0][0] : d.as_of, 'Stockroom', toInt(it.reorder_level) >= 0 ? toInt(it.reorder_level) : 5,
        text(it.remarks), no, text(it.card_item), ts, ts).lastInsertRowid);
      const code = 'GSU-' + String(id).padStart(5, '0');
      db.prepare('UPDATE items SET item_code = ? WHERE id = ?').run(code, id);
      for (const [date, ref, kind, qty, office, remarks] of it.entries) {
        const type = kind === 'B' ? 'INITIAL' : kind === 'R' ? 'IN' : 'OUT';
        insTxn.run(id, code, name, category, unit, type, kind === 'I' ? -toInt(qty) : toInt(qty), date, kind === 'B' ? '' : text(office), kind === 'B' ? '' : text(ref), text(remarks), ts);
      }
      R.rechain(id);
      st.add(no.toUpperCase());
    }

    const byStock = new Map(db.prepare("SELECT id, UPPER(stock_no) AS s FROM items WHERE COALESCE(stock_no,'') <> ''").all().map((r) => [r.s, r.id]));
    const used = new Set(db.prepare('SELECT txn_id FROM ris_lines WHERE txn_id IS NOT NULL').all().map((r) => r.txn_id));
    const outs = new Map();
    for (const t of db.prepare("SELECT id, item_id, qty_change, reference FROM transactions WHERE type = 'OUT' ORDER BY id").all()) {
      const k = `${t.item_id}|${refKey(t.reference)}|${-t.qty_change}`;
      if (!outs.has(k)) outs.set(k, []);
      outs.get(k).push(t.id);
    }
    const keys = ['division', 'office', 'rcc', 'purpose', 'requested_by', 'requested_pos', 'approved_by', 'approved_pos', 'issued_by', 'issued_pos', 'received_by', 'received_pos'];
    let unposted = 0;
    for (const r of d.ris) {
      const no = text(r.ris_no);
      if (rs.has(no.toUpperCase())) continue;
      const risId = Number(db.prepare(`INSERT INTO ris (ris_no, ris_date, period, ${keys.join(', ')}, imported, created_at, updated_at) VALUES (?,?,?,${keys.map(() => '?').join(',')},1,?,?)`)
        .run(no, r.date, r.period, ...keys.map((k) => text(r[k]).slice(0, 300)), ts, ts).lastInsertRowid);
      r.lines.forEach(([stock, desc, unit, req, avail, issued, direct, remarks], i) => {
        const itemId = byStock.get(text(stock).toUpperCase()) || null;
        let txnId = null;
        if (itemId && !direct && issued > 0) {
          const pool = outs.get(`${itemId}|${refKey(no)}|${issued}`) || [];
          txnId = pool.find((x) => !used.has(x)) || null;
          if (txnId) used.add(txnId);
        }
        const un = !txnId && !direct && issued > 0 ? 1 : 0;
        unposted += un;
        db.prepare(`INSERT INTO ris_lines (ris_id, line_no, item_id, stock_no, description, unit, qty_requested, available, qty_issued, direct, unposted, remarks, txn_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(risId, i + 1, itemId, text(stock), text(desc), text(unit), toInt(req), avail ? 1 : 0, toInt(issued), direct ? 1 : 0, un, text(remarks), txnId);
      });
      rs.add(no.toUpperCase());
    }
    for (const [k, v] of Object.entries(d.settings || {})) {
      if (R.FORM_KEYS.includes(k) && text(v)) db.prepare("UPDATE settings SET value = ? WHERE key = ? AND value = ''").run(text(v), k);   // never replaces what you typed
    }
    log('settings', 'Excel records loaded', `${plan.items} stock card(s) with ${plan.entries} entries, ${plan.ris} RIS slip(s)`);
    return { ...plan, unposted };
  });
}

module.exports = { preview, run };
