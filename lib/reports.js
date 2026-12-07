'use strict';
/**
 * Report generation. Every report returns the same structure so the browser (preview, print, PDF)
 * and the server (Excel) render identical content:
 *   { type, title, filters[], columns[], rows[], totals:{values}|null, count, generated_at }
 */
const { db, now } = require('./db');
const { HttpError, text, isDate, like } = require('./services');

const TITLES = {
  summary: 'Inventory Summary Report',
  list: 'Complete Inventory List',
  stock_in: 'Stock In Report',
  stock_out: 'Stock Out Report',
  borrowed: 'Borrowed Items Report',
  returned: 'Returned Items Report',
  low_stock: 'Low Stock Report',
  out_of_stock: 'Out of Stock Report',
  valuation: 'Inventory Valuation Report'
};

const fmtDate = (iso) => {
  if (!isDate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

function params(p) {
  return {
    from: isDate(p.from) ? p.from : '',
    to: isDate(p.to) ? p.to : '',
    category: text(p.category),
    q: text(p.q)
  };
}

function filterLines(p, dateLabel) {
  const lines = [];
  lines.push(p.from || p.to ? `${dateLabel}: ${p.from ? fmtDate(p.from) : 'Beginning'} to ${p.to ? fmtDate(p.to) : 'Present'}` : `${dateLabel}: All dates`);
  lines.push(`Category: ${p.category || 'All categories'}`);
  if (p.q) lines.push(`Item search: "${p.q}"`);
  return lines;
}

// WHERE builders -------------------------------------------------------
function itemWhere(p, extra = []) {
  const w = [...extra], a = [];
  if (p.category) { w.push('category = ?'); a.push(p.category); }
  if (p.q) { w.push("(name LIKE ? ESCAPE '\\' OR item_code LIKE ? ESCAPE '\\')"); a.push(like(p.q), like(p.q)); }
  if (p.from) { w.push('date_acquired >= ?'); a.push(p.from); }
  if (p.to) { w.push('date_acquired <= ?'); a.push(p.to); }
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', args: a };
}
function txnWhere(p, types) {
  const w = [`t.type IN (${types.map(() => '?').join(',')})`], a = [...types];
  if (p.category) { w.push('COALESCE(i.category, t.category) = ?'); a.push(p.category); }
  if (p.q) { w.push("(COALESCE(i.name, t.item_name) LIKE ? ESCAPE '\\' OR t.item_code LIKE ? ESCAPE '\\')"); a.push(like(p.q), like(p.q)); }
  if (p.from) { w.push('t.txn_date >= ?'); a.push(p.from); }
  if (p.to) { w.push('t.txn_date <= ?'); a.push(p.to); }
  return { sql: 'WHERE ' + w.join(' AND '), args: a };
}

const sum = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
const round2 = (n) => Math.round(n * 100) / 100;

// Column helper: w = relative width weight
const col = (key, label, type = 'text', w = 1) => ({ key, label, type, w });

function build(type, raw) {
  if (!TITLES[type]) throw new HttpError(404, 'Unknown report type.');
  const p = params(raw);
  let columns, rows, totals = null, filters;

  switch (type) {
    case 'summary': {
      const { sql, args } = itemWhere(p);
      rows = db.prepare(`SELECT category, COUNT(*) AS items, SUM(quantity) AS quantity, SUM(borrowed) AS borrowed,
          SUM(total_value) AS total_value, SUM(status = 'Low Stock') AS low, SUM(status = 'Out of Stock') AS out_of_stock
          FROM v_items ${sql} GROUP BY category ORDER BY category COLLATE NOCASE`).all(...args);
      columns = [col('category', 'Category', 'text', 3), col('items', 'No. of Items', 'int'), col('quantity', 'Qty on Hand', 'int'),
        col('borrowed', 'Qty Borrowed', 'int'), col('low', 'Low Stock Items', 'int'), col('out_of_stock', 'Out of Stock Items', 'int'),
        col('total_value', 'Total Value', 'money', 1.5)];
      totals = { items: sum(rows, 'items'), quantity: sum(rows, 'quantity'), borrowed: sum(rows, 'borrowed'), low: sum(rows, 'low'),
        out_of_stock: sum(rows, 'out_of_stock'), total_value: round2(sum(rows, 'total_value')) };
      filters = filterLines(p, 'Date acquired');
      break;
    }
    case 'list': {
      const { sql, args } = itemWhere(p);
      rows = db.prepare(`SELECT * FROM v_items ${sql} ORDER BY category COLLATE NOCASE, name COLLATE NOCASE`).all(...args);
      columns = [col('item_code', 'Item ID', 'text', 1.1), col('name', 'Item Name', 'text', 2.6), col('category', 'Category', 'text', 1.7),
        col('location', 'Location', 'text', 1.4), col('condition', 'Condition', 'text', 1), col('quantity', 'Qty', 'int', 0.7),
        col('unit', 'Unit', 'text', 0.7), col('unit_cost', 'Unit Cost', 'money', 1.1), col('total_value', 'Total Value', 'money', 1.3),
        col('status', 'Status', 'text', 1.1)];
      totals = { quantity: sum(rows, 'quantity'), total_value: round2(sum(rows, 'total_value')) };
      filters = filterLines(p, 'Date acquired');
      break;
    }
    case 'stock_in': {
      const { sql, args } = txnWhere(p, ['IN', 'INITIAL']);
      rows = db.prepare(`SELECT t.txn_date AS date, t.item_code, COALESCE(i.name, t.item_name) AS name, COALESCE(i.category, t.category) AS category,
          t.qty_change AS quantity, COALESCE(i.unit, t.unit) AS unit, t.type, t.party, t.reference, t.remarks
          FROM transactions t LEFT JOIN items i ON i.id = t.item_id ${sql} ORDER BY t.txn_date, t.id`).all(...args);
      rows.forEach((r) => { r.source = r.type === 'INITIAL' ? 'Initial stock' : r.party; });
      columns = [col('date', 'Date', 'date', 1), col('item_code', 'Item ID', 'text', 1), col('name', 'Item Name', 'text', 2.4),
        col('category', 'Category', 'text', 1.6), col('quantity', 'Qty', 'int', 0.7), col('unit', 'Unit', 'text', 0.7),
        col('source', 'Received From', 'text', 1.6), col('reference', 'Reference', 'text', 1.1), col('remarks', 'Remarks', 'text', 1.8)];
      totals = { quantity: sum(rows, 'quantity') };
      filters = filterLines(p, 'Period');
      break;
    }
    case 'stock_out': {
      const { sql, args } = txnWhere(p, ['OUT']);
      rows = db.prepare(`SELECT t.txn_date AS date, t.item_code, COALESCE(i.name, t.item_name) AS name, COALESCE(i.category, t.category) AS category,
          -t.qty_change AS quantity, COALESCE(i.unit, t.unit) AS unit, t.party, t.reference, t.remarks
          FROM transactions t LEFT JOIN items i ON i.id = t.item_id ${sql} ORDER BY t.txn_date, t.id`).all(...args);
      columns = [col('date', 'Date', 'date', 1), col('item_code', 'Item ID', 'text', 1), col('name', 'Item Name', 'text', 2.4),
        col('category', 'Category', 'text', 1.6), col('quantity', 'Qty', 'int', 0.7), col('unit', 'Unit', 'text', 0.7),
        col('party', 'Released To', 'text', 1.6), col('reference', 'Reference', 'text', 1.1), col('remarks', 'Remarks', 'text', 1.8)];
      totals = { quantity: sum(rows, 'quantity') };
      filters = filterLines(p, 'Period');
      break;
    }
    case 'borrowed': {
      const w = [], a = [];
      if (p.category) { w.push('i.category = ?'); a.push(p.category); }
      if (p.q) { w.push("(COALESCE(i.name, b.item_name) LIKE ? ESCAPE '\\' OR b.item_code LIKE ? ESCAPE '\\')"); a.push(like(p.q), like(p.q)); }
      if (p.from) { w.push('b.date_borrowed >= ?'); a.push(p.from); }
      if (p.to) { w.push('b.date_borrowed <= ?'); a.push(p.to); }
      rows = db.prepare(`SELECT b.date_borrowed AS date, b.item_code, COALESCE(i.name, b.item_name) AS name, b.quantity, COALESCE(i.unit, b.unit) AS unit,
          b.borrower, b.office, b.expected_return, b.returned, (b.quantity - b.returned) AS balance,
          CASE WHEN b.returned >= b.quantity THEN 'Returned' WHEN b.returned > 0 THEN 'Partially Returned' ELSE 'Borrowed' END AS status
          FROM borrows b LEFT JOIN items i ON i.id = b.item_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
          ORDER BY b.date_borrowed, b.id`).all(...a);
      columns = [col('date', 'Date Borrowed', 'date', 1.1), col('item_code', 'Item ID', 'text', 1), col('name', 'Item Name', 'text', 2.2),
        col('quantity', 'Qty', 'int', 0.6), col('unit', 'Unit', 'text', 0.7), col('borrower', 'Borrower', 'text', 1.5), col('office', 'Office', 'text', 1.4),
        col('expected_return', 'Expected Return', 'date', 1.1), col('returned', 'Returned', 'int', 0.8), col('balance', 'Balance', 'int', 0.8),
        col('status', 'Status', 'text', 1.2)];
      totals = { quantity: sum(rows, 'quantity'), returned: sum(rows, 'returned'), balance: sum(rows, 'balance') };
      filters = filterLines(p, 'Date borrowed');
      break;
    }
    case 'returned': {
      const w = ["t.type = 'RETURN'"], a = [];
      if (p.category) { w.push('COALESCE(i.category, t.category) = ?'); a.push(p.category); }
      if (p.q) { w.push("(COALESCE(i.name, t.item_name) LIKE ? ESCAPE '\\' OR t.item_code LIKE ? ESCAPE '\\')"); a.push(like(p.q), like(p.q)); }
      if (p.from) { w.push('t.txn_date >= ?'); a.push(p.from); }
      if (p.to) { w.push('t.txn_date <= ?'); a.push(p.to); }
      rows = db.prepare(`SELECT t.txn_date AS date, t.item_code, COALESCE(i.name, t.item_name) AS name, t.qty_change AS quantity, COALESCE(i.unit, t.unit) AS unit,
          COALESCE(b.borrower, t.party) AS borrower, COALESCE(b.office, '') AS office, b.date_borrowed, t.remarks
          FROM transactions t LEFT JOIN items i ON i.id = t.item_id LEFT JOIN borrows b ON b.id = t.borrow_id
          WHERE ${w.join(' AND ')} ORDER BY t.txn_date, t.id`).all(...a);
      columns = [col('date', 'Date Returned', 'date', 1.1), col('item_code', 'Item ID', 'text', 1), col('name', 'Item Name', 'text', 2.3),
        col('quantity', 'Qty', 'int', 0.6), col('unit', 'Unit', 'text', 0.7), col('borrower', 'Returned By', 'text', 1.6), col('office', 'Office', 'text', 1.4),
        col('date_borrowed', 'Date Borrowed', 'date', 1.1), col('remarks', 'Remarks', 'text', 1.8)];
      totals = { quantity: sum(rows, 'quantity') };
      filters = filterLines(p, 'Date returned');
      break;
    }
    case 'low_stock': {
      const { sql, args } = itemWhere(p, ['quantity > 0', 'quantity <= reorder_level']);
      rows = db.prepare(`SELECT * FROM v_items ${sql} ORDER BY quantity, name COLLATE NOCASE`).all(...args);
      columns = [col('item_code', 'Item ID', 'text', 1.1), col('name', 'Item Name', 'text', 2.6), col('category', 'Category', 'text', 1.7),
        col('location', 'Location', 'text', 1.5), col('quantity', 'Qty on Hand', 'int', 0.9), col('reorder_level', 'Reorder Level', 'int', 0.9),
        col('unit', 'Unit', 'text', 0.7), col('borrowed', 'Qty Borrowed', 'int', 0.9)];
      totals = { quantity: sum(rows, 'quantity'), borrowed: sum(rows, 'borrowed') };
      filters = filterLines(p, 'Date acquired');
      break;
    }
    case 'out_of_stock': {
      const { sql, args } = itemWhere(p, ['quantity = 0']);
      rows = db.prepare(`SELECT * FROM v_items ${sql} ORDER BY name COLLATE NOCASE`).all(...args);
      columns = [col('item_code', 'Item ID', 'text', 1.1), col('name', 'Item Name', 'text', 2.6), col('category', 'Category', 'text', 1.7),
        col('location', 'Location', 'text', 1.5), col('unit', 'Unit', 'text', 0.7), col('reorder_level', 'Reorder Level', 'int', 0.9),
        col('borrowed', 'Qty Borrowed', 'int', 0.9), col('status', 'Status', 'text', 1.1)];
      totals = { borrowed: sum(rows, 'borrowed') };
      filters = filterLines(p, 'Date acquired');
      break;
    }
    case 'valuation': {
      const { sql, args } = itemWhere(p);
      const items = db.prepare(`SELECT * FROM v_items ${sql} ORDER BY category COLLATE NOCASE, name COLLATE NOCASE`).all(...args);
      rows = [];
      let group = null, gq = 0, gv = 0;
      const flush = () => { if (group !== null) rows.push({ name: `Subtotal - ${group}`, quantity: gq, total_value: round2(gv), _sub: true }); };
      for (const it of items) {
        if (it.category !== group) { flush(); group = it.category; gq = 0; gv = 0; }
        rows.push(it); gq += it.quantity; gv += it.total_value;
      }
      flush();
      columns = [col('item_code', 'Item ID', 'text', 1.1), col('name', 'Item Name', 'text', 2.8), col('category', 'Category', 'text', 1.7),
        col('unit', 'Unit', 'text', 0.7), col('quantity', 'Qty', 'int', 0.8), col('unit_cost', 'Unit Cost', 'money', 1.2),
        col('total_value', 'Total Value (Qty x Unit Cost)', 'money', 1.7)];
      totals = { quantity: sum(items, 'quantity'), total_value: round2(sum(items, 'total_value')) };
      filters = filterLines(p, 'Date acquired');
      rows._count = items.length;
      break;
    }
  }
  const count = rows._count ?? rows.length;
  return { type, title: TITLES[type], filters, columns, rows: [...rows], totals: totals ? { values: totals } : null, count, generated_at: now() };
}

module.exports = { build, TITLES, fmtDate };
