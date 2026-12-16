// Official forms generated from the records: RSMI (Appendix 64) and Stock Cards
import { get } from '../api.js';
import { $, html, raw, setHtml, icon, fmtInt, fmtMoney, fmtDate, todayISO, emptyHtml, loadingHtml, toast, itemLabel, resolveItem } from '../ui.js';
import { monthName } from './ris.js';

const S = { tab: 'rsmi', period: todayISO().slice(0, 7), year: todayISO().slice(0, 4), card: null };
const dash = html`<span class="muted">-</span>`;

export async function render(el, ctx) {
  if (ctx.query.get('card')) { S.tab = 'cards'; S.card = Number(ctx.query.get('card')); }
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>RSMI &amp; Stock Cards</h2><p>Ready-to-print Excel files in the official layout, built from your RIS slips and Stock In records.</p></div>
      <a class="btn btn-primary" href="#/ris?new=1">${icon('plus')} New RIS</a></div>
    <section class="card"><div class="tabs" role="tablist"><button role="tab" data-tab="rsmi">RSMI</button><button role="tab" data-tab="cards">Stock Cards</button></div><div id="pane"></div></section>`);
  const pane = $('#pane', el);
  const show = () => { el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab))); return S.tab === 'rsmi' ? rsmi(pane) : cards(pane); };
  el.addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t && t.dataset.tab !== S.tab) { S.tab = t.dataset.tab; show().catch((x) => toast(x.message, 'error')); } });
  await show();
}

async function rsmi(pane) {
  setHtml(pane, html`<div class="toolbar"><label for="period"><b>Month</b></label><input class="input w" id="period" type="month" value="${S.period}" required></div><div id="out">${loadingHtml()}</div>`);
  const out = $('#out', pane);
  const load = async () => {
    const d = await get('/api/forms/rsmi', { period: S.period }), y = S.period.slice(0, 4);
    if (!d.rows.length) return setHtml(out, emptyHtml({ icon: 'sheet', title: `No issued items in ${monthName(S.period)}`, text: 'Record RIS slips for this month and the RSMI will appear here.',
      action: html`<a class="btn btn-secondary" href="/api/forms/rsmi/xlsx?period=${y}" download>${icon('download')} Download all of ${y}</a>` }));
    setHtml(out, html`<div class="stat-row"><span><b>${fmtInt(d.slips)}</b> slip(s)</span><span><b>${fmtInt(d.rows.length)}</b> line(s)</span><span><b>${fmtInt(d.units)}</b> units issued</span>${d.total ? html`<span>Total <b>${fmtMoney(d.total)}</b></span>` : ''}
        ${d.direct ? html`<span>${fmtInt(d.direct)} direct issuance line(s) left out</span>` : ''}</div>
      <div class="toolbar"><a class="btn btn-primary" href="/api/forms/rsmi/xlsx?period=${S.period}" download>${icon('download')} Download RSMI, ${monthName(S.period)}</a>
        <a class="btn btn-secondary" href="/api/forms/rsmi/xlsx?period=${y}" download>${icon('sheet')} All of ${y}, one sheet per month</a></div>
      ${d.no_stock_no ? html`<div class="notice" style="margin:14px 20px 0">${icon('alert', 20)}<div>${fmtInt(d.no_stock_no)} line(s) have no stock number. Add it to the item in Inventory.</div></div>` : ''}
      <div class="grid grid-7-5" style="padding:18px 20px">
        <div><h3 style="margin-bottom:8px">Issued items</h3><div class="table-wrap form-scroll"><table class="data"><thead><tr><th>RIS No.</th><th>Stock No.</th><th>Item</th><th class="num">Qty</th></tr></thead>
          <tbody>${d.rows.map((r) => html`<tr><td class="nowrap"><a href="#/ris?view=${r.ris_id}">${r.ris_no}</a></td><td class="code">${r.stock_no || dash}</td><td>${r.description}</td><td class="num nowrap">${fmtInt(r.qty)} <span class="muted small">${r.unit}</span></td></tr>`)}</tbody></table></div></div>
        <div><h3 style="margin-bottom:8px">Recapitulation</h3><div class="table-wrap form-scroll"><table class="data"><thead><tr><th>Stock No.</th><th>Item</th><th class="num">Qty</th><th class="num">Total cost</th></tr></thead>
          <tbody>${d.recap.map((g) => html`<tr><td class="code">${g.stock_no || dash}</td><td>${g.description}</td><td class="num">${fmtInt(g.qty)}</td><td class="num">${g.amount ? fmtMoney(g.amount) : dash}</td></tr>`)}</tbody></table></div></div></div>`);
  };
  $('#period', pane).addEventListener('change', (e) => { if (!e.target.value) return; S.period = e.target.value; load().catch((x) => toast(x.message, 'error')); });
  await load();
}

async function cards(pane) {
  const items = (await get('/api/items', { sort: 'stock_no' })).items, withNo = items.filter((i) => i.stock_no);
  const cur = items.find((i) => i.id === S.card);
  setHtml(pane, html`<div class="toolbar"><label for="year"><b>Year</b></label><input class="input w" id="year" type="number" min="2000" max="2100" value="${S.year}" style="min-width:110px;width:110px">
      <a class="btn btn-primary" id="all" download ${raw(withNo.length ? '' : 'hidden')}></a></div>
    <div style="padding:18px 20px 0"><div class="field" style="max-width:520px"><label for="pick">Open one stock card</label>
      <input class="input" id="pick" list="pick-list" placeholder="Type a stock number or item name" value="${cur ? itemLabel(cur) : ''}"><datalist id="pick-list">${items.map((i) => html`<option value="${itemLabel(i)}">`)}</datalist></div></div><div id="out" style="padding-bottom:8px"></div>`);
  const out = $('#out', pane), all = $('#all', pane);
  const links = () => { setHtml(all, html`${icon('download')} Download all ${fmtInt(withNo.length)} cards, ${S.year}`); all.href = `/api/forms/cards/xlsx?year=${S.year}`; };
  const load = async () => {
    if (!S.card) return setHtml(out, emptyHtml({ icon: 'layers', title: withNo.length ? 'Choose an item to see its card' : 'No stock numbers yet', text: withNo.length ? 'Or download every card in one Excel file, one sheet per item.' : 'Add stock numbers in Inventory, or load your Excel records in Settings.' }));
    const d = await get(`/api/forms/cards/${S.card}`, { year: S.year });
    setHtml(out, html`<div class="toolbar" style="border:0"><h3 class="grow" style="flex:1 1 260px">${itemLabel(d.item)} <span class="muted" style="font-weight:400">(${d.item.unit})</span></h3>
        <a class="btn btn-secondary" href="/api/forms/cards/${d.item.id}/xlsx?year=${S.year}" download>${icon('download')} Download this card</a></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Reference</th><th class="num">Receipt</th><th class="num">Issue</th><th>Office</th><th class="num">Balance</th></tr></thead>
        <tbody>${d.lines.map((l) => html`<tr><td class="nowrap">${fmtDate(l.date)}</td><td>${l.reference}</td><td class="num">${l.receipt ? fmtInt(l.receipt) : ''}</td><td class="num">${l.issue ? fmtInt(l.issue) : ''}</td><td>${l.office}</td><td class="num"><b>${fmtInt(l.balance)}</b></td></tr>`)}</tbody></table></div>`);
  };
  $('#pick', pane).addEventListener('change', (e) => { const it = resolveItem(items, e.target.value); if (!it) return toast('Choose an item from the list.', 'error'); S.card = it.id; e.target.value = itemLabel(it); load().catch((x) => toast(x.message, 'error')); });
  $('#year', pane).addEventListener('change', (e) => { if (!/^\d{4}$/.test(e.target.value)) return; S.year = e.target.value; links(); load().catch((x) => toast(x.message, 'error')); });
  links(); await load();
}
