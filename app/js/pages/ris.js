// RIS slips: list, entry form (stock, Yes/No and balances are worked out automatically), slip view
import { get, post, put, ApiError } from '../api.js';
import { $, $$, html, raw, setHtml, icon, field, fmtInt, fmtDate, todayISO, debounce, emptyHtml, loadingHtml, pagerHtml, viewDialog, formModal,
  toast, notifyChange, clearErrors, showErrors, itemLabel, resolveItem } from '../ui.js';

const S = { period: '', q: '', page: 1 };
const SIZE = 15;
const go = (h) => { location.hash = h; };
export const monthName = (p) => (p ? new Date(p + '-15T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '');
export const yesNo = (v) => html`<span class="badge plain ${v ? 'ok' : 'bad'}">${v ? 'Yes' : 'No'}</span>`;

export async function render(el, ctx) {
  if (ctx.query.get('new') === '1') return renderForm(el, null);
  if (ctx.query.get('edit')) return renderForm(el, (await get(`/api/ris/${Number(ctx.query.get('edit'))}`)).ris);
  return renderList(el, ctx);
}

// ------------------------------------------------------------------ list
async function renderList(el, ctx) {
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>RIS Slips</h2><p>Encode each Requisition and Issue Slip once. Stock, stock cards and the RSMI update by themselves.</p></div>
      <a class="btn btn-secondary" href="#/forms">${icon('sheet')} RSMI &amp; Stock Cards</a>
      <a class="btn btn-primary" href="#/ris?new=1">${icon('plus')} New RIS</a></div>
    <section class="card">
      <div class="toolbar" role="search">
        <div class="searchbox">${icon('search')}<input class="input" id="q" type="search" placeholder="Search RIS no., office, item or stock no." aria-label="Search RIS slips" value="${S.q}"></div>
        <label class="sr-only" for="period">Month</label><input class="input w" id="period" type="month" value="${S.period}">
        <button class="btn btn-secondary" id="all" type="button">All months</button></div>
      <div id="list">${loadingHtml()}</div></section>`);
  let rows = [];
  const load = async () => { rows = (await get('/api/ris', { period: S.period, q: S.q })).ris; draw(); };
  function draw() {
    const list = $('#list', el), filtered = S.q || S.period;
    if (!rows.length) return setHtml(list, emptyHtml({ icon: 'slip', title: filtered ? 'No matching RIS slips' : 'No RIS slips yet', text: filtered ? 'Try another month or search.' : 'Record your first slip to start building the RSMI and stock cards.',
      action: html`<a class="btn btn-primary" href="#/ris?new=1">${icon('plus')} New RIS</a>` }));
    const pages = Math.ceil(rows.length / SIZE); if (S.page > pages) S.page = pages;
    setHtml(list, html`<div class="table-wrap"><table class="data"><thead><tr><th>RIS No.</th><th>Date</th><th>Office</th><th class="num">Items</th><th class="num hide-sm">Units issued</th><th class="hide-md">Not issued</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${rows.slice((S.page - 1) * SIZE, S.page * SIZE).map((r) => html`<tr>
        <td class="nowrap"><span class="code">${r.ris_no}</span>${r.status === 'VOID' ? html` <span class="badge plain bad">Void</span>` : ''}</td><td class="nowrap">${fmtDate(r.ris_date)}</td>
        <td>${r.office || html`<span class="muted">Not recorded</span>`}</td><td class="num">${fmtInt(r.line_count)}</td><td class="num hide-sm">${fmtInt(r.units_issued)}</td>
        <td class="hide-md">${r.not_issued ? html`<span class="badge plain warn">${fmtInt(r.not_issued)} item(s)</span>` : html`<span class="muted">-</span>`}</td>
        <td class="actions"><button class="icon-btn" data-view="${r.id}" title="View" aria-label="View RIS ${r.ris_no}">${icon('eye')}</button>
          ${r.status === 'VOID' ? '' : html`<a class="icon-btn" href="#/ris?edit=${r.id}" title="Edit" aria-label="Edit RIS ${r.ris_no}">${icon('edit')}</a>`}</td></tr>`)}</tbody></table></div>${pagerHtml(rows.length, S.page, SIZE, 'slips')}`);
  }
  const reload = () => { S.page = 1; load().catch((e) => toast(e.message, 'error')); };
  $('#q', el).addEventListener('input', debounce((e) => { S.q = e.target.value.trim(); reload(); }));
  $('#period', el).addEventListener('change', (e) => { S.period = e.target.value; reload(); });
  $('#all', el).addEventListener('click', () => { S.period = ''; $('#period', el).value = ''; reload(); });
  el.addEventListener('click', (e) => {
    const p = e.target.closest('[data-page]'); if (p) { S.page = Number(p.dataset.page); return draw(); }
    const v = e.target.closest('[data-view]'); if (v) viewRis(Number(v.dataset.view), reload).catch((er) => toast(er.message, 'error'));
  });
  await load();
  if (ctx.query.get('view')) viewRis(Number(ctx.query.get('view')), reload).catch(() => {});
}

async function viewRis(id, reload) {
  const { ris: r } = await get(`/api/ris/${id}`);
  const person = (l, n, p) => html`<dt>${l}</dt><dd>${n || '-'}${p ? html`<br><span class="muted small">${p}</span>` : ''}</dd>`;
  const dlg = viewDialog({
    title: `RIS ${r.ris_no}`, size: 'lg',
    body: html`${r.status === 'VOID' ? html`<div class="form-banner">This slip was voided. Its items were returned to stock.</div>` : ''}
      <dl class="kv"><dt>Date</dt><dd>${fmtDate(r.ris_date)}</dd><dt>Office</dt><dd>${r.office || '-'}</dd><dt>Division</dt><dd>${r.division || '-'}</dd><dt>Purpose</dt><dd>${r.purpose || '-'}</dd>
        ${person('Requested by', r.requested_by, r.requested_pos)}${person('Received by', r.received_by, r.received_pos)}</dl>
      <div class="table-wrap" style="margin-top:16px"><table class="data"><thead><tr><th>Stock No.</th><th>Item</th><th class="num">Requested</th><th>In stock?</th><th class="num">Issued</th></tr></thead>
        <tbody>${r.lines.map((l) => html`<tr><td class="code">${l.stock_no || '-'}</td><td>${l.description}${lineNote(l)}</td><td class="num">${fmtInt(l.qty_requested)} <span class="muted small">${l.unit}</span></td>
          <td>${yesNo(l.available)}</td><td class="num"><b>${fmtInt(l.qty_issued)}</b></td></tr>`)}</tbody></table></div>`,
    foot: html`${r.status === 'VOID' ? '' : html`<button class="btn btn-ghost" data-void style="margin-right:auto">Void slip</button>`}
      <a class="btn btn-secondary" href="/api/ris/${r.id}/xlsx" download>${icon('sheet')} RIS form (Excel)</a>${r.status === 'VOID' ? '' : html`<a class="btn btn-primary" data-close href="#/ris?edit=${r.id}">${icon('edit')} Edit</a>`}`
  });
  $('[data-void]', dlg)?.addEventListener('click', () => {
    dlg.close();
    formModal({ title: `Void RIS ${r.ris_no}?`, size: 'sm', submitText: 'Void slip', submitClass: 'btn-danger',
      body: html`<p style="margin-top:0">The issued items go back to stock, and the slip is removed from the RSMI and stock cards. This cannot be undone.</p>${field({ label: 'Reason', name: 'reason', attrs: 'maxlength="200"', placeholder: 'e.g. Encoded twice' })}`,
      onSubmit: async (d) => { await post(`/api/ris/${id}/void`, d); toast(`RIS ${r.ris_no} voided. Items returned to stock.`); notifyChange(); reload(); } });
  });
}
const lineNote = (l) => {
  const t = [l.direct ? 'Direct issuance' : '', l.unposted ? 'From Excel, no matching stock card entry' : '', l.remarks].filter(Boolean).join(' · ');
  return t ? html`<br><span class="muted small">${t}</span>` : '';
};

// ------------------------------------------------------------------ entry form
async function renderForm(el, r) {
  const editing = !!r;
  if (editing && r.status === 'VOID') { go('#/ris'); return; }
  const fd = await get('/api/ris/form', { date: r ? r.ris_date : todayISO() });
  const items = fd.items, byId = new Map(items.map((i) => [i.id, i]));
  const v = r || { ris_no: fd.next_no, ris_date: todayISO(), ...fd.defaults };
  // stock this slip already took (so editing it shows the right balance)
  const mine = new Map();
  if (r) for (const l of r.lines) if (l.txn_id && l.item_id) mine.set(l.item_id, (mine.get(l.item_id) || 0) + l.qty_issued);

  const people = (key, label) => html`${field({ label, name: `${key}_by`, value: v[`${key}_by`] || '', attrs: 'maxlength="100"' })}${field({ label: 'Designation', name: `${key}_pos`, value: v[`${key}_pos`] || '', attrs: 'maxlength="100"' })}`;
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>${editing ? `Edit RIS ${r.ris_no}` : 'New RIS'}</h2><p>Type the stock number or item name. "In stock?" and the quantity issued fill in from the current balance.</p></div>
      <a class="btn btn-secondary" href="#/ris">Back to list</a></div>
    <form id="ris" novalidate autocomplete="off"><div class="form-banner" data-banner hidden role="alert"></div>
      <section class="card card-pad"><div class="form-grid cols-4">
        ${field({ label: 'RIS No.', name: 'ris_no', value: v.ris_no, required: true, attrs: 'maxlength="30"' })}
        ${field({ label: 'Date issued', name: 'ris_date', type: 'date', value: v.ris_date, required: true, attrs: `max="${todayISO()}"` })}
        ${field({ label: 'Office (shown on stock cards)', name: 'office', value: v.office || '', required: true, list: 'offices', attrs: 'maxlength="80"', placeholder: 'e.g. LTID, COA, Cluster 8' })}
        ${field({ label: 'Division', name: 'division', value: v.division || '', attrs: 'maxlength="80"' })}</div>
        <datalist id="offices">${fd.offices.map((o) => html`<option value="${o.office}">`)}</datalist></section>

      <section class="card mt"><div class="card-head"><h3>Items requested</h3><span class="spacer"></span><span class="muted small" id="tally"></span></div>
        <datalist id="ris-items">${items.map((i) => html`<option value="${itemLabel(i)}">${i.quantity} ${i.unit} in stock</option>`)}</datalist>
        <div class="ris-lines"><div class="ris-line ris-head" aria-hidden="true"><span>#</span><span>Stock no. or item</span><span>Unit</span><span>Requested</span><span>In stock?</span><span>Issued</span><span>Direct</span><span>Remarks</span><span></span></div>
          <div id="lines"></div></div>
        <div class="toolbar" style="border:0"><button class="btn btn-secondary" type="button" id="add">${icon('plus')} Add item</button>
          <span class="hint">Tick <b>Direct</b> for direct issuance. It stays on the slip but is not deducted from stock or included in the RSMI.</span></div></section>

      <details class="card card-pad mt" ${raw(editing || !fd.defaults.approved_by ? 'open' : '')}><summary><b>Purpose and signatories</b> <span class="muted small">(remembered for each office)</span></summary>
        <div class="form-grid mt">${field({ label: 'Purpose', name: 'purpose', value: v.purpose || '', full: true, attrs: 'maxlength="300"', placeholder: 'For official use of ...' })}</div>
        <div class="form-grid cols-4 mt">${people('requested', 'Requested by')}${people('received', 'Received by')}${people('approved', 'Approved by')}${people('issued', 'Issued by')}
          ${field({ label: 'Responsibility center code', name: 'rcc', value: v.rcc || '', attrs: 'maxlength="40"' })}</div></details>

      <div class="ris-save"><a class="btn btn-secondary" href="#/ris">Cancel</a><button class="btn btn-primary" type="submit">${icon('check')} ${editing ? 'Save changes' : 'Save RIS'}</button></div>
    </form>`);

  const form = $('#ris', el), box = $('#lines', el);
  const E = form.elements;
  let lines = [], seq = 0;

  function addLine(l = {}, focus = false) {
    const k = ++seq, it = l.item_id ? byId.get(l.item_id) : null;
    const st = { k, id: l.id || null, item: it, orig: l.id ? l : null, touched: !!l.id, desc: l.description || '' };
    const f = (name, label, ctl, cls = '') => html`<div class="field ${cls}"><label class="ris-l" for="l${k}-${name}">${label}</label>${ctl}</div>`;
    const row = document.createElement('div');
    row.className = 'ris-line'; row.dataset.k = k;
    setHtml(row, html`<span class="ln"></span>
      ${f('item', 'Stock no. or item', html`<input class="input" id="l${k}-item" data-f="item" list="ris-items" placeholder="e.g. 156 or bond paper" value="${it ? itemLabel(it) : l.description || ''}" maxlength="150"><div class="hint" data-note></div>`, 'c-item')}
      ${f('unit', 'Unit', html`<input class="input" id="l${k}-unit" data-f="unit" value="${l.unit || ''}" maxlength="20">`)}
      ${f('qty_requested', 'Requested', html`<input class="input" id="l${k}-qty_requested" data-f="qty_requested" type="number" min="1" step="1" inputmode="numeric" value="${l.qty_requested || ''}">`)}
      <div class="c-avail"><span class="ris-l">In stock?</span><span data-avail></span></div>
      ${f('qty_issued', 'Issued', html`<input class="input" id="l${k}-qty_issued" data-f="qty_issued" type="number" min="0" step="1" inputmode="numeric" value="${l.id ? l.qty_issued : ''}">`)}
      <label class="c-direct" title="Direct issuance"><input type="checkbox" data-f="direct" aria-label="Direct issuance" ${raw(l.direct ? 'checked' : '')}><span class="ris-l">Direct issuance</span></label>
      ${f('remarks', 'Remarks', html`<input class="input" id="l${k}-remarks" data-f="remarks" value="${l.remarks || ''}" maxlength="120">`, 'c-remarks')}
      <button class="icon-btn danger" type="button" data-del aria-label="Remove this item">${icon('trash')}</button>`);
    st.row = row; st.get = (n) => $(`[data-f="${n}"]`, row);
    lines.push(st); box.append(row); refresh();
    if (focus) st.get('item').focus();
    return st;
  }
  const isEmpty = (l) => !l.get('item').value.trim() && !l.get('qty_requested').value;
  const num = (l, n) => Math.max(0, parseInt(l.get(n).value, 10) || 0);

  /** Recomputes balance, Yes/No and suggested quantity for every row (the same item can appear twice). */
  function refresh() {
    const left = new Map();
    const free = (it) => { if (!left.has(it.id)) left.set(it.id, it.quantity + (mine.get(it.id) || 0)); return left.get(it.id); };
    let issuedItems = 0;
    lines.forEach((l, i) => {
      $('.ln', l.row).textContent = i + 1;
      const direct = l.get('direct').checked, it = l.item, req = num(l, 'qty_requested'), iss = l.get('qty_issued'), typed = l.get('item').value.trim();
      const record = l.orig && l.orig.unposted && (it ? it.id : null) === l.orig.item_id && num(l, 'qty_issued') === l.orig.qty_issued;
      const have = it ? free(it) : 0;
      if (!l.touched) iss.value = !req ? '' : direct ? req : it ? Math.min(req, have) : typed ? 0 : '';
      const n = num(l, 'qty_issued'), note = [];
      let yes = direct || have > 0, level = '';
      if (record) { yes = !!l.orig.available; note.push('From Excel, no matching stock card entry'); }
      else if (direct) note.push('Not deducted from stock, not in the RSMI');
      else if (it) {
        note.push(`${fmtInt(have)} ${it.unit} in stock${n ? `, ${fmtInt(Math.max(0, have - n))} left after` : ''}`);
        if (n > have) { note.push('more than the balance'); level = 'bad'; }
        left.set(it.id, Math.max(0, have - n));
      } else if (typed) { note.push('Not in the inventory, so it cannot be issued from stock'); level = 'warn'; }
      if (!record && n > req && req) { note.push(`issued is more than requested, check the unit`); level = level || 'warn'; }
      setHtml($('[data-avail]', l.row), typed ? yesNo(yes) : html`<span class="muted">-</span>`);
      const nt = $('[data-note]', l.row); nt.textContent = typed ? note.join(' · ') : ''; nt.className = `hint ${level ? 'hint-' + level : ''}`;
      if (typed && n > 0) issuedItems += 1;
    });
    const used = lines.filter((l) => !isEmpty(l)).length;
    $('#tally', el).textContent = used ? `${issuedItems} of ${used} item(s) issued` : '';
  }

  function pickItem(l, final) {
    const t = l.get('item').value, it = resolveItem(items, t);
    const changed = (it ? it.id : null) !== (l.item ? l.item.id : null);
    l.item = it;
    if (it && changed) { l.get('unit').value = it.unit; l.desc = it.name; l.touched = false; }
    if (!it) l.desc = t.trim();
    if (it && final) l.get('item').value = itemLabel(it);
    refresh();
  }

  box.addEventListener('input', (e) => {
    const l = lines.find((x) => x.row === e.target.closest('.ris-line')); if (!l) return;
    const fl = e.target.closest('.field.err'); if (fl) { fl.classList.remove('err'); $('.field-error', fl)?.remove(); }
    if (e.target.dataset.f === 'item') return pickItem(l, false);
    if (e.target.dataset.f === 'qty_issued') l.touched = e.target.value !== '';
    refresh();
  });
  box.addEventListener('change', (e) => {
    const l = lines.find((x) => x.row === e.target.closest('.ris-line')); if (!l) return;
    if (e.target.dataset.f === 'item') pickItem(l, true);
    if (e.target.dataset.f === 'direct') { l.touched = false; refresh(); }
  });
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    const l = lines.find((x) => x.row === e.target.closest('.ris-line')), f = e.target.dataset.f;
    if (f === 'item') { pickItem(l, true); return l.get('qty_requested').focus(); }
    const next = lines[lines.indexOf(l) + 1];
    if (next) next.get('item').focus(); else addLine({}, true);
  });
  box.addEventListener('click', (e) => {
    if (!e.target.closest('[data-del]')) return;
    const l = lines.find((x) => x.row === e.target.closest('.ris-line'));
    l.row.remove(); lines = lines.filter((x) => x !== l);
    if (!lines.length) addLine(); else refresh();
  });
  $('#add', el).addEventListener('click', () => addLine({}, true));

  // choosing an office brings back its division, purpose and signatories
  E.office.addEventListener('change', () => {
    const o = fd.offices.find((x) => x.office.toLowerCase() === E.office.value.trim().toLowerCase()); if (!o) return;
    E.office.value = o.office;
    for (const k of ['division', 'rcc', 'purpose', 'requested_by', 'requested_pos', 'received_by', 'received_pos']) if (o[k] && (!E[k].value || E[k].dataset.auto)) { E[k].value = o[k]; E[k].dataset.auto = '1'; }
  });
  let autoNo = !editing;
  E.ris_no.addEventListener('input', () => { autoNo = false; });
  E.ris_date.addEventListener('change', async () => { if (autoNo && E.ris_date.value) { try { E.ris_no.value = (await get('/api/ris/form', { date: E.ris_date.value })).next_no; } catch { /* keep */ } } });
  form.addEventListener('input', (e) => { const fl = e.target.closest('.field.err'); if (fl) { fl.classList.remove('err'); $('.field-error', fl)?.remove(); } });

  form.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(form);
    $$('[data-f]', box).forEach((x) => x.removeAttribute('name'));
    const used = lines.filter((l) => !isEmpty(l));
    used.forEach((l, i) => $$('[data-f]', l.row).forEach((x) => { x.name = `line_${i}_${x.dataset.f}`; }));
    const head = {};
    for (const k of ['ris_no', 'ris_date', 'office', 'division', 'purpose', 'rcc', 'requested_by', 'requested_pos', 'received_by', 'received_pos', 'approved_by', 'approved_pos', 'issued_by', 'issued_pos']) head[k] = E[k].value;
    const body = { ...head, lines: used.map((l) => ({ id: l.id, item_id: l.item ? l.item.id : null, description: l.desc, unit: l.get('unit').value, qty_requested: l.get('qty_requested').value,
      qty_issued: l.get('qty_issued').value, direct: l.get('direct').checked, remarks: l.get('remarks').value })) };
    const btn = $('[type=submit]', form); btn.disabled = true;
    try {
      const res = editing ? await put(`/api/ris/${r.id}`, body) : await post('/api/ris', body);
      toast(`RIS ${res.ris.ris_no} saved. Stock cards and the RSMI are updated.`);
      if (res.low.length) toast(`Low stock: ${res.low.slice(0, 4).map((x) => `${x.name} (${fmtInt(x.quantity)} ${x.unit})`).join(', ')}${res.low.length > 4 ? ` and ${res.low.length - 4} more` : ''}`, 'warning');
      notifyChange(); go(`#/ris?view=${res.ris.id}`);
    } catch (err) {
      const er = err instanceof ApiError ? err : new ApiError('Something went wrong. Please try again.');
      showErrors(form, er);
      const b = $('[data-banner]', form);
      if (er.fields && b.hidden) { b.textContent = er.message; b.hidden = false; }
    } finally { btn.disabled = false; }
  });

  if (r) r.lines.forEach((l) => addLine(l)); else for (let i = 0; i < 3; i++) addLine();
}
