'use strict';
/**
 * Business logic: items, stock movements, borrowing, activity log, settings.
 * Every write runs inside a database transaction and is validated on the server.
 */
const { db, tx, now, today, hashPassword, verifyPassword } = require('./db');

class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields || null; }
}
const invalid = (fields, message = 'Please correct the highlighted fields.') => { throw new HttpError(422, message, fields); };

const CONDITIONS = ['Excellent', 'Good', 'Fair', 'Needs Repair', 'Unserviceable'];
const KINDS = ['item', 'stock', 'borrow', 'report', 'security', 'settings'];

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
const label = (it) => `${it.stock_no ? 'Stock no. ' + it.stock_no : it.item_code} ${it.name}`;

// =====================================================================
// ITEMS
// =====================================================================
const SORTS = {
  stock_no: "(COALESCE(stock_no, '') = ''), (CAST(stock_no AS INTEGER) = 0), CAST(stock_no AS INTEGER)", item_code: 'item_code', name: 'name COLLATE NOCASE', category: 'category COLLATE NOCASE', quantity: 'quantity',
  unit_cost: 'unit_cost', total_value: 'total_value', date_acquired: 'date_acquired', status: 'status',
  location: 'location COLLATE NOCASE'
};

function listItems(p = {}) {
  const where = [], args = [];
  const q = text(p.q);
  if (q) { where.push("(name LIKE ? ESCAPE '\\' OR item_code LIKE ? ESCAPE '\\' OR stock_no LIKE ? ESCAPE '\\')"); args.push(like(q), like(q), like(q)); }
  if (text(p.category)) { where.push('category = ?'); args.push(text(p.category)); }
  if (text(p.status)) { where.push('status = ?'); args.push(text(p.status)); }
  const sort = SORTS[p.sort] || SORTS.item_code;
  const dir = String(p.dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const items = db.prepare(`SELECT * FROM v_items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${sort} ${dir}, ${p.sort === 'stock_no' ? 'stock_no COLLATE NOCASE, ' : ''}id ASC`).all(...args);
  const summary = items.reduce((s, i) => ({ count: s.count + 1, quantity: s.quantity + i.quantity, value: s.value + i.total_value }), { count: 0, quantity: 0, value: 0 });
  summary.value = Math.round(summary.value * 100) / 100;
  return { items, summary };
}

function itemDetail(id) {
  const item = mustGetItem(id);
  const transactions = db.prepare('SELECT * FROM transactions WHERE item_id = ? ORDER BY txn_date DESC, id DESC LIMIT 300').all(id);
  const borrows = db.prepare('SELECT * FROM borrows WHERE item_id = ? AND returned < quantity ORDER BY date_borrowed').all(id);
  return { item, transactions, borrows };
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

  const stock_no = text(b.stock_no);
  if (stock_no.length > 20) e.stock_no = 'Stock number is too long (max 20 characters).';
  else if (stock_no) {
    const taken = db.prepare('SELECT item_code, name FROM items WHERE stock_no = ? COLLATE NOCASE AND id <> ?').get(stock_no, id || 0);
    if (taken) e.stock_no = `Stock number ${stock_no} is already used by ${taken.name}.`;
  }
  const card_item = text(b.card_item);
  if (card_item.length > 120) e.card_item = 'Too long (max 120 characters).';

  if (!e.name && !e.category) {
    const dup = db.prepare('SELECT id, item_code FROM items WHERE name = ? COLLATE NOCASE AND category = ? AND location = ? COLLATE NOCASE AND id <> ?')
      .get(name, cat, location, id || 0);
    if (dup) e.name = `An item with the same name, category and location already exists (${dup.item_code}). Use Stock In to add quantity.`;
  }
  if (Object.keys(e).length) invalid(e);
  return { name, category: cat, description, quantity, unit, unit_cost, date_acquired, location, condition, reorder_level, remarks, stock_no: stock_no || null, card_item };
}

function addTxn(it, type, change, before, after, date, party, reference, remarks, borrowId = null) {
  db.prepare(`INSERT INTO transactions (item_id, item_code, item_name, category, unit, type, qty_change, qty_before, qty_after,
              txn_date, party, reference, remarks, borrow_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(it.id, it.item_code, it.name, it.category, it.unit, type, change, before, after, date, party || '', reference || '', remarks || '', borrowId, now());
}
const setQty = (id, q) => db.prepare('UPDATE items SET quantity = ?, updated_at = ? WHERE id = ?').run(q, now(), id);

function createItem(body) {
  const v = validateItem(body, { creating: true });
  return tx(() => {
    const ts = now();
    const r = db.prepare(`INSERT INTO items (name, category, description, quantity, unit, unit_cost, date_acquired, location, condition,
        reorder_level, remarks, stock_no, card_item, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(v.name, v.category, v.description, v.quantity, v.unit, v.unit_cost, v.date_acquired, v.location, v.condition, v.reorder_level, v.remarks, v.stock_no, v.card_item, ts, ts);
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
  date_acquired: 'date acquired', location: 'location', condition: 'condition', reorder_level: 'reorder level', remarks: 'remarks',
  stock_no: 'stock number', card_item: 'stock card name'
};
function updateItem(id, body) {
  const before = mustGetItem(id);
  const v = validateItem(body, { creating: false, id });
  return tx(() => {
    db.prepare(`UPDATE items SET name=?, category=?, description=?, unit=?, unit_cost=?, date_acquired=?, location=?, condition=?,
        reorder_level=?, remarks=?, stock_no=?, card_item=?, updated_at=? WHERE id=?`)
      .run(v.name, v.category, v.description, v.unit, v.unit_cost, v.date_acquired, v.location, v.condition, v.reorder_level, v.remarks, v.stock_no, v.card_item, now(), id);
    const changed = Object.keys(FIELD_LABELS).filter((k) => String(before[k] ?? '') !== String(v[k] ?? '')).map((k) => FIELD_LABELS[k]);
    const item = getItem(id);
    log('item', 'Item information updated', `${label(item)}${changed.length ? ' - changed ' + changed.join(', ') : ' - no changes'}`);
    return item;
  });
}

function deleteItem(id) {
  const it = mustGetItem(id);
  if (it.borrowed > 0) throw new HttpError(409, `Cannot delete: ${it.borrowed} ${it.unit} of this item is still borrowed. Record the return first.`);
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
// BORROWING
// =====================================================================
const borrowStatus = (b) => (b.returned >= b.quantity ? 'Returned' : b.returned > 0 ? 'Partially Returned' : 'Borrowed');

function listBorrows(p = {}) {
  const where = [], args = [];
  if (p.status === 'open') where.push('b.returned < b.quantity');
  else if (p.status === 'returned') where.push('b.returned >= b.quantity');
  const q = text(p.q);
  if (q) {
    where.push("(COALESCE(i.name, b.item_name) LIKE ? ESCAPE '\\' OR b.item_code LIKE ? ESCAPE '\\' OR b.borrower LIKE ? ESCAPE '\\' OR b.office LIKE ? ESCAPE '\\')");
    args.push(like(q), like(q), like(q), like(q));
  }
  const t = today();
  const rows = db.prepare(`SELECT b.*, COALESCE(i.name, b.item_name) AS name, COALESCE(i.unit, b.unit) AS unit
      FROM borrows b LEFT JOIN items i ON i.id = b.item_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (b.returned >= b.quantity), b.date_borrowed DESC, b.id DESC`).all(...args);
  return rows.map((b) => ({ ...b, balance: b.quantity - b.returned, status: borrowStatus(b), overdue: !!(b.expected_return && b.returned < b.quantity && b.expected_return < t) }));
}

function borrowItem(body) {
  const e = {};
  const itemId = toInt(body.item_id);
  if (!(itemId > 0)) e.item_pick = 'Select an item from the list.';
  const quantity = toInt(body.quantity);
  if (!(quantity >= 1 && quantity <= 1000000)) e.quantity = 'Enter a whole number of at least 1.';
  const borrower = text(body.borrower);
  if (!borrower) e.borrower = 'Enter the name of the borrower.';
  else if (borrower.length > 120) e.borrower = 'Too long (max 120 characters).';
  const office = text(body.office);
  if (office.length > 120) e.office = 'Too long (max 120 characters).';
  const date = text(body.date) || today();
  if (!isDate(date)) e.date = 'Enter a valid date.';
  else if (date > today()) e.date = 'Date cannot be in the future.';
  const expected = text(body.expected_return);
  if (expected) {
    if (!isDate(expected)) e.expected_return = 'Enter a valid date.';
    else if (!e.date && expected < date) e.expected_return = 'Expected return cannot be before the borrow date.';
  }
  const remarks = text(body.remarks);
  if (remarks.length > 300) e.remarks = 'Too long (max 300 characters).';
  if (Object.keys(e).length) invalid(e);
  return tx(() => {
    const it = mustGetItem(itemId);
    if (quantity > it.quantity) invalid({ quantity: `Only ${it.quantity} ${it.unit} available to lend.` });
    const after = it.quantity - quantity;
    setQty(it.id, after);
    const r = db.prepare(`INSERT INTO borrows (item_id, item_code, item_name, unit, borrower, office, quantity, returned, date_borrowed,
        expected_return, remarks, created_at) VALUES (?,?,?,?,?,?,?,0,?,?,?,?)`)
      .run(it.id, it.item_code, it.name, it.unit, borrower, office, quantity, date, expected || null, remarks, now());
    addTxn(it, 'BORROW', -quantity, it.quantity, after, date, borrower + (office ? ` (${office})` : ''), '', remarks, Number(r.lastInsertRowid));
    log('borrow', 'Item borrowed', `${label(it)}: ${quantity} ${it.unit} borrowed by ${borrower}${office ? ' (' + office + ')' : ''}`);
    return { item: getItem(it.id), borrow_id: Number(r.lastInsertRowid) };
  });
}

function returnItem(borrowId, body) {
  const e = {};
  const quantity = toInt(body.quantity);
  const date = text(body.date) || today();
  if (!isDate(date)) e.date = 'Enter a valid date.';
  else if (date > today()) e.date = 'Date cannot be in the future.';
  const remarks = text(body.remarks);
  if (remarks.length > 300) e.remarks = 'Too long (max 300 characters).';
  if (!(quantity >= 1)) e.quantity = 'Enter a whole number of at least 1.';
  if (Object.keys(e).length) invalid(e);
  return tx(() => {
    const b = db.prepare('SELECT * FROM borrows WHERE id = ?').get(borrowId);
    if (!b) throw new HttpError(404, 'Borrow record not found.');
    const outstanding = b.quantity - b.returned;
    if (outstanding <= 0) throw new HttpError(409, 'This record has already been fully returned.');
    if (quantity > outstanding) invalid({ quantity: `Only ${outstanding} ${b.unit} still outstanding.` });
    if (date < b.date_borrowed) invalid({ date: 'Return date cannot be before the borrow date.' });
    const it = mustGetItem(b.item_id);
    const after = it.quantity + quantity;
    setQty(it.id, after);
    db.prepare('UPDATE borrows SET returned = returned + ? WHERE id = ?').run(quantity, borrowId);
    addTxn(it, 'RETURN', quantity, it.quantity, after, date, b.borrower + (b.office ? ` (${b.office})` : ''), '', remarks, borrowId);
    log('borrow', 'Item returned', `${label(it)}: ${quantity} ${it.unit} returned by ${b.borrower}${outstanding - quantity > 0 ? ` (${outstanding - quantity} still out)` : ''}`);
    return { item: getItem(it.id) };
  });
}

// =====================================================================
// LISTS: transactions, activity
// =====================================================================
function listTransactions(p = {}) {
  const where = [], args = [];
  if (['INITIAL', 'IN', 'OUT', 'ADJUST', 'BORROW', 'RETURN'].includes(p.type)) { where.push('t.type = ?'); args.push(p.type); }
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
    const list = types.split(',').filter((x) => ['INITIAL', 'IN', 'OUT', 'ADJUST', 'BORROW', 'RETURN'].includes(x));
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
      COALESCE(SUM(status = 'Out of Stock'), 0) AS out_of_stock, COALESCE(SUM(status = 'Borrowed'), 0) AS fully_borrowed,
      COALESCE(SUM(borrowed > 0), 0) AS items_on_loan, COALESCE(SUM(quantity), 0) AS quantity,
      COALESCE(SUM(borrowed), 0) AS units_on_loan, COALESCE(SUM(total_value), 0) AS value FROM v_items`).get();
  const open = db.prepare('SELECT COUNT(*) AS n FROM borrows WHERE returned < quantity').get().n;
  const overdue = db.prepare('SELECT COUNT(*) AS n FROM borrows WHERE returned < quantity AND expected_return IS NOT NULL AND expected_return < ?').get(today()).n;
  const lowest = db.prepare(`SELECT id, item_code, name, unit, quantity, reorder_level, status, borrowed FROM v_items
      WHERE status IN ('Out of Stock','Low Stock') ORDER BY quantity ASC, name COLLATE NOCASE LIMIT 8`).all();
  const recent = db.prepare('SELECT * FROM activity_log WHERE kind <> ? ORDER BY id DESC LIMIT 8').all('security');
  const categories = db.prepare(`SELECT category, COUNT(*) AS items, SUM(quantity) AS quantity, SUM(total_value) AS value
      FROM v_items GROUP BY category ORDER BY value DESC LIMIT 8`).all();
  return {
    totals: { ...s, open_borrows: open, overdue },
    status: { Available: s.available, 'Low Stock': s.low, 'Out of Stock': s.out_of_stock, Borrowed: s.fully_borrowed },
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
  HttpError, invalid, CONDITIONS, log, text, isDate, toInt, like, peso, categoryNames, getItem, label,
  listItems, itemDetail, createItem, updateItem, deleteItem,
  stockIn, stockOut, adjustStock, listBorrows, borrowItem, returnItem,
  listTransactions, listActivity, dashboard,
  getSettings, getSettingsBundle, updateSettings, addCategory, deleteCategory, changePassword
};
