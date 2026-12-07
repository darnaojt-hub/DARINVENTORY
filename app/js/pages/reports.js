import { get, post, qs } from '../api.js';
import { state } from '../state.js';
import { $, html, raw, setHtml, icon, field, fmtInt, fmtMoney, fmtDate, todayISO, loadingHtml, toast, notifyChange } from '../ui.js';
import { buildPdf } from '../pdf.js';

const TYPES = [
  ['summary', 'Inventory Summary Report', 'Date acquired'], ['list', 'Complete Inventory List', 'Date acquired'], ['stock_in', 'Stock In Report', 'Date received'],
  ['stock_out', 'Stock Out Report', 'Date released'], ['borrowed', 'Borrowed Items Report', 'Date borrowed'], ['returned', 'Returned Items Report', 'Date returned'],
  ['low_stock', 'Low Stock Report', 'Date acquired'], ['out_of_stock', 'Out of Stock Report', 'Date acquired'], ['valuation', 'Inventory Valuation Report', 'Date acquired']
];
const S = { type: 'summary', from: '', to: '', category: '', q: '', remarks: '' };
const fmt = { money: fmtMoney, int: fmtInt, date: fmtDate };
const cellText = (c, v) => (v == null || v === '' ? '' : c.type === 'money' ? fmtMoney(v) : c.type === 'int' ? fmtInt(v) : c.type === 'date' ? fmtDate(v) : String(v));

export function paperHtml(rep, meta) {
  const cols = rep.columns, tv = rep.totals && rep.totals.values;
  const first = tv ? cols.findIndex((c) => c.key in tv) : -1;
  return html`<article class="paper">
    <div class="rh"><img class="rlogo" src="/logo.png" alt="">
      <div class="l1">REPUBLIC OF THE PHILIPPINES</div><div class="l1">DEPARTMENT OF AGRARIAN REFORM</div><div class="l1">DAR REGION I</div>
      <div class="l4">GENERAL SERVICES UNIT (GSU)</div><div class="l5">INVENTORY MANAGEMENT REPORT</div></div>
    <hr class="rule"><h2 class="rt-title">${rep.title}</h2>
    <div class="filters">${rep.filters.map((f) => html`<div>${f}</div>`)}</div>
    <div class="meta"><div><b>Date generated:</b> ${meta.generatedText}<br><b>Prepared by:</b> ${meta.preparedBy}</div></div>
    <table><thead><tr>${cols.map((c) => html`<th class="${c.type === 'int' || c.type === 'money' ? 'num' : ''}">${c.label}</th>`)}</tr></thead><tbody>
      ${rep.rows.length ? rep.rows.map((r) => html`<tr class="${r._sub ? 'sub' : ''}">${cols.map((c) => html`<td class="${c.type === 'int' || c.type === 'money' ? 'num' : ''}">${cellText(c, r[c.key])}</td>`)}</tr>`)
        : html`<tr><td colspan="${cols.length}" style="text-align:center;padding:16px">No records found for the selected filters.</td></tr>`}
      ${tv ? html`<tr class="tot">${first > 0 ? html`<td colspan="${first}" style="text-align:right">TOTAL</td>` : ''}${cols.slice(Math.max(first, 0)).map((c) =>
        html`<td class="${c.type === 'int' || c.type === 'money' ? 'num' : ''}">${c.key in tv ? cellText(c, tv[c.key]) : ''}</td>`)}</tr>` : ''}
    </tbody></table>
    <p style="margin:10px 0 0"><b>Total records:</b> ${fmtInt(rep.count)}</p>
    <div class="remarks"><b>Remarks:</b><p>${meta.remarks || 'None.'}</p></div>
    <div class="sigs">
      <div class="sig"><div class="lbl">Prepared by:</div><div class="line">${meta.preparedBy}</div><div class="pos">${meta.preparedPosition || html`&nbsp;`}</div></div>
      <div class="sig right-sig"><div class="lbl">Noted by:</div><div class="line">${meta.notedBy}</div><div class="pos">${meta.notedPosition || (meta.notedBy ? '' : 'Name and signature')}</div></div>
    </div></article>`;
}

let logoCache = null;
async function loadLogo() {
  if (logoCache) return logoCache;
  try {
    const img = new Image(); img.src = '/logo.png'; await img.decode();
    const c = document.createElement('canvas'); c.width = 300; c.height = 300;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 300, 300); g.drawImage(img, 0, 0, 300, 300);
    logoCache = { data: atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]), w: 300, h: 300 };
  } catch { logoCache = null; }
  return logoCache;
}

