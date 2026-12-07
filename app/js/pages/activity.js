import { get } from '../api.js';
import { $, html, raw, setHtml, icon, fmtDateTime, debounce, emptyHtml, loadingHtml, pagerHtml, toast, KIND_LABEL, KIND_ICON, TXN } from '../ui.js';
import { txnTable } from './shared.js';

const S = { tab: 'log', q: '', kind: '', type: '', from: '', to: '', page: 1 };
const SIZE = 15;

export async function render(el, ctx) {
  if (ctx.query.get('tab') === 'txn') S.tab = 'txn';
  let rows = [];
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>Activity Logs</h2><p>A permanent record of administrator actions and stock transactions.</p></div></div>
    <section class="card">
      <div class="tabs" role="tablist"><button role="tab" data-tab="log">Administrator activity</button><button role="tab" data-tab="txn">Stock transactions</button></div>
      <div class="toolbar" id="tools"></div>
      <div id="list">${loadingHtml()}</div>
    </section>`);

  function tools() {
    setHtml($('#tools', el), html`<div class="searchbox">${icon('search')}<input class="input" id="q" type="search" placeholder="Search" aria-label="Search" value="${S.q}"></div>
      ${S.tab === 'log'
        ? html`<select class="select" id="kind" aria-label="Filter by category"><option value="">All categories</option>${Object.entries(KIND_LABEL).map(([k, l]) => html`<option value="${k}" ${k === S.kind ? raw('selected') : ''}>${l}</option>`)}</select>`
        : html`<select class="select" id="type" aria-label="Filter by type"><option value="">All types</option>${Object.entries(TXN).map(([k, v]) => html`<option value="${k}" ${k === S.type ? raw('selected') : ''}>${v.label}</option>`)}</select>`}
      <label class="sr-only" for="from">From</label><input class="input w" id="from" type="date" value="${S.from}">
      <label class="sr-only" for="to">To</label><input class="input w" id="to" type="date" value="${S.to}">`);
    el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  }
  async function load() {
    tools();
    rows = S.tab === 'log'
      ? (await get('/api/activity', { q: S.q, kind: S.kind, from: S.from, to: S.to })).activity
      : (await get('/api/transactions', { q: S.q, type: S.type, from: S.from, to: S.to })).transactions;
    draw();
  }
  function draw() {
    const list = $('#list', el);
    if (!rows.length) return setHtml(list, emptyHtml({ icon: 'history', title: 'No records found', text: 'Nothing matches the current filters.' }));
    const pages = Math.ceil(rows.length / SIZE); if (S.page > pages) S.page = pages;
    const slice = rows.slice((S.page - 1) * SIZE, S.page * SIZE);
    setHtml(list, html`${S.tab === 'log'
      ? html`<div class="table-wrap"><table class="data"><thead><tr><th>Date and time</th><th>Category</th><th>Activity</th><th class="hide-sm">Details</th></tr></thead><tbody>
        ${slice.map((a) => html`<tr><td class="nowrap">${fmtDateTime(a.created_at)}</td><td><span class="badge plain">${KIND_LABEL[a.kind] || a.kind}</span></td>
          <td><b>${a.action}</b></td><td class="hide-sm small">${a.details}</td></tr>`)}</tbody></table></div>`
      : txnTable(slice)}${pagerHtml(rows.length, S.page, SIZE, 'records')}`);
  }
  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (t) { S.tab = t.dataset.tab; S.page = 1; return load().catch((er) => toast(er.message, 'error')); }
    const p = e.target.closest('[data-page]'); if (p) { S.page = Number(p.dataset.page); draw(); }
  });
  const reload = () => { S.page = 1; load().catch((er) => toast(er.message, 'error')); };
  el.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { S.q = e.target.value.trim(); reload(); } }));
  el.addEventListener('change', (e) => {
    const id = e.target.id;
    if (id === 'kind') S.kind = e.target.value; else if (id === 'type') S.type = e.target.value; else if (id === 'from') S.from = e.target.value; else if (id === 'to') S.to = e.target.value; else return;
    reload();
  });
  await load();
}
