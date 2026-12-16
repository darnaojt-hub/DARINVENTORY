// Shared UI helpers: safe HTML templating, formatting, dialogs, toasts, form fields
import { iconSvg } from './icons.js';
import { ApiError } from './api.js';

// ---------- safe templating: everything interpolated is escaped unless wrapped by html``/raw() ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const part = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : v == null || v === false ? '' : esc(v));
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += part(vals[i]); });
  return new Raw(out);
}
export const icon = (name, size) => raw(iconSvg(name, size));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const setHtml = (el, r) => { el.innerHTML = r instanceof Raw ? r.s : esc(r); };
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---------- formatting ----------
export const fmtInt = (n) => Number(n || 0).toLocaleString('en-PH');
export const fmtMoney = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function fmtDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '');
export function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' hr ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + ' d ago';
  return fmtDate(iso.slice(0, 10));
}
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const STATUS_CLASS = { Available: 'ok', 'Low Stock': 'warn', 'Out of Stock': 'bad', Borrowed: 'info', Returned: 'ok', 'Partially Returned': 'warn' };
export const statusBadge = (s) => html`<span class="badge ${STATUS_CLASS[s] || ''}">${s}</span>`;
export const TXN = {
  INITIAL: { label: 'Opening stock', cls: 'ok' }, IN: { label: 'Stock In', cls: 'ok' }, OUT: { label: 'Stock Out', cls: 'warn' },
  ADJUST: { label: 'Adjustment', cls: 'info' }, BORROW: { label: 'Borrowed', cls: 'info' }, RETURN: { label: 'Returned', cls: 'ok' }
};
export const txnBadge = (t) => html`<span class="badge plain ${TXN[t]?.cls || ''}">${TXN[t]?.label || t}</span>`;
export const KIND_LABEL = { item: 'Inventory', stock: 'Stock', borrow: 'Borrowing', report: 'Reports', security: 'Security', settings: 'Settings' };
export const KIND_ICON = { item: 'box', stock: 'layers', borrow: 'borrow', report: 'report', security: 'lock', settings: 'settings' };

// ---------- toasts ----------
export function toast(message, type = 'success') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.className = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  setHtml(el, html`${icon(type === 'success' ? 'check' : type === 'error' ? 'xcircle' : 'alert', 20)}<div>${message}</div><button class="icon-btn x" aria-label="Dismiss" style="width:28px;height:28px">${icon('x', 14)}</button>`);
  box.append(el);
  const kill = () => el.remove();
  $('.x', el).addEventListener('click', kill);
  setTimeout(kill, type === 'error' ? 8000 : 4500);
}
export const notifyChange = () => window.dispatchEvent(new Event('gsu:data-changed'));

// ---------- dialogs ----------
function makeDialog(size, label) {
  const dlg = document.createElement('dialog');
  dlg.className = `modal ${size || ''}`;
  dlg.setAttribute('aria-label', label);
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  return dlg;
}

export function confirmDialog({ title, message, confirmText = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dlg = makeDialog('sm', title);
    setHtml(dlg, html`<div class="modal-body">
      <div class="confirm-ico ${danger ? '' : 'warn'}">${icon('alert')}</div>
      <h3 style="margin-bottom:6px">${title}</h3><div class="muted">${message}</div></div>
      <div class="modal-foot"><button class="btn btn-secondary" data-r="0">Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${confirmText}</button></div>`);
    let result = false;
    dlg.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) { result = b.dataset.r === '1'; dlg.close(); } });
    dlg.addEventListener('close', () => resolve(result));
    dlg.showModal();
    $('[data-r="0"]', dlg).focus();
  });
}

export function viewDialog({ title, body, size = 'lg', foot }) {
  const dlg = makeDialog(size, title);
  setHtml(dlg, html`<div class="modal-head"><h3>${title}</h3><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="modal-body">${body}</div>${foot ? html`<div class="modal-foot">${foot}</div>` : ''}`);
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
  dlg.showModal();
  return dlg;
}

export function formModal({ title, size = '', body, submitText = 'Save', submitClass = 'btn-primary', onSubmit, onOpen }) {
  const dlg = makeDialog(size, title);
  setHtml(dlg, html`<div class="modal-head"><h3>${title}</h3><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="modal-form" novalidate>
      <div class="modal-body"><div class="form-banner" data-banner hidden role="alert"></div>${body}</div>
      <div class="modal-foot"><button type="button" class="btn btn-secondary" data-close>Cancel</button>
      <button type="submit" class="btn ${submitClass}">${submitText}</button></div></form>`);
  const form = $('form', dlg);
  const submit = $('[type="submit"]', form);
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dlg.close(); });
  form.addEventListener('input', (e) => clearFieldError(e.target));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    submit.disabled = true;
    const label = submit.innerHTML;
    setHtml(submit, html`<span class="spin"></span> Saving...`);
    try {
      const data = Object.fromEntries(new FormData(form).entries());
      await onSubmit(data, form, dlg);
      dlg.close();
    } catch (err) {
      if (err instanceof ApiError) showErrors(form, err);
      else { console.error(err); showErrors(form, new ApiError('Something went wrong. Please try again.')); }
    } finally { submit.disabled = false; submit.innerHTML = label; }
  });
  dlg.showModal();
  if (onOpen) onOpen(form, dlg);
  const first = $('input:not([type=hidden]):not([readonly]), select, textarea', form);
  if (first) first.focus();
  return dlg;
}

