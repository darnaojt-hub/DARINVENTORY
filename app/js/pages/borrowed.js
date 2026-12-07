import { get, post } from '../api.js';
import { $, html, raw, setHtml, icon, field, itemPicker, resolveItem, itemInfoHtml, fmtInt, fmtDate, todayISO, debounce, statusBadge,
  emptyHtml, loadingHtml, pagerHtml, formModal, toast, notifyChange } from '../ui.js';
import { ApiError } from '../api.js';

const S = { tab: 'open', q: '', page: 1 };
const SIZE = 12;

export async function render(el, ctx) {
  let rows = [];
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>Borrowed Items</h2><p>Lend items to offices or personnel and record their return.</p></div>
      <button class="btn btn-primary" id="new">${icon('plus')} Borrow Item</button></div>
    <section class="card">
      <div class="tabs" role="tablist">${[['open', 'Currently borrowed'], ['returned', 'Returned'], ['all', 'All records']].map(([k, l]) =>
        html`<button role="tab" data-tab="${k}" aria-selected="${S.tab === k}">${l}</button>`)}</div>
      <div class="toolbar"><div class="searchbox">${icon('search')}<input class="input" id="q" type="search" placeholder="Search item, borrower or office" aria-label="Search borrowed items" value="${S.q}"></div></div>
      <div id="list">${loadingHtml()}</div>
    </section>`);

  async function load() {
    rows = (await get('/api/borrows', { status: S.tab, q: S.q })).borrows;
    syncTabs();
    draw();
  }
  const syncTabs = () => el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  function draw() {
    const list = $('#list', el);
    if (!rows.length) return setHtml(list, emptyHtml({ icon: 'borrow', title: S.tab === 'open' ? 'Nothing is currently borrowed' : 'No records found',
      text: S.q ? 'No records match your search.' : 'Borrowed items will appear here.', action: html`<button class="btn btn-primary" data-act="new">${icon('plus')} Borrow Item</button>` }));
    const pages = Math.ceil(rows.length / SIZE); if (S.page > pages) S.page = pages;
    setHtml(list, html`<div class="table-wrap"><table class="data"><thead><tr><th>Date borrowed</th><th>Item</th><th class="num">Qty</th><th>Borrower</th>
      <th class="hide-md">Expected return</th><th class="num hide-sm">Returned</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${rows.slice((S.page - 1) * SIZE, S.page * SIZE).map((b) => html`<tr>
        <td class="nowrap">${fmtDate(b.date_borrowed)}</td>
        <td class="item-name"><b>${b.name}</b><small class="code">${b.item_code}</small></td>
        <td class="num">${fmtInt(b.quantity)} <span class="muted small">${b.unit}</span></td>
        <td class="item-name"><b>${b.borrower}</b><small>${b.office || ''}</small></td>
        <td class="hide-md nowrap">${b.expected_return ? fmtDate(b.expected_return) : html`<span class="muted">-</span>`}${b.overdue ? html` <span class="badge bad plain">Overdue</span>` : ''}</td>
        <td class="num hide-sm">${fmtInt(b.returned)} / ${fmtInt(b.quantity)}</td><td>${statusBadge(b.status)}</td>
        <td class="actions">${b.balance > 0 ? html`<button class="btn btn-secondary btn-sm" data-ret="${b.id}">${icon('undo')} Return</button>` : ''}</td></tr>`)}
      </tbody></table></div>${pagerHtml(rows.length, S.page, SIZE, 'records')}`);
  }

  async function newBorrow() {
    const items = (await get('/api/items')).items.filter((i) => i.quantity > 0);
    formModal({
      title: 'Borrow item', submitText: 'Record borrowing',
      body: html`<div class="form-grid">${itemPicker({ items, label: 'Item to lend' })}
        <div class="full" id="binfo">${itemInfoHtml(null)}</div>
        ${field({ label: 'Quantity', name: 'quantity', type: 'number', required: true, attrs: 'min="1" step="1"' })}
        ${field({ label: 'Date borrowed', name: 'date', type: 'date', value: todayISO(), required: true, attrs: `max="${todayISO()}"` })}
        ${field({ label: 'Borrower name', name: 'borrower', required: true, attrs: 'maxlength="120"' })}
        ${field({ label: 'Office / Unit', name: 'office', attrs: 'maxlength="120"' })}
        ${field({ label: 'Expected return date', name: 'expected_return', type: 'date' })}
        ${field({ label: 'Remarks', name: 'remarks', type: 'textarea', rows: 2, full: true, attrs: 'maxlength="300"' })}</div>`,
      onOpen: (form) => form.elements.item_pick.addEventListener('input', () => {
        const it = resolveItem(items, form.elements.item_pick.value);
        setHtml($('#binfo', form), itemInfoHtml(it)); if (it) form.elements.quantity.max = it.quantity;
      }),
      onSubmit: async (data, form) => {
        const it = resolveItem(items, data.item_pick);
        if (!it) throw new ApiError('Please correct the highlighted fields.', 422, { item_pick: 'Select an item from the list.' });
        await post('/api/borrows', { ...data, item_id: it.id });
        toast('Borrowing recorded.'); notifyChange(); S.tab = 'open'; await load();
      }
    });
  }

  function returnModal(b) {
    formModal({
      title: `Return - ${b.name}`, size: 'sm', submitText: 'Record return',
      body: html`<p class="muted" style="margin-top:0">${b.borrower}${b.office ? ` (${b.office})` : ''} has <b>${fmtInt(b.balance)} ${b.unit}</b> outstanding.</p>
        <div class="form-grid" style="grid-template-columns:1fr">
        ${field({ label: 'Quantity returned', name: 'quantity', type: 'number', value: b.balance, required: true, attrs: `min="1" max="${b.balance}" step="1"` })}
        ${field({ label: 'Date returned', name: 'date', type: 'date', value: todayISO(), required: true, attrs: `min="${b.date_borrowed}" max="${todayISO()}"` })}
        ${field({ label: 'Remarks', name: 'remarks', type: 'textarea', rows: 2, placeholder: 'Condition on return, etc.' })}</div>`,
      onSubmit: async (data) => { await post(`/api/borrows/${b.id}/return`, data); toast('Return recorded. Stock updated.'); notifyChange(); await load(); }
    });
  }

  $('#new', el).addEventListener('click', newBorrow);
  $('#q', el).addEventListener('input', debounce((e) => { S.q = e.target.value.trim(); S.page = 1; load().catch((er) => toast(er.message, 'error')); }));
  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (t) { S.tab = t.dataset.tab; S.page = 1; return load(); }
    const p = e.target.closest('[data-page]'); if (p) { S.page = Number(p.dataset.page); return draw(); }
    if (e.target.closest('[data-act="new"]')) return newBorrow();
    const r = e.target.closest('[data-ret]'); if (r) returnModal(rows.find((x) => x.id === Number(r.dataset.ret)));
  });
  await load();
  if (ctx.query.get('new') === '1') { history.replaceState(null, '', '#/borrowed'); newBorrow(); }
}
