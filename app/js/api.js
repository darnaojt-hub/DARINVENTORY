// Thin fetch wrapper: JSON in/out, CSRF header, session-expiry handling, loading bar
export class ApiError extends Error {
  constructor(message, status, fields) { super(message); this.status = status; this.fields = fields || null; }
}

let inflight = 0;
function bar(delta) {
  inflight = Math.max(0, inflight + delta);
  const el = document.getElementById('loadbar');
  if (el) el.classList.toggle('on', inflight > 0);
}

export async function api(method, url, body) {
  bar(1);
  try {
    let res;
    try {
      res = await fetch(url, {
        method, credentials: 'same-origin',
        headers: { 'X-Requested-With': 'GSU', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
    }
    if (res.status === 401) { window.location.replace('/login'); throw new ApiError('Session expired.', 401); }
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok) throw new ApiError((data && data.error) || 'Request failed.', res.status, data && data.fields);
    return data;
  } finally { bar(-1); }
}

export const qs = (obj) => {
  const p = new URLSearchParams();
  Object.entries(obj || {}).forEach(([k, v]) => { if (v !== '' && v != null) p.set(k, v); });
  const s = p.toString();
  return s ? '?' + s : '';
};
export const get = (url, params) => api('GET', url + qs(params));
export const post = (url, body) => api('POST', url, body ?? {});
export const put = (url, body) => api('PUT', url, body ?? {});
export const del = (url) => api('DELETE', url);