export function clearErrors(form) {
  $$('.field.err', form).forEach((f) => { f.classList.remove('err'); const e = $('.field-error', f); if (e) e.remove(); });
  const b = $('[data-banner]', form); if (b) b.hidden = true;
}
function clearFieldError(input) {
  const f = input.closest && input.closest('.field.err');
  if (f) { f.classList.remove('err'); const e = $('.field-error', f); if (e) e.remove(); }
}
export function showErrors(form, err) {
  let general = err.message;
  if (err.fields) {
    general = '';
    let focused = false;
    for (const [name, msg] of Object.entries(err.fields)) {
      const input = form.elements[name];
      const f = input && input.closest && input.closest('.field');
      if (!f) { general = general || msg; continue; }
      f.classList.add('err');
      const e = document.createElement('div');
      e.className = 'field-error'; e.textContent = msg; e.id = `err-${name}`;
      f.append(e);
      input.setAttribute('aria-describedby', e.id);
      input.setAttribute('aria-invalid', 'true');
      if (!focused) { input.focus(); focused = true; }
    }
  }
  const b = $('[data-banner]', form);
  if (b && general) { b.textContent = general; b.hidden = false; }
}

// ---------- form field builders ----------
export function field({ label, name, type = 'text', value = '', required = false, hint = '', full = false, attrs = '', options, list, rows, readonly = false, placeholder = '' }) {
  const id = `f-${name}`;
  const a = raw(`${required ? 'required' : ''} ${readonly ? 'readonly' : ''} ${attrs}`);
  let ctl;
  if (options) {
    ctl = html`<select class="select" id="${id}" name="${name}" ${a}>${options.map((o) => {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      return html`<option value="${v}" ${String(v) === String(value) ? raw('selected') : ''}>${l}</option>`;
    })}</select>`;
  } else if (type === 'textarea') {
    ctl = html`<textarea class="textarea" id="${id}" name="${name}" rows="${rows || 3}" placeholder="${placeholder}" ${a}>${value}</textarea>`;
  } else {
    ctl = html`<input class="input" id="${id}" name="${name}" type="${type}" value="${value}" placeholder="${placeholder}" ${list ? raw(`list="${esc(list)}"`) : ''} ${a}>`;
  }
  return html`<div class="field ${full ? 'full' : ''}"><label for="${id}">${label}${required ? html` <span class="req" aria-hidden="true">*</span>` : ''}</label>${ctl}${hint ? html`<div class="hint">${hint}</div>` : ''}</div>`;
}

// Searchable item picker (input + datalist). resolveItem() maps the typed text back to an item.
export const itemLabel = (it) => `${it.stock_no || it.item_code} - ${it.name}`;
export function itemPicker({ items, name = 'item_pick', label = 'Item', required = true, id = 'f-item', value = '' }) {
  return html`<div class="field full"><label for="${id}">${label}${required ? html` <span class="req" aria-hidden="true">*</span>` : ''}</label>
    <input class="input" id="${id}" name="${name}" list="${id}-list" autocomplete="off" placeholder="Type stock no. or item name, then choose from the list" value="${value}" ${raw(required ? 'required' : '')}>
    <datalist id="${id}-list">${items.map((it) => html`<option value="${itemLabel(it)}">${it.quantity} ${it.unit} on hand</option>`)}</datalist></div>`;
}
export function resolveItem(items, text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return null;
  return items.find((i) => itemLabel(i).toLowerCase() === t) || items.find((i) => (i.stock_no || '').toLowerCase() === t) || items.find((i) => i.item_code.toLowerCase() === t) ||
    (items.filter((i) => i.name.toLowerCase() === t).length === 1 ? items.find((i) => i.name.toLowerCase() === t) : null);
}
export const itemInfoHtml = (it) => it
  ? html`<div class="item-info"><b>${it.name}</b> <span class="muted">(${it.item_code})</span><br>On hand: <b>${fmtInt(it.quantity)} ${it.unit}</b> &middot; Reorder level: ${fmtInt(it.reorder_level)}
      ${it.borrowed ? html` &middot; On loan: ${fmtInt(it.borrowed)}` : ''} &middot; ${statusBadge(it.status)}</div>`
  : html`<div class="item-info empty-info">Select an item to see its current stock.</div>`;

// ---------- empty / loading / pager ----------
export const loadingHtml = (text = 'Loading...') => html`<div class="loading" role="status"><span class="spin"></span> ${text}</div>`;
export const emptyHtml = ({ icon: ic = 'box', title, text, action }) => html`<div class="empty"><div class="ico">${icon(ic)}</div><h3>${title}</h3><p>${text || ''}</p>${action || ''}</div>`;

export function pagerHtml(total, page, size, noun = 'records') {
  const pages = Math.max(1, Math.ceil(total / size));
  if (!total) return html``;
  const from = (page - 1) * size + 1, to = Math.min(total, page * size);
  return html`<div class="pager"><span>Showing ${fmtInt(from)}-${fmtInt(to)} of ${fmtInt(total)} ${noun}</span><span class="spacer"></span>
    <button class="btn btn-secondary btn-sm" data-page="${page - 1}" ${raw(page <= 1 ? 'disabled' : '')}>Previous</button>
    <span>Page ${page} of ${pages}</span>
    <button class="btn btn-secondary btn-sm" data-page="${page + 1}" ${raw(page >= pages ? 'disabled' : '')}>Next</button></div>`;
}
