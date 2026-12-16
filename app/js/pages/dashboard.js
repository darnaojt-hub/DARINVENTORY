import { get } from '../api.js';
import { state } from '../state.js';
import { $, html, raw, setHtml, icon, fmtInt, fmtMoney, timeAgo, statusBadge, emptyHtml, KIND_ICON } from '../ui.js';

const COLORS = { Available: '#16A34A', 'Low Stock': '#F59E0B', 'Out of Stock': '#DC2626', Borrowed: '#0284C7' };

function donut(status, total) {
  const r = 62, C = 2 * Math.PI * r;
  let offset = 0;
  const segs = Object.entries(status).filter(([, n]) => n > 0).map(([k, n]) => {
    const len = (n / total) * C;
    const s = `<circle cx="85" cy="85" r="${r}" fill="none" stroke="${COLORS[k]}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 85 85)"><title>${k}: ${n}</title></circle>`;
    offset += len;
    return s;
  }).join('');
  return raw(`<svg class="donut" viewBox="0 0 170 170" role="img" aria-label="Inventory status chart">
    <circle cx="85" cy="85" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="22"/>${segs}
    <text x="85" y="84" text-anchor="middle" font-size="30" font-weight="700">${total}</text>
    <text x="85" y="104" text-anchor="middle" font-size="12" fill="#475569" style="fill:#475569">items</text></svg>`);
}

