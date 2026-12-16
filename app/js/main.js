// Application shell: sidebar, hash router, session handling
import { get, post } from './api.js';
import { state, loadSession } from './state.js';
import { $, html, setHtml, icon, emptyHtml, loadingHtml } from './ui.js';

const ROUTES = {
  dashboard: { title: 'Dashboard', icon: 'dashboard', load: () => import('./pages/dashboard.js') },
  inventory: { title: 'Inventory', icon: 'box', load: () => import('./pages/inventory.js') },
  'stock-in': { title: 'Stock In', icon: 'stockin', load: () => import('./pages/stock.js').then((m) => ({ render: (el, c) => m.render(el, c, 'in') })) },
  'stock-out': { title: 'Stock Out', icon: 'stockout', load: () => import('./pages/stock.js').then((m) => ({ render: (el, c) => m.render(el, c, 'out') })) },
  borrowed: { title: 'Borrowed Items', icon: 'borrow', load: () => import('./pages/borrowed.js') },
  ris: { title: 'RIS Slips', icon: 'slip', load: () => import('./pages/ris.js') },
  forms: { title: 'RSMI & Stock Cards', icon: 'sheet', load: () => import('./pages/forms.js') },
  reports: { title: 'Reports', icon: 'report', load: () => import('./pages/reports.js') },
  activity: { title: 'Activity Logs', icon: 'history', load: () => import('./pages/activity.js') },
  settings: { title: 'Settings', icon: 'settings', load: () => import('./pages/settings.js') }
};

let cleanups = [];
let token = 0;

function renderNav(current) {
  const nav = $('#nav');
  setHtml(nav, html`${Object.entries(ROUTES).map(([key, r]) => html`
    <a href="#/${key}" ${current === key ? html`aria-current="page"` : ''} data-route="${key}">${icon(r.icon, 19)}<span>${r.title}</span>${key === 'inventory' ? html`<span class="badge-count" id="stock-badge" hidden></span>` : ''}</a>`)}
    <div class="sep"></div>
    <button type="button" id="logout-btn">${icon('logout', 19)}<span>Logout</span></button>`);
  $('#logout-btn').addEventListener('click', logout);
}

async function logout() {
  try { await post('/api/logout'); } finally { window.location.replace('/login'); }
}

async function refreshBadge() {
  try {
    const d = await get('/api/dashboard');
    const n = d.totals.low + d.totals.out_of_stock;
    const b = $('#stock-badge');
    if (b) { b.hidden = n === 0; b.textContent = n; b.title = `${n} item(s) low or out of stock`; }
  } catch { /* ignore */ }
}

async function route() {
  cleanups.forEach((f) => { try { f(); } catch { /* ignore */ } });
  cleanups = [];
  const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [path, query = ''] = raw.split('?');
  const key = ROUTES[path] ? path : 'dashboard';
  const def = ROUTES[key];
  const my = ++token;
  document.body.classList.remove('nav-open');
  $('#menu-btn').setAttribute('aria-expanded', 'false');
  renderNav(key);
  $('#page-title').textContent = def.title;
  document.title = `${def.title} | DAR-IMS`;
  const view = $('#view');
  setHtml(view, loadingHtml('Loading...'));
  const host = document.createElement('div');
  try {
    const mod = await def.load();
    await mod.render(host, { query: new URLSearchParams(query), session: state.session, onCleanup: (f) => cleanups.push(f) });
    if (my !== token) return;
    view.replaceChildren(host);
    view.scrollTop = 0; window.scrollTo(0, 0);
  } catch (err) {
    if (my !== token || (err && err.status === 401)) return;
    console.error(err);
    setHtml(view, emptyHtml({ icon: 'alert', title: 'This page could not be loaded', text: (err && err.message) || 'Please try again.',
      action: html`<button class="btn btn-primary" id="retry">Try again</button>` }));
    $('#retry').addEventListener('click', route);
  }
  refreshBadge();
}

async function start() {
  const menuBtn = $('#menu-btn');
  setHtml(menuBtn, icon('menu', 22));
  menuBtn.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  $('#scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.body.classList.remove('nav-open'); });
  try { await loadSession(); } catch { return; } // 401 -> redirected to /login by api.js
  window.addEventListener('hashchange', route);
  window.addEventListener('gsu:data-changed', refreshBadge);
  window.addEventListener('gsu:session-changed', () => loadSession().catch(() => {}));
  route();
}
start();