export async function render(el) {
  const st = state.session.settings;
  setHtml(el, html`
    <div class="page-head"><div class="grow"><h2>Reports</h2><p>Generate, print and export official inventory reports.</p></div></div>
    <section class="card card-pad" aria-labelledby="h-gen">
      <form id="rf" novalidate>
        <h3 id="h-gen" style="margin-bottom:10px">1. Choose a report</h3>
        <div class="report-types" role="radiogroup" aria-label="Report type">${TYPES.map(([k, l]) => html`<label class="rt"><input type="radio" name="type" value="${k}" ${k === S.type ? raw('checked') : ''}><span>${icon('report', 18)} ${l}</span></label>`)}</div>
        <h3 style="margin:22px 0 10px">2. Filters</h3>
        <div class="form-grid cols-4">
          ${field({ label: 'From date', name: 'from', type: 'date', value: S.from })}${field({ label: 'To date', name: 'to', type: 'date', value: S.to })}
          ${field({ label: 'Category', name: 'category', value: S.category, options: [['', 'All categories'], ...state.session.categories] })}
          ${field({ label: 'Search item (name or ID)', name: 'q', value: S.q })}</div>
        <p class="hint" id="date-hint" style="margin:6px 0 0"></p>
        <h3 style="margin:22px 0 10px">3. Signatories and remarks</h3>
        <div class="form-grid cols-4">
          ${field({ label: 'Prepared by', name: 'prepared_by', value: st.prepared_by })}${field({ label: 'Position', name: 'prepared_by_position', value: st.prepared_by_position })}
          ${field({ label: 'Noted by', name: 'noted_by', value: st.noted_by })}${field({ label: 'Position', name: 'noted_by_position', value: st.noted_by_position })}
          ${field({ label: 'Remarks (printed on the report)', name: 'remarks', type: 'textarea', rows: 2, value: S.remarks, full: true, attrs: 'maxlength="500"' })}</div>
        <button class="btn btn-primary" type="submit" style="margin-top:16px">${icon('report')} Generate report</button>
      </form>
    </section>
    <div id="out" class="mt"></div>`);

  const form = $('#rf', el);
  const hint = () => { const t = TYPES.find((x) => x[0] === form.elements.type.value); $('#date-hint', el).textContent = `The date range filters by: ${t[2].toLowerCase()}.`; };
  hint();
  form.addEventListener('change', (e) => { if (e.target.name === 'type') hint(); });

  const val = () => { const d = Object.fromEntries(new FormData(form).entries()); Object.assign(S, { type: d.type, from: d.from, to: d.to, category: d.category, q: d.q.trim(), remarks: d.remarks }); return d; };
  const metaOf = (d, rep) => ({
    generatedText: new Date(rep.generated_at).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }),
    preparedBy: d.prepared_by.trim(), preparedPosition: d.prepared_by_position.trim(), notedBy: d.noted_by.trim(), notedPosition: d.noted_by_position.trim(), remarks: d.remarks.trim()
  });
  let current = null; // { rep, meta, d }
  const logAction = (action) => post('/api/reports/log', { type: current.rep.type, action }).catch(() => {});

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = val();
    if (d.from && d.to && d.from > d.to) return toast('"From date" cannot be after "To date".', 'error');
    const out = $('#out', el);
    setHtml(out, loadingHtml('Generating report...'));
    try {
      const rep = await get(`/api/reports/${d.type}`, { from: d.from, to: d.to, category: d.category, q: d.q.trim(), log: 1 });
      current = { rep, meta: metaOf(d, rep), d };
      setHtml(out, html`<div class="card card-pad" style="margin-bottom:14px"><div class="report-actions">
        <b style="margin-right:auto">${rep.title} <span class="muted" style="font-weight:400">· ${fmtInt(rep.count)} record(s)</span></b>
        <button class="btn btn-secondary" id="print">${icon('print')} Print</button>
        <button class="btn btn-secondary" id="pdf">${icon('pdf')} Export PDF</button>
        <button class="btn btn-secondary" id="xlsx">${icon('sheet')} Export Excel</button></div></div>
        <div class="paper-wrap">${paperHtml(rep, current.meta)}</div>`);
      out.scrollIntoView({ behavior: 'smooth', block: 'start' });
      notifyChange();
    } catch (err) { setHtml(out, html`<div class="form-banner" role="alert">${err.message}</div>`); }
  });

  el.addEventListener('click', async (e) => {
    if (!current) return;
    if (e.target.closest('#print')) {
      const root = document.getElementById('print-root');
      setHtml(root, paperHtml(current.rep, current.meta));
      let style = document.getElementById('page-style');
      if (!style) { style = document.createElement('style'); style.id = 'page-style'; document.head.append(style); }
      style.textContent = `@page { size: A4 ${current.rep.columns.length > 6 ? 'landscape' : 'portrait'}; margin: 12mm; }`;
      const done = () => { root.replaceChildren(); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      logAction('printed');
      window.print();
    } else if (e.target.closest('#pdf')) {
      try {
        const blob = buildPdf(current.rep, current.meta, fmt, await loadLogo());
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `GSU-${current.rep.type.replace(/_/g, '-')}-${todayISO().replace(/-/g, '')}.pdf`;
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        logAction('exported to PDF'); toast('PDF downloaded.');
      } catch (err) { console.error(err); toast('Could not create the PDF.', 'error'); }
    } else if (e.target.closest('#xlsx')) {
      const d = current.d;
      const a = document.createElement('a');
      a.href = `/api/reports/${current.rep.type}/xlsx` + qs({ from: d.from, to: d.to, category: d.category, q: d.q.trim(), prepared_by: d.prepared_by, prepared_by_position: d.prepared_by_position,
        noted_by: d.noted_by, noted_by_position: d.noted_by_position, remarks: d.remarks });
      a.download = ''; document.body.append(a); a.click(); a.remove();
      toast('Excel file is downloading.');
    }
  });
}
