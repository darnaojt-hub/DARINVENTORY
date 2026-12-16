'use strict';
/**
 * Database layer (SQLite via Node's built-in node:sqlite - no external packages).
 * Creates the schema on first run and seeds the single administrator account.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'gsu.db');
const TZ = process.env.APP_TZ || 'Asia/Manila';

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS admin (
  id            INTEGER PRIMARY KEY CHECK (id = 1),      -- exactly one administrator, ever
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  must_change   INTEGER NOT NULL DEFAULT 1,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  item_code     TEXT UNIQUE,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  quantity      INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),   -- on hand, can never be negative
  unit          TEXT NOT NULL,
  unit_cost     REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  date_acquired TEXT NOT NULL,
  location      TEXT NOT NULL DEFAULT '',
  condition     TEXT NOT NULL DEFAULT 'Good',
  reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
  remarks       TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS borrows (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id         INTEGER REFERENCES items(id) ON DELETE SET NULL,
  item_code       TEXT NOT NULL,
  item_name       TEXT NOT NULL,
  unit            TEXT NOT NULL,
  borrower        TEXT NOT NULL,
  office          TEXT NOT NULL DEFAULT '',
  quantity        INTEGER NOT NULL CHECK (quantity > 0),
  returned        INTEGER NOT NULL DEFAULT 0 CHECK (returned >= 0 AND returned <= quantity),
  date_borrowed   TEXT NOT NULL,
  expected_return TEXT,
  remarks         TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER REFERENCES items(id) ON DELETE SET NULL,
  item_code  TEXT NOT NULL,
  item_name  TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT '',
  unit       TEXT NOT NULL DEFAULT '',
  type       TEXT NOT NULL CHECK (type IN ('INITIAL','IN','OUT','ADJUST','BORROW','RETURN')),
  qty_change INTEGER NOT NULL,
  qty_before INTEGER NOT NULL,
  qty_after  INTEGER NOT NULL CHECK (qty_after >= 0),
  txn_date   TEXT NOT NULL,
  party      TEXT NOT NULL DEFAULT '',
  reference  TEXT NOT NULL DEFAULT '',
  remarks    TEXT NOT NULL DEFAULT '',
  borrow_id  INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  action     TEXT NOT NULL,
  details    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);
CREATE INDEX IF NOT EXISTS idx_txn_item ON transactions(item_id);
CREATE INDEX IF NOT EXISTS idx_txn_date ON transactions(txn_date);
CREATE INDEX IF NOT EXISTS idx_txn_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_borrow_item ON borrows(item_id);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);

-- Items with computed "borrowed" (units currently on loan), total value and status.
CREATE VIEW IF NOT EXISTS v_items AS
SELECT i.*,
       COALESCE(b.out_qty, 0)        AS borrowed,
       i.quantity * i.unit_cost      AS total_value,
       CASE
         WHEN i.quantity = 0 AND COALESCE(b.out_qty, 0) > 0 THEN 'Borrowed'
         WHEN i.quantity = 0                                 THEN 'Out of Stock'
         WHEN i.quantity <= i.reorder_level                  THEN 'Low Stock'
         ELSE 'Available'
       END AS status
FROM items i
LEFT JOIN (SELECT item_id, SUM(quantity - returned) AS out_qty
           FROM borrows WHERE returned < quantity GROUP BY item_id) b
       ON b.item_id = i.id;
`);

// ---------- helpers ----------
const now = () => new Date().toISOString();
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

const SCRYPT = { N: 16384, r: 8, p: 1 };
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(password, stored) {
  try {
    const [alg, saltHex, hashHex] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length, SCRYPT);
    return crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

// ---------- first-run seed ----------
const DEFAULT_CATEGORIES = [
  'Office Supplies', 'Janitorial Supplies', 'ICT Equipment', 'ICT Supplies', 'Office Equipment',
  'Furniture and Fixtures', 'Electrical Supplies', 'Tools and Hardware', 'Vehicle Parts and Supplies',
  'First Aid and Medical Supplies', 'Others'
];
const DEFAULT_SETTINGS = {
  prepared_by: 'GSU Administrator',
  prepared_by_position: 'General Services Unit',
  noted_by: '',
  noted_by_position: ''
};

if (!db.prepare('SELECT 1 FROM admin WHERE id = 1').get()) {
  // Default administrator (single account). Must be changed from Settings after first login.
  db.prepare('INSERT INTO admin (id, username, password_hash, must_change, updated_at) VALUES (1, ?, ?, 1, ?)')
    .run('GSU', hashPassword('GSU@2026'), now());
}
if (db.prepare('SELECT COUNT(*) AS n FROM categories').get().n === 0) {
  const ins = db.prepare('INSERT INTO categories (name) VALUES (?)');
  DEFAULT_CATEGORIES.forEach((c) => ins.run(c));
}
require('./ris-schema')(db);
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, v);
}

require('./admin-reset')(db, { hashPassword, verifyPassword, now });

module.exports = { db, tx, now, today, hashPassword, verifyPassword, DB_PATH, TZ };
