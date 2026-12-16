// Stock In / Stock Out pages (same layout: entry form + movement history)
import { get, post } from '../api.js';
import { $, html, raw, setHtml, icon, field, itemPicker, resolveItem, itemInfoHtml, fmtInt, todayISO, debounce, emptyHtml, loadingHtml,
  pagerHtml, toast, notifyChange, clearErrors, showErrors } from '../ui.js';
import { ApiError } from '../api.js';
import { txnTable } from './shared.js';

const SIZE = 12;
const CFG = {
  in: { title: 'Stock In', sub: 'Record supplies and equipment received.', type: 'IN', url: '/api/stock/in', partyLabel: 'Received from', partyReq: false,
    partyHint: 'Supplier or office (optional)', refLabel: 'Reference (DR / PO / IAR no.)', btn: 'Record stock in', ok: 'Stock received and recorded.', ic: 'stockin' },
  out: { title: 'Stock Out', sub: 'Record supplies and equipment released.', type: 'OUT', url: '/api/stock/out', partyLabel: 'Released to', partyReq: true,
    partyHint: 'Person or office receiving the items', refLabel: 'Reference (RIS / ICS no.)', btn: 'Record stock out', ok: 'Stock released and recorded.', ic: 'stockout' }
};
const F = { in: { q: '', from: '', to: '', page: 1 }, out: { q: '', from: '', to: '', page: 1 } };

export async function render(el, ctx, kind) {
  const c = CFG[kind], f = F[kind];
  let items = (await get('/api/items')).items;
  let rows = [];
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>${c.title}</h2><p>${c.sub} Every movement is saved with its date, quantity and remarks.</p></div>
      <a class="btn btn-secondary" href="#/activity?tab=txn">${icon('history')} All transactions</a></div>
    ${kind === 'out' ? html`<div class="notice">${icon('info', 20)}<div>For office requests with a slip, use <a href="#/ris?new=1">New RIS</a> so the items appear in the RSMI. Use this page only for releases without a RIS.</div></div>` : ''}
    <div class="split">
      <section class="card card-pad" aria-labelledby="h-form">
        <h3 id="h-form" style="margin-bottom:14px">New ${c.title.toLowerCase()} entry</h3>
        <form id="f" novalidate><div class="form-banner" data-banner hidden role="alert"></div>
          <div class="form-grid" style="grid-template-columns:1fr">
            ${itemPicker({ items })}
            <div id="info">${itemInfoHtml(null)}</div>
            ${field({ label: 'Quantity', name: 'quantity', type: 'number', required: true, attrs: 'min="1" step="1" inputmode="numeric"' })}
            ${field({ label: 'Date', name: 'date', type: 'date', value: todayISO(), required: true, attrs: `max="${todayISO()}"` })}
            ${field({ label: c.partyLabel, name: 'party', required: c.partyReq, placeholder: c.partyHint, attrs: 'maxlength="120"' })}
            ${field({ label: c.refLabel, name: 'reference', attrs: 'maxlength="60"' })}
            ${field({ label: 'Remarks', name: 'remarks', type: 'textarea', rows: 2, attrs: 'maxlength="300"' })}
          </div>
          <button class="btn btn-primary" type="submit" style="margin-top:16px;width:100%">${icon(c.ic)} ${c.btn}</button>
        </form>
      </section>
      <section class="card" aria-labelledby="h-hist">
        <div class="card-head"><h3 id="h-hist">${c.title} history</h3></div>
        <div class="toolbar"><div class="searchbox">${icon('search')}<input class="input" id="q" type="search" placeholder="Search item, ${c.partyLabel.toLowerCase()}, reference" aria-label="Search history" value="${f.q}"></div>
          <label class="sr-only" for="from">From date</label><input class="input w" id="from" type="date" value="${f.from}">
          <label class="sr-only" for="to">To date</label><input class="input w" id="to" type="date" value="${f.to}"></div>
        <div id="hist">${loadingHtml()}</div>
      </section>
    </div>`);

  const form = $('#f', el);
  const pick = () => resolveItem(items, form.elements.item_pick.value);
  form.elements.item_pick.addEventListener('input', () => {
    const it = pick();
    setHtml($('#info', el), itemInfoHtml(it));
    if (kind === 'out' && it) form.elements.quantity.max = it.quantity; else form.elements.quantity.removeAttribute('max');
  });
  form.addEventListener('input', (e) => { const fl = e.target.closest('.field.err'); if (fl) { fl.classList.remove('err'); $('.field-error', fl)?.remove(); } });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const it = pick();
    const btn = $('[type=submit]', form);
    if (!it) return showErrors(form, new ApiError('Please correct the highlighted fields.', 422, { item_pick: 'Select an item from the list.' }));
    const data = Object.fromEntries(new FormData(form).entries());
    btn.disabled = true;
    try {
      const res = await post(c.url, { ...data, item_id: it.id });
      const n = res.item;
      toast(c.ok);
      if (n.status === 'Low Stock' || n.status === 'Out of Stock') toast(`${n.status === 'Out of Stock' ? 'Out-of-stock' : 'Low-stock'} warning: ${n.name} now has ${fmtInt(n.quantity)} ${n.unit} (reorder level ${fmtInt(n.reorder_level)}).`, 'warning');
      items = (await get('/api/items')).items;
      form.reset(); form.elements.date.value = todayISO();
      setHtml($('#info', el), itemInfoHtml(null)); form.elements.quantity.removeAttribute('max');
      notifyChange(); await loadHistory();
    } catch (err) { showErrors(form, err instanceof ApiError ? err : new ApiError('Something went wrong.')); }
    finally { btn.disabled = false; }
  });

  async function loadHistory() {
    const data = await get('/api/transactions', { types: kind === 'in' ? 'IN,INITIAL' : 'OUT', q: f.q, from: f.from, to: f.to });
    rows = data.transactions; drawHistory();
  }
  function drawHistory() {
    const h = $('#hist', el);
    if (!rows.length) return setHtml(h, emptyHtml({ icon: c.ic, title: 'No records found', text: f.q || f.from || f.to ? 'No movements match your filters.' : `No ${c.title.toLowerCase()} movements have been recorded yet.` }));
    const pages = Math.ceil(rows.length / SIZE); if (f.page > pages) f.page = pages;
    setHtml(h, html`${txnTable(rows.slice((f.page - 1) * SIZE, f.page * SIZE))}${pagerHtml(rows.length, f.page, SIZE, 'movements')}`);
  }
  $('#q', el).addEventListener('input', debounce((e) => { f.q = e.target.value.trim(); f.page = 1; loadHistory().catch((er) => toast(er.message, 'error')); }));
  $('#from', el).addEventListener('change', (e) => { f.from = e.target.value; f.page = 1; loadHistory(); });
  $('#to', el).addEventListener('change', (e) => { f.to = e.target.value; f.page = 1; loadHistory(); });
  el.addEventListener('click', (e) => { const p = e.target.closest('[data-page]'); if (p) { f.page = Number(p.dataset.page); drawHistory(); } });
  await loadHistory();
}
