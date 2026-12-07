'use strict';
/**
 * OPTIONAL: loads sample inventory so you can try the system.   Usage:  node seed.js
 * Safe to skip in production. It refuses to run if items already exist.
 */
const { db, today } = require('./lib/db');
const S = require('./lib/services');

if (db.prepare('SELECT COUNT(*) AS n FROM items').get().n > 0) {
  console.log('Items already exist - sample data not loaded.');
  process.exit(0);
}

const d = (daysAgo) => { const t = new Date(today() + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - daysAgo); return t.toISOString().slice(0, 10); };

const sample = [
  ['Bond Paper A4 (80gsm)', 'Office Supplies', 'ream', 245, 120, 'Supply Room A', 'Good', 20, 150],
  ['Bond Paper Long (80gsm)', 'Office Supplies', 'ream', 265, 30, 'Supply Room A', 'Good', 20, 120],
  ['Ballpoint Pen, Black', 'Office Supplies', 'box', 180, 14, 'Supply Room A', 'Good', 10, 90],
  ['Folder, Long, Brown', 'Office Supplies', 'pack', 95, 40, 'Supply Room A', 'Good', 15, 60],
  ['Stapler, Heavy Duty', 'Office Equipment', 'pc', 450, 8, 'Supply Room B', 'Good', 3, 200],
  ['Printer Ink, Black (Epson 003)', 'ICT Supplies', 'bottle', 320, 8, 'ICT Cabinet', 'Good', 6, 80],
  ['Printer Ink, Cyan (Epson 003)', 'ICT Supplies', 'bottle', 320, 4, 'ICT Cabinet', 'Good', 4, 80],
  ['Laptop, 14-inch', 'ICT Equipment', 'unit', 38500, 3, 'GSU Storage', 'Excellent', 1, 300],
  ['Wireless Mouse', 'ICT Equipment', 'pc', 380, 15, 'ICT Cabinet', 'Good', 5, 100],
  ['UPS 650VA', 'ICT Equipment', 'unit', 2850, 4, 'GSU Storage', 'Good', 2, 240],
  ['Floor Wax, 3.5 L', 'Janitorial Supplies', 'gallon', 650, 3, 'Janitor Room', 'Good', 5, 45],
  ['Liquid Hand Soap, 1 L', 'Janitorial Supplies', 'bottle', 135, 22, 'Janitor Room', 'Good', 10, 30],
  ['Broom, Soft (Walis Tambo)', 'Janitorial Supplies', 'pc', 110, 9, 'Janitor Room', 'Fair', 5, 200],
  ['LED Bulb 9W', 'Electrical Supplies', 'pc', 85, 30, 'Maintenance Room', 'Good', 12, 70],
  ['Extension Cord, 5 m', 'Electrical Supplies', 'pc', 420, 7, 'Maintenance Room', 'Good', 4, 110],
  ['Monobloc Chair, White', 'Furniture and Fixtures', 'pc', 295, 35, 'GSU Storage', 'Good', 10, 400],
  ['Steel Cabinet, 4-Layer', 'Furniture and Fixtures', 'unit', 9800, 2, 'GSU Storage', 'Fair', 1, 500],
  ['Hammer, Claw', 'Tools and Hardware', 'pc', 240, 5, 'Maintenance Room', 'Good', 2, 320],
  ['Cordless Drill', 'Tools and Hardware', 'unit', 3600, 2, 'Maintenance Room', 'Excellent', 1, 150],
  ['First Aid Kit, Standard', 'First Aid and Medical Supplies', 'set', 780, 4, 'Admin Office', 'Good', 2, 60]
];

const ids = {};
for (const [name, category, unit, cost, qty, location, condition, reorder, ago] of sample) {
  const it = S.createItem({ name, category, unit, unit_cost: cost, quantity: qty, location, condition, reorder_level: reorder, date_acquired: d(ago), description: '', remarks: '' });
  ids[name] = it.id;
}
// a few movements so the history, reports and dashboard have content
S.stockIn({ item_id: ids['Bond Paper A4 (80gsm)'], quantity: 40, date: d(20), party: 'ABC Trading', reference: 'DR-1042', remarks: 'Quarterly delivery' });
S.stockOut({ item_id: ids['Bond Paper A4 (80gsm)'], quantity: 25, date: d(12), party: 'Legal Division', reference: 'RIS-2026-031', remarks: '' });
S.stockOut({ item_id: ids['Bond Paper Long (80gsm)'], quantity: 14, date: d(9), party: 'Records Section', reference: 'RIS-2026-034', remarks: '' });
S.stockOut({ item_id: ids['Printer Ink, Black (Epson 003)'], quantity: 3, date: d(5), party: 'ARBDO Office', reference: 'RIS-2026-040', remarks: '' });
S.stockOut({ item_id: ids['Printer Ink, Cyan (Epson 003)'], quantity: 4, date: d(2), party: 'Planning Unit', reference: 'RIS-2026-044', remarks: '' });
S.stockOut({ item_id: ids['Liquid Hand Soap, 1 L'], quantity: 6, date: d(3), party: 'Janitorial Staff', reference: '', remarks: 'Monthly allocation' });
S.adjustStock({ item_id: ids['Hammer, Claw'], new_quantity: 4, date: d(1), remarks: 'Physical count - 1 unit missing' });
const b1 = S.borrowItem({ item_id: ids['Cordless Drill'], quantity: 1, borrower: 'Juan Dela Cruz', office: 'Maintenance', date: d(6), expected_return: d(1), remarks: 'Repair of cabinets' });
S.borrowItem({ item_id: ids['Laptop, 14-inch'], quantity: 2, borrower: 'Maria Santos', office: 'PARPO Office', date: d(4), expected_return: d(-10), remarks: 'Field work' });
const b3 = S.borrowItem({ item_id: ids['Extension Cord, 5 m'], quantity: 3, borrower: 'Pedro Reyes', office: 'Planning Unit', date: d(10), expected_return: d(3), remarks: '' });
S.returnItem(b3.borrow_id, { quantity: 2, date: d(2), remarks: 'One cord still in use' });
void b1;
console.log(`Loaded ${sample.length} sample items with stock movements and borrow records.`);
