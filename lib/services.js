'use strict';
/**
 * Business logic: items, stock movements, activity log, settings.
 * Every write runs inside a database transaction and is validated on the server.
 */
const { db, tx, now, today, hashPassword, verifyPassword } = require('./db');

class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields || null; }
}
const invalid = (fields, message = 'Please correct the highlighted fields.') => { throw new HttpError(422, message, fields); };

const CONDITIONS = ['Excellent', 'Good', 'Fair', 'Needs Repair', 'Unserviceable'];
const TXN_TYPES = ['INITIAL', 'IN', 'OUT', 'ADJUST'];
const KINDS = ['item', 'stock', 'report', 'security', 'settings'];

// ---------- small helpers ----------
const text = (v) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
function toInt(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  if (typeof v === 'string' && /^\s*-?\d+\s*$/.test(v)) return parseInt(v, 10);
  return NaN;
}
function toMoney(v) {
  let n = NaN;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v.replace(/,/g, ''))) n = parseFloat(v.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
const isDate = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const like = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;
const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function log(kind, action, details = '') {
  db.prepare('INSERT INTO activity_log (kind, action, details, created_at) VALUES (?, ?, ?, ?)').run(kind, action, details, now());
}

const categoryNames = () => db.prepare('SELECT name FROM categories ORDER BY name COLLATE NOCASE').all().map((r) => r.name);
const getItem = (id) => db.prepare('SELECT * FROM v_items WHERE id = ?').get(id);
function mustGetItem(id) {
  const it = getItem(id);
  if (!it) throw new HttpError(404, 'Item not found. It may have been deleted.');
  return it;
}
const label = (it) => `${it.item_code} ${it.name}`;

// =====================================================================
// ITEMS
// =====================================================================
const SORTS = {
  item_code: 'item_code', name: 'name COLLATE NOCASE', category: 'category COLLATE NOCASE', quantity: 'quantity',
  unit_cost: 'unit_cost', total_value: 'total_value', date_acquired: 'date_acquired', status: 'status',
  location: 'location COLLATE NOCASE'
};

function listItems(p = {}) {
  const where = [], args = [];
  const q = text(p.q);
  if (q) { where.push("(name LIKE ? ESCAPE '\\' OR item_code LIKE ? ESCAPE '\\')"); args.push(like(q), like(q)); }
  if (text(p.category)) { where.push('category = ?'); args.push(text(p.category)); }
  if (text(p.status)) { where.push('status = ?'); args.push(text(p.status)); }
  const sort = SORTS[p.sort] || SORTS.item_code;
  const dir = String(p.dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const items = db.prepare(`SELECT * FROM v_items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${sort} ${dir}, id ASC`).all(...args);
  const summary = items.reduce((s, i) => ({ count: s.count + 1, quantity: s.quantity + i.quantity, value: s.value + i.total_value }), { count: 0, quantity: 0, value: 0 });
  summary.value = Math.round(summary.value * 100) / 100;
  return { items, summary };
}

function itemDetail(id) {
  const item = mustGetItem(id);
  const transactions = db.prepare('SELECT * FROM transactions WHERE item_id = ? ORDER BY txn_date DESC, id DESC LIMIT 300').all(id);
  return { item, transactions };
}

function validateItem(b, { creating, id }) {
  const e = {};
  const name = text(b.name);
  if (name.length < 2) e.name = 'Enter the item name (at least 2 characters).';
  else if (name.length > 120) e.name = 'Item name is too long (max 120 characters).';

  const cat = categoryNames().find((c) => c.toLowerCase() === text(b.category).toLowerCase());
  if (!cat) e.category = 'Select a category.';

  const description = text(b.description);
  if (description.length > 500) e.description = 'Description is too long (max 500 characters).';

  let quantity = 0;
  if (creating) {
    quantity = toInt(b.quantity);
    if (!(quantity >= 0 && quantity <= 1000000)) e.quantity = 'Enter a whole number from 0 to 1,000,000.';
  }
  const unit = text(b.unit);
  if (!unit) e.unit = 'Enter the unit of measurement (e.g. pc, box, ream).';
  else if (unit.length > 20) e.unit = 'Unit is too long (max 20 characters).';

  const unit_cost = toMoney(b.unit_cost);
  if (!(unit_cost >= 0 && unit_cost <= 1e9)) e.unit_cost = 'Enter a valid cost (0 or more).';

  const date_acquired = text(b.date_acquired);
  if (!isDate(date_acquired)) e.date_acquired = 'Enter a valid date.';
  else if (date_acquired > today()) e.date_acquired = 'Date acquired cannot be in the future.';

  const location = text(b.location);
  if (location.length > 100) e.location = 'Location is too long (max 100 characters).';

  const condition = CONDITIONS.find((c) => c === text(b.condition));
  if (!condition) e.condition = 'Select the item condition.';

  const reorder_level = b.reorder_level === '' || b.reorder_level == null ? 5 : toInt(b.reorder_level);
  if (!(reorder_level >= 0 && reorder_level <= 1000000)) e.reorder_level = 'Enter a whole number (0 or more).';

  const remarks = text(b.remarks);
  if (remarks.length > 300) e.remarks = 'Remarks are too long (max 300 characters).';

  if (!e.name && !e.category) {
    const dup = db.prepare('SELECT id, item_code FROM items WHERE name = ? COLLATE NOCASE AND category = ? AND location = ? COLLATE NOCASE AND id <> ?')
      .get(name, cat, location, id || 0);
    if (dup) e.name = `An item with the same name, category and location already exists (${dup.item_code}). Use Stock In to add quantity.`;
  }
  if (Object.keys(e).length) invalid(e);
  return { name, category: cat, description, quantity, unit, unit_cost, date_acquired, location, condition, reorder_level, remarks };
}

function addTxn(it, type, change, before, after, date, party, reference, remarks) {
  db.prepare(`INSERT INTO transactions (item_id, item_code, item_name, category, unit, type, qty_change, qty_before, qty_after,
              txn_date, party, reference, remarks, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(it.id, it.item_code, it.name, it.category, it.unit, type, change, before, after, date, party || '', reference || '', remarks || '', now());
}
const setQty = (id, q) => db.prepare('UPDATE items SET quantity = ?, updated_at = ? WHERE id = ?').run(q, now(), id);

function createItem(body) {
  const v = validateItem(body, { creating: true });
  return tx(() => {
    const ts = now();
    const r = db.prepare(`INSERT INTO items (name, category, description, quantity, unit, unit_cost, date_acquired, location, condition,
        reorder_level, remarks, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(v.name, v.category, v.description, v.quantity, v.unit, v.unit_cost, v.date_acquired, v.location, v.condition, v.reorder_level, v.remarks, ts, ts);
    const id = Number(r.lastInsertRowid);
    db.prepare('UPDATE items SET item_code = ? WHERE id = ?').run('GSU-' + String(id).padStart(5, '0'), id);
    const item = getItem(id);
    if (v.quantity > 0) addTxn(item, 'INITIAL', v.quantity, 0, v.quantity, v.date_acquired, '', '', 'Initial stock recorded with new item');
    log('item', 'New item added', `${label(item)} - ${v.quantity} ${v.unit} @ ${peso(v.unit_cost)}`);
    return item;
  });
}

const FIELD_LABELS = {
  name: 'name', category: 'category', description: 'description', unit: 'unit', unit_cost: 'unit cost',
  date_acquired: 'date acquired', location: 'location', condition: 'condition', reorder_level: 'reorder level', remarks: 'remarks'
};
function updateItem(id, body) {
  const before = mustGetItem(id);
  const v = validateItem(body, { creating: false, id });
  return tx(() => {
    db.prepare(`UPDATE items SET name=?, category=?, description=?, unit=?, unit_cost=?, date_acquired=?, location=?, condition=?,
        reorder_level=?, remarks=?, updated_at=? WHERE id=?`)
      .run(v.name, v.category, v.description, v.unit, v.unit_cost, v.date_acquired, v.location, v.condition, v.reorder_level, v.remarks, now(), id);
    const changed = Object.keys(FIELD_LABELS).filter((k) => String(before[k]) !== String(v[k])).map((k) => FIELD_LABELS[k]);
    const item = getItem(id);
    log('item', 'Item information updated', `${label(item)}${changed.length ? ' - changed ' + changed.join(', ') : ' - no changes'}`);
    return item;
  });
}

function deleteItem(id) {
  const it = mustGetItem(id);
  return tx(() => {
    db.prepare('DELETE FROM items WHERE id = ?').run(id);
    log('item', 'Item deleted', `${label(it)} (${it.quantity} ${it.unit} on hand, value ${peso(it.total_value)})`);
    return { deleted: true };
  });
}

// =====================================================================
// STOCK MOVEMENTS
// =====================================================================
function stockPayload(b, { partyLabel, partyRequired, remarksRequired }) {
  const e = {};
  const itemId = toInt(b.item_id);
  if (!(itemId > 0)) e.item_pick = 'Select an item from the list.';
  const quantity = toInt(b.quantity);
  if (!(quantity >= 1 && quantity <= 1000000)) e.quantity = 'Enter a whole number of at least 1.';
  const date = text(b.date) || today();
  if (!isDate(date)) e.date = 'Enter a valid date.';
  else if (date > today()) e.date = 'Date cannot be in the future.';
  const party = text(b.party);
  if (partyRequired && !party) e.party = `${partyLabel} is required.`;
  if (party.length > 120) e.party = 'Too long (max 120 characters).';
  const reference = text(b.reference);
  if (reference.length > 60) e.reference = 'Too long (max 60 characters).';
  const remarks = text(b.remarks);
  if (remarksRequired && !remarks) e.remarks = 'Reason / remarks are required.';
  if (remarks.length > 300) e.remarks = 'Too long (max 300 characters).';
  return { e, itemId, quantity, date, party, reference, remarks };
}

function stockIn(body) {
  const p = stockPayload(body, { partyLabel: 'Received from', partyRequired: false });
  if (Object.keys(p.e).length) invalid(p.e);
  return tx(() => {
    const it = mustGetItem(p.itemId);
    const after = it.quantity + p.quantity;
    setQty(it.id, after);
    addTxn(it, 'IN', p.quantity, it.quantity, after, p.date, p.party, p.reference, p.remarks);
    log('stock', 'Stock received', `${label(it)}: +${p.quantity} ${it.unit}${p.party ? ' from ' + p.party : ''} (now ${after})`);
    return { item: getItem(it.id) };
  });
}

function stockOut(body) {
  const p = stockPayload(body, { partyLabel: 'Released to', partyRequired: true });
  if (Object.keys(p.e).length) invalid(p.e);
  return tx(() => {
    const it = mustGetItem(p.itemId);
    if (p.quantity > it.quantity) invalid({ quantity: `Only ${it.quantity} ${it.unit} on hand. Stock cannot go below zero.` });
    const after = it.quantity - p.quantity;
    setQty(it.id, after);
    addTxn(it, 'OUT', -p.quantity, it.quantity, after, p.date, p.party, p.reference, p.remarks);
    log('stock', 'Stock released', `${label(it)}: -${p.quantity} ${it.unit} to ${p.party} (now ${after})`);
    return { item: getItem(it.id) };
  });
}

function adjustStock(body) {
  const e = {};
  const itemId = toInt(body.item_id);
  const newQty = toInt(body.new_quantity);
  if (!(newQty >= 0 && newQty <= 1000000)) e.new_quantity = 'Enter the correct count (0 or more, whole number).';
  const date = text(body.date) || today();
  if (!isDate(date)) e.date = 'Enter a valid date.';
  else if (date > today()) e.date = 'Date cannot be in the future.';
  const remarks = text(body.remarks);
  if (!remarks) e.remarks = 'Please give the reason for the adjustment.';
  else if (remarks.length > 300) e.remarks = 'Too long (max 300 characters).';
  if (Object.keys(e).length) invalid(e);
  return tx(() => {
    const it = mustGetItem(itemId);
    if (newQty === it.quantity) invalid({ new_quantity: 'The count is the same as the current quantity. Nothing to adjust.' });
    const change = newQty - it.quantity;
    setQty(it.id, newQty);
    addTxn(it, 'ADJUST', change, it.quantity, newQty, date, '', '', remarks);
    log('stock', 'Quantity adjusted', `${label(it)}: ${it.quantity} -> ${newQty} ${it.unit} (${change > 0 ? '+' : ''}${change}) - ${remarks}`);
    return { item: getItem(it.id) };
  });
}

// =====================================================================
// LISTS: transactions, activity
// =====================================================================
function listTransactions(p = {}) {
  const where = [], args = [];
  if (TXN_TYPES.includes(p.type)) { where.push('t.type = ?'); args.push(p.type); }
  if (isDate(p.from)) { where.push('t.txn_date >= ?'); args.push(p.from); }
  if (isDate(p.to)) { where.push('t.txn_date <= ?'); args.push(p.to); }
  const itemId = toInt(p.item_id);
  if (itemId > 0) { where.push('t.item_id = ?'); args.push(itemId); }
  const q = text(p.q);
  if (q) {
    where.push("(COALESCE(i.name, t.item_name) LIKE ? ESCAPE '\\' OR t.item_code LIKE ? ESCAPE '\\' OR t.party LIKE ? ESCAPE '\\' OR t.reference LIKE ? ESCAPE '\\' OR t.remarks LIKE ? ESCAPE '\\')");
    args.push(like(q), like(q), like(q), like(q), like(q));
  }
  const types = text(p.types);
  if (types) {
    const list = types.split(',').filter((x) => TXN_TYPES.includes(x));
    if (list.length) { where.push(`t.type IN (${list.map(() => '?').join(',')})`); args.push(...list); }
  }
  return db.prepare(`SELECT t.*, COALESCE(i.name, t.item_name) AS name, COALESCE(i.unit, t.unit) AS unit
      FROM transactions t LEFT JOIN items i ON i.id = t.item_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.txn_date DESC, t.id DESC LIMIT 2000`).all(...args);
}

function listActivity(p = {}) {
  const where = [], args = [];
  if (KINDS.includes(p.kind)) { where.push('kind = ?'); args.push(p.kind); }
  const q = text(p.q);
  if (q) { where.push("(action LIKE ? ESCAPE '\\' OR details LIKE ? ESCAPE '\\')"); args.push(like(q), like(q)); }
  if (isDate(p.from)) { where.push('created_at >= ?'); args.push(new Date(p.from + 'T00:00:00+08:00').toISOString()); }
  if (isDate(p.to)) { where.push('created_at < ?'); args.push(new Date(new Date(p.to + 'T00:00:00+08:00').getTime() + 86400000).toISOString()); }
  return db.prepare(`SELECT * FROM activity_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 2000`).all(...args);
}

// =====================================================================
// DASHBOARD
// =====================================================================
function dashboard() {
  const s = db.prepare(`SELECT COUNT(*) AS items,
      COALESCE(SUM(status = 'Available'), 0) AS available, COALESCE(SUM(status = 'Low Stock'), 0) AS low,
      COALESCE(SUM(status = 'Out of Stock'), 0) AS out_of_stock,
      COALESCE(SUM(quantity), 0) AS quantity, COALESCE(SUM(total_value), 0) AS value FROM v_items`).get();
  const lowest = db.prepare(`SELECT id, item_code, name, unit, quantity, reorder_level, status FROM v_items
      WHERE status IN ('Out of Stock','Low Stock') ORDER BY quantity ASC, name COLLATE NOCASE LIMIT 8`).all();
  const recent = db.prepare('SELECT * FROM activity_log WHERE kind <> ? ORDER BY id DESC LIMIT 8').all('security');
  const categories = db.prepare(`SELECT category, COUNT(*) AS items, SUM(quantity) AS quantity, SUM(total_value) AS value
      FROM v_items GROUP BY category ORDER BY value DESC LIMIT 8`).all();
  return {
    totals: s,
    status: { Available: s.available, 'Low Stock': s.low, 'Out of Stock': s.out_of_stock },
    lowest, recent, categories
  };
}

// =====================================================================
// SETTINGS, CATEGORIES, PASSWORD
// =====================================================================
const SETTING_KEYS = ['prepared_by', 'prepared_by_position', 'noted_by', 'noted_by_position'];
function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}
function getSettingsBundle() {
  const admin = db.prepare('SELECT username, must_change, updated_at FROM admin WHERE id = 1').get();
  const categories = db.prepare(`SELECT c.id, c.name, (SELECT COUNT(*) FROM items i WHERE i.category = c.name) AS items
      FROM categories c ORDER BY c.name COLLATE NOCASE`).all();
  return { settings: getSettings(), categories, admin, conditions: CONDITIONS };
}
function updateSettings(body) {
  const e = {};
  const vals = {};
  for (const k of SETTING_KEYS) {
    vals[k] = text(body[k]);
    if (vals[k].length > 100) e[k] = 'Too long (max 100 characters).';
  }
  if (Object.keys(e).length) invalid(e);
  tx(() => {
    for (const k of SETTING_KEYS) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, vals[k]);
    log('settings', 'Report signatories updated', '');
  });
  return getSettings();
}
function addCategory(body) {
  const name = text(body.name);
  if (name.length < 2 || name.length > 60) invalid({ name: 'Enter a category name (2 to 60 characters).' });
  if (db.prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE').get(name)) invalid({ name: 'That category already exists.' });
  return tx(() => {
    db.prepare('INSERT INTO categories (name) VALUES (?)').run(name);
    log('settings', 'Category added', name);
    return getSettingsBundle().categories;
  });
}
function deleteCategory(id) {
  const c = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!c) throw new HttpError(404, 'Category not found.');
  const used = db.prepare('SELECT COUNT(*) AS n FROM items WHERE category = ?').get(c.name).n;
  if (used) throw new HttpError(409, `Cannot delete: ${used} item(s) use the "${c.name}" category.`);
  return tx(() => {
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    log('settings', 'Category deleted', c.name);
    return getSettingsBundle().categories;
  });
}
function changePassword(body, keepTokenHash) {
  const current = typeof body.current_password === 'string' ? body.current_password : '';
  const next = typeof body.new_password === 'string' ? body.new_password : '';
  const confirm = typeof body.confirm_password === 'string' ? body.confirm_password : '';
  const e = {};
  const admin = db.prepare('SELECT * FROM admin WHERE id = 1').get();
  if (!verifyPassword(current, admin.password_hash)) e.current_password = 'Current password is incorrect.';
  if (next.length < 8) e.new_password = 'Use at least 8 characters.';
  else if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) e.new_password = 'Include at least one letter and one number.';
  else if (next === 'GSU@2026') e.new_password = 'Choose a password different from the default one.';
  else if (next.length > 128) e.new_password = 'Too long (max 128 characters).';
  if (next !== confirm) e.confirm_password = 'Passwords do not match.';
  if (Object.keys(e).length) invalid(e);
  tx(() => {
    db.prepare('UPDATE admin SET password_hash = ?, must_change = 0, updated_at = ? WHERE id = 1').run(hashPassword(next), now());
    db.prepare('DELETE FROM sessions WHERE token_hash <> ?').run(keepTokenHash || '');
    log('security', 'Password changed', 'Administrator password was changed');
  });
  return { ok: true };
}

module.exports = {
  HttpError, invalid, CONDITIONS, log, text, isDate, toInt, like, peso, categoryNames,
  listItems, itemDetail, createItem, updateItem, deleteItem,
  stockIn, stockOut, adjustStock,
  listTransactions, listActivity, dashboard,
  getSettings, getSettingsBundle, updateSettings, addCategory, deleteCategory, changePassword
};