export async function render(el, ctx) {
  const d = await get('/api/dashboard');
  const t = d.totals;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const maxVal = Math.max(1, ...d.categories.map((c) => c.value));

  const kpi = (cls, ic, value, label, sub) => html`<div class="card kpi ${cls}"><div class="ico">${icon(ic)}</div>
    <div><div class="v">${value}</div><div class="l">${label}</div><div class="s">${sub}</div></div></div>`;

  setHtml(el, html`
    <section class="hero" aria-label="Welcome">
      <div><h2>${greet}, Administrator</h2><p>Here is the current state of the GSU inventory.</p></div>
      <div class="clock" aria-live="off"><b id="clock-time"></b><span id="clock-date"></span></div>
    </section>

    ${state.session && state.session.must_change ? html`<div class="notice" role="alert">${icon('alert', 20)}
      <div><b>Security reminder:</b> you are still using the default password. <a href="#/settings">Change it now in Settings</a>.</div></div>` : ''}
    ${t.overdue > 0 ? html`<div class="notice" role="status">${icon('borrow', 20)}
      <div><b>${t.overdue} borrowed record(s) are past the expected return date.</b> <a href="#/borrowed">Review borrowed items</a>.</div></div>` : ''}

    <div class="quick" aria-label="Quick actions">
      <a class="btn btn-primary" href="#/ris?new=1">${icon('slip')} New RIS</a>
      <a class="btn btn-secondary" href="#/inventory?new=1">${icon('plus')} Add Item</a>
      <a class="btn btn-secondary" href="#/stock-in">${icon('stockin')} Stock In</a>
      <a class="btn btn-secondary" href="#/stock-out">${icon('stockout')} Stock Out</a>
      <a class="btn btn-secondary" href="#/borrowed?new=1">${icon('borrow')} Borrow Item</a>
      <a class="btn btn-secondary" href="#/reports">${icon('report')} Generate Report</a>
    </div>

    <section class="kpis" aria-label="Inventory statistics">
      ${kpi('', 'box', fmtInt(t.items), 'Total Inventory Items', `${fmtMoney(t.value)} total value`)}
      ${kpi('', 'check', fmtInt(t.available), 'Available Items', 'Stock above reorder level')}
      ${kpi('info', 'borrow', fmtInt(t.items_on_loan), 'Borrowed Items', `${fmtInt(t.units_on_loan)} unit(s) in ${fmtInt(t.open_borrows)} open record(s)`)}
      ${kpi('warn', 'alert', fmtInt(t.low), 'Low Stock Items', 'At or below reorder level')}
      ${kpi('bad', 'xcircle', fmtInt(t.out_of_stock + t.fully_borrowed), 'Out of Stock Items', t.fully_borrowed ? `${t.fully_borrowed} fully on loan` : 'No units on hand')}
      ${kpi('', 'layers', fmtInt(t.quantity), 'Total Inventory Quantity', 'Units on hand' + (t.units_on_loan ? ` (+${fmtInt(t.units_on_loan)} on loan)` : ''))}
    </section>

    <div class="grid grid-2">
      <section class="card" aria-labelledby="h-status">
        <div class="card-head"><h3 id="h-status">Inventory status overview</h3></div>
        ${t.items === 0 ? emptyHtml({ icon: 'box', title: 'No items yet', text: 'Add your first inventory item to see the overview.' }) : html`
        <div class="donut-wrap">${donut(d.status, t.items)}
          <ul class="legend">${Object.entries(d.status).map(([k, n]) => html`<li><span class="sw" style="background:${COLORS[k]}"></span>${k}<span class="n">${fmtInt(n)}</span></li>`)}</ul>
        </div>`}
      </section>

      <section class="card" aria-labelledby="h-levels">
        <div class="card-head"><h3 id="h-levels">Stock level indicators</h3><span class="spacer"></span><a class="small" href="#/inventory">View inventory</a></div>
        ${d.lowest.length === 0 ? html`<div class="empty" style="padding:34px 20px"><div class="ico">${icon('check')}</div><h3>All stock levels are healthy</h3><p>No item is at or below its reorder level.</p></div>` :
        d.lowest.map((it) => {
          const pct = it.reorder_level > 0 ? Math.min(100, Math.round((it.quantity / it.reorder_level) * 100)) : 0;
          const cls = it.quantity === 0 ? 'bad' : 'warn';
          return html`<div class="level"><div class="row"><span><b>${it.name}</b> <span class="muted small">${it.item_code}</span></span>
            <span class="small nowrap">${fmtInt(it.quantity)} / ${fmtInt(it.reorder_level)} ${it.unit}</span></div>
            <div class="bar" role="img" aria-label="${it.name}: ${it.quantity} of reorder level ${it.reorder_level}"><i class="${cls}" style="width:${Math.max(pct, 3)}%"></i></div>
            <div class="small" style="margin-top:6px">${statusBadge(it.status)}</div></div>`;
        })}
      </section>
    </div>

    <div class="grid grid-7-5 mt">
      <section class="card" aria-labelledby="h-recent">
        <div class="card-head"><h3 id="h-recent">Recent inventory activities</h3><span class="spacer"></span><a class="small" href="#/activity">View all</a></div>
        ${d.recent.length === 0 ? emptyHtml({ icon: 'history', title: 'No activity yet', text: 'Actions you take will be listed here.' }) : html`
        <ul class="feed">${d.recent.map((a) => html`<li><span class="dot">${icon(KIND_ICON[a.kind] || 'info', 17)}</span>
          <div><div class="t">${a.action}</div><div class="d">${a.details}</div></div><time datetime="${a.created_at}">${timeAgo(a.created_at)}</time></li>`)}</ul>`}
      </section>

      <section class="card" aria-labelledby="h-cat">
        <div class="card-head"><h3 id="h-cat">Inventory value by category</h3></div>
        ${d.categories.length === 0 ? emptyHtml({ icon: 'tag', title: 'No categories in use', text: '' }) :
        d.categories.map((c) => html`<div class="level"><div class="row"><span><b>${c.category}</b> <span class="muted small">${fmtInt(c.items)} item(s)</span></span>
          <span class="small nowrap">${fmtMoney(c.value)}</span></div><div class="bar"><i style="width:${Math.max(2, Math.round((c.value / maxVal) * 100))}%"></i></div></div>`)}
      </section>
    </div>`);

  const tick = () => {
    const n = new Date();
    const tm = $('#clock-time', el), dt = $('#clock-date', el);
    if (tm) tm.textContent = n.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    if (dt) dt.textContent = n.toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };
  tick();
  const id = setInterval(tick, 1000);
  ctx.onCleanup(() => clearInterval(id));
}
