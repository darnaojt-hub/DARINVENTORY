'use strict';
/**
 * Tables and columns for RIS slips (Requisition and Issue Slip) and the official COA forms.
 * Safe to run on every start: adds only what is missing, never removes data.
 */
module.exports = function applyRisSchema(db) {
  const has = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  const add = (table, column, def) => { if (!has(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`); };

  add('items', 'stock_no', 'TEXT');                          // official stock number, e.g. 156, 87C, PPE-04
  add('items', 'card_item', "TEXT NOT NULL DEFAULT ''");     // "Item" line on the stock card when it differs from the name

  db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_items_stock_no ON items(stock_no COLLATE NOCASE) WHERE stock_no IS NOT NULL AND stock_no <> '';

CREATE TABLE IF NOT EXISTS ris (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ris_no        TEXT NOT NULL,
  ris_date      TEXT NOT NULL,                       -- date issued / received
  period        TEXT NOT NULL,                       -- YYYY-MM, the RSMI it belongs to
  division      TEXT NOT NULL DEFAULT '',
  office        TEXT NOT NULL DEFAULT '',            -- name written on the stock cards
  rcc           TEXT NOT NULL DEFAULT '',            -- responsibility center code
  purpose       TEXT NOT NULL DEFAULT '',
  requested_by  TEXT NOT NULL DEFAULT '', requested_pos TEXT NOT NULL DEFAULT '',
  approved_by   TEXT NOT NULL DEFAULT '', approved_pos  TEXT NOT NULL DEFAULT '',
  issued_by     TEXT NOT NULL DEFAULT '', issued_pos    TEXT NOT NULL DEFAULT '',
  received_by   TEXT NOT NULL DEFAULT '', received_pos  TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','VOID')),
  imported      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ris_no ON ris(ris_no COLLATE NOCASE) WHERE status <> 'VOID';
CREATE INDEX IF NOT EXISTS idx_ris_period ON ris(period);

CREATE TABLE IF NOT EXISTS ris_lines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ris_id        INTEGER NOT NULL REFERENCES ris(id) ON DELETE CASCADE,
  line_no       INTEGER NOT NULL,
  item_id       INTEGER REFERENCES items(id) ON DELETE SET NULL,
  stock_no      TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL,
  unit          TEXT NOT NULL DEFAULT '',
  qty_requested INTEGER NOT NULL CHECK (qty_requested >= 0),
  available     INTEGER NOT NULL DEFAULT 0,          -- Stock Available? 1 = Yes, 0 = No
  qty_issued    INTEGER NOT NULL DEFAULT 0 CHECK (qty_issued >= 0),
  direct        INTEGER NOT NULL DEFAULT 0,          -- direct issuance: on the slip only, not from stock, not in the RSMI
  unposted      INTEGER NOT NULL DEFAULT 0,          -- imported line with no matching stock card entry
  unit_cost     REAL NOT NULL DEFAULT 0,             -- cost at the time of issue
  remarks       TEXT NOT NULL DEFAULT '',
  txn_id        INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ris_lines_ris ON ris_lines(ris_id);
CREATE INDEX IF NOT EXISTS idx_ris_lines_item ON ris_lines(item_id);
`);

  const defaults = {
    entity_name: 'Department of Agrarian Reform', card_entity: 'DEPARTMENT OF AGRARIAN REFORM - BATANGAS', fund_cluster: '01',
    approved_by: '', approved_pos: '', issued_by: '', issued_pos: '', custodian: '', accounting_staff: ''
  };
  const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaults)) ins.run(k, v);
};
