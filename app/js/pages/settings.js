import { get, post, put, del } from '../api.js';
import { state } from '../state.js';
import { $, html, setHtml, icon, field, fmtInt, fmtDateTime, toast, confirmDialog, notifyChange, clearErrors, showErrors } from '../ui.js';
import { ApiError } from '../api.js';

export async function render(el) {
  let b = await get('/api/settings');
  const draw = () => {
    const s = b.settings;
    setHtml(el, html`
      <div class="page-head"><div class="grow"><h2>Settings</h2><p>Report signatories, categories, password and backup.</p></div></div>
      ${b.admin.must_change ? html`<div class="notice" role="alert">${icon('alert', 20)}<div><b>Change the default password.</b> The default administrator password is publicly documented. Set a new one below.</div></div>` : ''}
      <div class="grid grid-2">
        <section class="card card-pad"><h3 style="margin-bottom:4px">Change password</h3><p class="muted small" style="margin-top:0">Username: <b>${b.admin.username}</b> (the only administrator account)</p>
          <form id="pw" novalidate><div class="form-banner" data-banner hidden role="alert"></div><div class="form-grid" style="grid-template-columns:1fr">
            ${field({ label: 'Current password', name: 'current_password', type: 'password', required: true, attrs: 'autocomplete="current-password"' })}
            ${field({ label: 'New password', name: 'new_password', type: 'password', required: true, attrs: 'autocomplete="new-password"', hint: 'At least 8 characters with a letter and a number.' })}
            ${field({ label: 'Confirm new password', name: 'confirm_password', type: 'password', required: true, attrs: 'autocomplete="new-password"' })}</div>
            <button class="btn btn-primary" type="submit" style="margin-top:14px">${icon('lock')} Update password</button></form></section>

        <section class="card card-pad"><h3 style="margin-bottom:4px">Report signatories</h3><p class="muted small" style="margin-top:0">Used as defaults on every printed report.</p>
          <form id="sig" novalidate><div class="form-banner" data-banner hidden role="alert"></div><div class="form-grid">
            ${field({ label: 'Prepared by (name)', name: 'prepared_by', value: s.prepared_by })}${field({ label: 'Position', name: 'prepared_by_position', value: s.prepared_by_position })}
            ${field({ label: 'Noted by (name)', name: 'noted_by', value: s.noted_by })}${field({ label: 'Position', name: 'noted_by_position', value: s.noted_by_position })}</div>
            <button class="btn btn-primary" type="submit" style="margin-top:14px">Save signatories</button></form></section>
      </div>
      <div class="grid grid-2 mt">
        <section class="card"><div class="card-head"><h3>Item categories</h3></div>
          <form id="cat" style="display:flex;gap:10px;padding:16px 20px 0" novalidate><div class="field" style="flex:1"><label class="sr-only" for="f-name">New category</label>
            <input class="input" id="f-name" name="name" placeholder="New category name" maxlength="60"></div><button class="btn btn-primary" type="submit">${icon('plus')} Add</button></form>
          <div class="form-banner" data-banner hidden style="margin:10px 20px 0" role="alert"></div>
          <ul class="feed" style="margin-top:8px">${b.categories.map((c) => html`<li style="align-items:center"><div><div class="t">${c.name}</div><div class="d">${fmtInt(c.items)} item(s)</div></div>
            <button class="icon-btn danger" style="margin-left:auto" data-delcat="${c.id}" aria-label="Delete category ${c.name}" ${c.items ? html`disabled title="In use by items"` : ''}>${icon('trash')}</button></li>`)}</ul></section>
        <section class="card card-pad"><h3 style="margin-bottom:4px">Data and backup</h3>
          <p class="muted small">All records are stored permanently in the server database. Download a copy regularly and keep it in a safe place.</p>
          <a class="btn btn-secondary" href="/api/backup" download>${icon('database')} Download database backup</a>
          <hr style="border:0;border-top:1px solid var(--line);margin:20px 0">
          <dl class="kv"><dt>System</dt><dd>DAR-IMS - GSU Inventory Management System</dd><dt>Administrator</dt><dd>${b.admin.username}</dd>
            <dt>Password changed</dt><dd>${fmtDateTime(b.admin.updated_at)}</dd></dl></section>
      </div>`);
  };
  draw();

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target; clearErrors(form);
    const btn = $('[type=submit]', form); btn.disabled = true;
    try {
      if (form.id === 'pw') {
        await post('/api/password', Object.fromEntries(new FormData(form)));
        toast('Password updated. Other sessions were signed out.'); form.reset();
        b = await get('/api/settings'); window.dispatchEvent(new Event('gsu:session-changed')); if (state.session) state.session.must_change = false; draw();
      } else if (form.id === 'sig') {
        await put('/api/settings', Object.fromEntries(new FormData(form))); toast('Signatories saved.'); b = await get('/api/settings'); window.dispatchEvent(new Event('gsu:session-changed'));
      } else if (form.id === 'cat') {
        const r = await post('/api/categories', Object.fromEntries(new FormData(form))); b.categories = r.categories; state.session.categories = r.categories.map((c) => c.name); toast('Category added.'); draw(); notifyChange();
      }
    } catch (err) {
      if (form.id === 'cat') { const bn = $('[data-banner]', el); bn.textContent = err.fields?.name || err.message; bn.hidden = false; }
      else showErrors(form, err instanceof ApiError ? err : new ApiError('Something went wrong.'));
    } finally { btn.disabled = false; }
  });
  el.addEventListener('click', async (e) => {
    const d = e.target.closest('[data-delcat]'); if (!d) return;
    const c = b.categories.find((x) => x.id === Number(d.dataset.delcat));
    if (!await confirmDialog({ title: 'Delete category?', message: `"${c.name}" will be removed. Items are not affected because no item uses it.`, danger: true, confirmText: 'Delete' })) return;
    try { const r = await del(`/api/categories/${c.id}`); b.categories = r.categories; state.session.categories = r.categories.map((x) => x.name); toast('Category deleted.'); draw(); }
    catch (err) { toast(err.message, 'error'); }
  });
}
