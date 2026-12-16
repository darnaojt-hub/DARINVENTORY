import { get, post, put, del } from '../api.js';
import { state } from '../state.js';
import { $, $$, html, raw, setHtml, icon, field, fmtInt, fmtMoney, fmtDate, todayISO, debounce, statusBadge, emptyHtml, loadingHtml,
  pagerHtml, formModal, viewDialog, confirmDialog, toast, notifyChange } from '../ui.js';
import { txnTable, UNITS } from './shared.js';

const S = { q: '', category: '', status: '', sort: 'stock_no', dir: 'asc', page: 1 };
const SIZE = 15;
const COLS = [
  ['stock_no', 'Stock No.', ''], ['item_code', 'Item ID', 'hide-lg'], ['name', 'Item Name', ''], ['category', 'Category', 'hide-md'], ['quantity', 'Quantity', 'num'],
  ['unit_cost', 'Unit Cost', 'num hide-lg'], ['total_value', 'Total Value', 'num hide-md'], ['location', 'Location', 'hide-lg'], ['status', 'Status', '']
];

export async function render(el, ctx) {
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>Inventory</h2><p>Manage all supplies and equipment records of the General Services Unit.</p></div>
      <button class="btn btn-primary" id="add">${icon('plus')} Add Item</button></div>
    <section class="card">
      <div class="toolbar" role="search">
        <div class="searchbox">${icon('search')}<input class="input" id="q" type="search" placeholder="Search by stock no., item name or ID" aria-label="Search inventory" value="${S.q}"></div>
        <select class="select" id="cat" aria-label="Filter by category"><option value="">All categories</option>
          ${state.session.categories.map((c) => html`<option ${c === S.category ? raw('selected') : ''}>${c}</option>`)}</select>
        <select class="select" id="status" aria-label="Filter by status"><option value="">All statuses</option>
          ${['Available', 'Low Stock', 'Out of Stock', 'Borrowed'].map((s) => html`<option ${s === S.status ? raw('selected') : ''}>${s}</option>`)}</select>
        <select class="select" id="sortsel" aria-label="Sort by">${COLS.map(([k, l]) => html`<option value="${k}" ${k === S.sort ? raw('selected') : ''}>Sort: ${l}</option>`)}</select>
        <button class="btn btn-secondary" id="dir" aria-label="Toggle sort direction"></button>
      </div>
      <div id="stats" class="stat-row"></div>
      <div id="list">${loadingHtml('Loading inventory...')}</div>
    </section>`);

  let items = [];
  async function load() {
    const data = await get('/api/items', { q: S.q, category: S.category, status: S.status, sort: S.sort, dir: S.dir });
    items = data.items;
    draw(data.summary);
  }

  function draw(summary) {
    $('#dir', el).textContent = S.dir === 'asc' ? 'A → Z' : 'Z → A';
    setHtml($('#stats', el), html`<span><b>${fmtInt(summary.count)}</b> item(s)</span><span><b>${fmtInt(summary.quantity)}</b> units on hand</span><span>Total value <b>${fmtMoney(summary.value)}</b></span>`);
    const pages = Math.max(1, Math.ceil(items.length / SIZE));
    if (S.page > pages) S.page = pages;
    const rows = items.slice((S.page - 1) * SIZE, S.page * SIZE);
    const list = $('#list', el);
    if (!items.length) {
      const filtered = S.q || S.category || S.status;
      setHtml(list, emptyHtml({ icon: 'box', title: filtered ? 'No matching items' : 'No inventory items yet',
        text: filtered ? 'Try a different search or clear the filters.' : 'Add your first item to start tracking stock.',
        action: filtered ? html`<button class="btn btn-secondary" id="clear">Clear filters</button>` : html`<button class="btn btn-primary" data-act="add">${icon('plus')} Add Item</button>` }));
      return;
    }
    setHtml(list, html`<div class="table-wrap"><table class="data"><thead><tr>
      ${COLS.map(([k, l, c]) => html`<th class="${c}" aria-sort="${S.sort === k ? (S.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">
        <button class="sort" data-sort="${k}">${l} <span class="arr" aria-hidden="true">${S.sort === k ? (S.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button></th>`)}
      <th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${rows.map((i) => html`<tr>
        <td><span class="code">${i.stock_no || html`<span class="muted">-</span>`}</span></td><td class="hide-lg"><span class="code">${i.item_code}</span></td>
        <td class="item-name"><b>${i.name}</b><small>${i.condition}${i.description ? ' · ' + i.description.slice(0, 40) + (i.description.length > 40 ? '…' : '') : ''}</small></td>
        <td class="hide-md">${i.category}</td>
        <td class="num">${fmtInt(i.quantity)} <span class="muted small">${i.unit}</span>${i.borrowed ? html`<br><span class="small muted">+${fmtInt(i.borrowed)} on loan</span>` : ''}</td>
        <td class="num hide-lg">${fmtMoney(i.unit_cost)}</td><td class="num hide-md">${fmtMoney(i.total_value)}</td>
        <td class="hide-lg">${i.location || html`<span class="muted">-</span>`}</td><td>${statusBadge(i.status)}</td>
        <td class="actions">
          <button class="icon-btn" data-act="view" data-id="${i.id}" title="View details" aria-label="View ${i.name}">${icon('eye')}</button>
          <button class="icon-btn" data-act="edit" data-id="${i.id}" title="Edit" aria-label="Edit ${i.name}">${icon('edit')}</button>
          <button class="icon-btn" data-act="adjust" data-id="${i.id}" title="Adjust quantity" aria-label="Adjust quantity of ${i.name}">${icon('sliders')}</button>
          <button class="icon-btn danger" data-act="delete" data-id="${i.id}" title="Delete" aria-label="Delete ${i.name}">${icon('trash')}</button></td></tr>`)}</tbody></table></div>
      ${pagerHtml(items.length, S.page, SIZE, 'items')}`);
  }

  const reload = () => load().catch((e) => toast(e.message, 'error'));
  const resetPage = () => { S.page = 1; };
  $('#q', el).addEventListener('input', debounce((e) => { S.q = e.target.value.trim(); resetPage(); reload(); }));
  $('#cat', el).addEventListener('change', (e) => { S.category = e.target.value; resetPage(); reload(); });
  $('#status', el).addEventListener('change', (e) => { S.status = e.target.value; resetPage(); reload(); });
  $('#sortsel', el).addEventListener('change', (e) => { S.sort = e.target.value; resetPage(); reload(); });
  $('#dir', el).addEventListener('click', () => { S.dir = S.dir === 'asc' ? 'desc' : 'asc'; reload(); });
  $('#add', el).addEventListener('click', () => itemModal(null, reload));

  el.addEventListener('click', async (e) => {
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) { const k = sortBtn.dataset.sort; if (S.sort === k) S.dir = S.dir === 'asc' ? 'desc' : 'asc'; else { S.sort = k; S.dir = 'asc'; } $('#sortsel', el).value = S.sort; return reload(); }
    const pg = e.target.closest('[data-page]');
    if (pg) { S.page = Number(pg.dataset.page); draw({ count: items.length, quantity: items.reduce((s, i) => s + i.quantity, 0), value: items.reduce((s, i) => s + i.total_value, 0) }); return window.scrollTo(0, 0); }
    if (e.target.closest('#clear')) { Object.assign(S, { q: '', category: '', status: '', page: 1 }); $('#q', el).value = ''; $('#cat', el).value = ''; $('#status', el).value = ''; return reload(); }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'add') return itemModal(null, reload);
    const item = items.find((i) => i.id === Number(b.dataset.id));
    if (!item) return;
    if (b.dataset.act === 'view') return viewItem(item.id, reload);
    if (b.dataset.act === 'edit') return itemModal(item, reload);
    if (b.dataset.act === 'adjust') return adjustModal(item, reload);
    if (b.dataset.act === 'delete') {
      const ok = await confirmDialog({ title: 'Delete this item?', danger: true, confirmText: 'Delete item',
        message: html`<b>${item.item_code} - ${item.name}</b> (${fmtInt(item.quantity)} ${item.unit} on hand) will be permanently removed. Its past stock movements stay in the history. This cannot be undone.` });
      if (!ok) return;
      try { await del(`/api/items/${item.id}`); toast('Item deleted.'); notifyChange(); reload(); } catch (err) { toast(err.message, 'error'); }
    }
  });

  try { await load(); } catch (err) { setHtml($('#list', el), emptyHtml({ icon: 'alert', title: 'Could not load inventory', text: err.message })); }
  if (ctx.query.get('new') === '1') { history.replaceState(null, '', '#/inventory'); itemModal(null, reload); }
}

function itemModal(it, reload) {
  const editing = !!it;
  const v = it || { name: '', category: '', description: '', quantity: 0, unit: '', unit_cost: '', date_acquired: todayISO(), location: '', condition: 'Good', reorder_level: 5, remarks: '', stock_no: '', card_item: '' };
  formModal({
    title: editing ? `Edit item ${it.item_code}` : 'Add new inventory item', size: 'lg', submitText: editing ? 'Save changes' : 'Add item',
    body: html`<div class="form-grid">
      ${field({ label: 'Item name', name: 'name', value: v.name, required: true, attrs: 'maxlength="120"' })}
      ${field({ label: 'Stock No.', name: 'stock_no', value: v.stock_no || '', attrs: 'maxlength="20"', placeholder: 'e.g. 156, 87C, PPE-04', hint: 'Used on the RIS, RSMI and stock card.' })}
      ${field({ label: 'Category', name: 'category', value: v.category, required: true, options: [['', 'Select category'], ...state.session.categories] })}
      ${field({ label: 'Condition', name: 'condition', value: v.condition, required: true, options: state.session.conditions })}
      ${field({ label: 'Description', name: 'description', type: 'textarea', value: v.description, full: true, rows: 2, attrs: 'maxlength="500"' })}
      ${editing ? field({ label: 'Quantity on hand', name: 'quantity', value: v.quantity, readonly: true, hint: 'Change quantity using Stock In, Stock Out or Adjust so every movement is recorded.' })
        : field({ label: 'Quantity', name: 'quantity', type: 'number', value: v.quantity, required: true, attrs: 'min="0" step="1" inputmode="numeric"' })}
      <div class="field"><label for="f-unit">Unit of measurement <span class="req" aria-hidden="true">*</span></label>
        <input class="input" id="f-unit" name="unit" list="units" value="${v.unit}" required maxlength="20" placeholder="e.g. pc, box, ream">
        <datalist id="units">${UNITS.map((u) => html`<option value="${u}">`)}</datalist></div>
      ${field({ label: 'Unit cost (₱)', name: 'unit_cost', type: 'number', value: v.unit_cost, required: true, attrs: 'min="0" step="0.01" inputmode="decimal"' })}
      ${field({ label: 'Total value', name: 'total_display', value: fmtMoney(v.quantity * (Number(v.unit_cost) || 0)), readonly: true, hint: 'Quantity × Unit cost (automatic).' })}
      ${field({ label: 'Date acquired', name: 'date_acquired', type: 'date', value: v.date_acquired, required: true, attrs: `max="${todayISO()}"` })}
      ${field({ label: 'Storage location', name: 'location', value: v.location, attrs: 'maxlength="100"', placeholder: 'e.g. Supply Room A' })}
      ${field({ label: 'Low-stock alert at (reorder level)', name: 'reorder_level', type: 'number', value: v.reorder_level, attrs: 'min="0" step="1"', hint: 'Item is flagged Low Stock when quantity reaches this number.' })}
      ${field({ label: 'Item name on the stock card', name: 'card_item', value: v.card_item || '', full: true, attrs: 'maxlength="120"', hint: 'Optional. Leave blank to use the item name. The description above is printed under it.' })}
      ${field({ label: 'Remarks', name: 'remarks', type: 'textarea', value: v.remarks, full: true, rows: 2, attrs: 'maxlength="300"' })}</div>`,
    onOpen: (form) => {
      const total = () => { form.elements.total_display.value = fmtMoney((Number(form.elements.quantity.value) || 0) * (Number(form.elements.unit_cost.value) || 0)); };
      form.elements.quantity.addEventListener('input', total); form.elements.unit_cost.addEventListener('input', total);
    },
    onSubmit: async (data) => {
      if (editing) await put(`/api/items/${it.id}`, data); else await post('/api/items', data);
      toast(editing ? 'Item updated.' : 'Item added to inventory.'); notifyChange(); reload();
    }
  });
}

function adjustModal(it, reload) {
  formModal({
    title: `Adjust quantity - ${it.name}`, size: 'sm', submitText: 'Record adjustment',
    body: html`<p class="muted" style="margin-top:0">Use this after a physical count or to correct an error. Current quantity: <b>${fmtInt(it.quantity)} ${it.unit}</b>.</p>
      <div class="form-grid" style="grid-template-columns:1fr">
      ${field({ label: 'Correct quantity', name: 'new_quantity', type: 'number', value: it.quantity, required: true, attrs: 'min="0" step="1"' })}
      ${field({ label: 'Date', name: 'date', type: 'date', value: todayISO(), required: true, attrs: `max="${todayISO()}"` })}
      ${field({ label: 'Reason', name: 'remarks', type: 'textarea', required: true, rows: 2, placeholder: 'e.g. Physical count, damaged, lost' })}</div>`,
    onSubmit: async (data) => { await post('/api/stock/adjust', { ...data, item_id: it.id }); toast('Quantity adjusted.'); notifyChange(); reload(); }
  });
}

async function viewItem(id, reload) {
  const { item: i, transactions, borrows } = await get(`/api/items/${id}`);
  const row = (k, v) => html`<dt>${k}</dt><dd>${v}</dd>`;
  viewDialog({
    title: i.name, size: 'lg',
    body: html`<dl class="kv">
      ${row('Stock No.', i.stock_no ? html`<span class="code">${i.stock_no}</span>` : '-')}${row('Item ID', html`<span class="code">${i.item_code}</span>`)}${row('Status', statusBadge(i.status))}${row('Category', i.category)}${row('Description', i.description || '-')}
      ${row('Quantity on hand', `${fmtInt(i.quantity)} ${i.unit}`)}${row('Currently borrowed', `${fmtInt(i.borrowed)} ${i.unit}`)}
      ${row('Reorder level', fmtInt(i.reorder_level))}${row('Unit cost', fmtMoney(i.unit_cost))}${row('Total value', html`<b>${fmtMoney(i.total_value)}</b>`)}
      ${row('Date acquired', fmtDate(i.date_acquired))}${row('Location', i.location || '-')}${row('Condition', i.condition)}${row('Remarks', i.remarks || '-')}</dl>
      ${borrows.length ? html`<h4 style="margin:20px 0 8px">Currently borrowed</h4><ul class="small" style="margin:0;padding-left:18px">${borrows.map((b) => html`<li>${b.quantity - b.returned} ${i.unit} - ${b.borrower}${b.office ? ` (${b.office})` : ''}, since ${fmtDate(b.date_borrowed)}</li>`)}</ul>` : ''}
      <h4 style="margin:20px 0 8px">Stock transaction history</h4>
      ${transactions.length ? txnTable(transactions.map((t) => ({ ...t, name: i.name, unit: i.unit })), { showItem: false }) : html`<p class="muted">No movements recorded.</p>`}`,
    foot: html`<a class="btn btn-secondary" data-close href="#/forms?card=${i.id}">${icon('sheet')} Stock card</a><button class="btn btn-secondary" data-close>Close</button>`
  });
}
