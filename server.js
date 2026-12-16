'use strict';
/**
 * DAR-IMS - Inventory Management System (General Services Unit)
 * Dependency-free HTTP server (Node 22+). Serves the web app and a JSON API.
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { db, now, today, verifyPassword, DB_PATH } = require('./lib/db');
const S = require('./lib/services');
const reports = require('./lib/reports');
const xlsx = require('./lib/xlsx');
const R = require('./lib/ris');
const forms = require('./lib/official-forms');
const importer = require('./lib/importer');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours of inactivity
const COOKIE = 'gsu_sid';
const PUBLIC_DIR = path.join(__dirname, 'public');
const APP_DIR = path.join(__dirname, 'app');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8'
};

// ---------------------------------------------------------------- helpers
const http_ = (status, json, headers) => ({ __http: true, status, json, headers });
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
}
function sendJson(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
function redirect(res, to) { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); }
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new S.HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); }
      catch { reject(new S.HttpError(400, 'Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- sessions
function getSession(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = sha256(token);
  const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash);
  if (!row || row.expires_at < Date.now()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  if (row.expires_at - Date.now() < SESSION_TTL_MS - 60000) db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + SESSION_TTL_MS, hash);
  return { hash };
}
function cookieHeader(req, token, maxAgeSec) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${isHttps(req) ? '; Secure' : ''}`;
}
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 10 * 60 * 1000).unref();

// ---------------------------------------------------------------- login throttling
const attempts = new Map(); // ip -> { n, until }
const MAX_FAILS = 5, LOCK_MS = 5 * 60 * 1000;
function lockedFor(ip) {
  const a = attempts.get(ip);
  if (a && a.until > Date.now()) return Math.ceil((a.until - Date.now()) / 1000);
  return 0;
}
function failLogin(ip) {
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until && a.until <= Date.now()) { a.n = 0; a.until = 0; }
  a.n += 1;
  if (a.n >= MAX_FAILS) a.until = Date.now() + LOCK_MS;
  attempts.set(ip, a);
}

// ---------------------------------------------------------------- routes
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern + '$'), handler, auth: opts.auth !== false, limit: opts.limit });

route('POST', '/api/login', async (ctx) => {
  const ip = ctx.req.socket.remoteAddress || 'unknown';
  const wait = lockedFor(ip);
  if (wait) throw new S.HttpError(429, `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`);
  const username = typeof ctx.body.username === 'string' ? ctx.body.username : '';
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  const admin = db.prepare('SELECT * FROM admin WHERE id = 1').get();
  const passOk = verifyPassword(password, admin.password_hash);   // always evaluated (constant work)
  const userOk = username.length === admin.username.length && crypto.timingSafeEqual(Buffer.from(username), Buffer.from(admin.username));
  if (!(passOk && userOk)) {
    failLogin(ip);
    throw new S.HttpError(401, 'Incorrect username or password.');
  }
  attempts.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').run(sha256(token), Date.now() + SESSION_TTL_MS);
  S.log('security', 'Administrator logged in', '');
  return http_(200, { ok: true, must_change: !!admin.must_change }, { 'Set-Cookie': cookieHeader(ctx.req, token, SESSION_TTL_MS / 1000) });
}, { auth: false });

route('POST', '/api/logout', (ctx) => {
  if (ctx.session) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(ctx.session.hash);
    S.log('security', 'Administrator logged out', '');
  }
  return http_(200, { ok: true }, { 'Set-Cookie': cookieHeader(ctx.req, '', 0) });
}, { auth: false });

route('GET', '/api/session', (ctx) => {
  if (!ctx.session) return http_(401, { authenticated: false });
  const a = db.prepare('SELECT username, must_change FROM admin WHERE id = 1').get();
  return { username: a.username, must_change: !!a.must_change, today: today(), categories: S.categoryNames(), conditions: S.CONDITIONS, settings: S.getSettings() };
}, { auth: false });

route('GET', '/api/dashboard', () => S.dashboard());
route('GET', '/api/items', (ctx) => S.listItems(ctx.query));
route('POST', '/api/items', (ctx) => http_(201, { item: S.createItem(ctx.body) }));
route('GET', '/api/items/(\\d+)', (ctx) => S.itemDetail(Number(ctx.m[1])));
route('PUT', '/api/items/(\\d+)', (ctx) => ({ item: S.updateItem(Number(ctx.m[1]), ctx.body) }));
route('DELETE', '/api/items/(\\d+)', (ctx) => S.deleteItem(Number(ctx.m[1])));

route('POST', '/api/stock/in', (ctx) => S.stockIn(ctx.body));
route('POST', '/api/stock/out', (ctx) => S.stockOut(ctx.body));
route('POST', '/api/stock/adjust', (ctx) => S.adjustStock(ctx.body));
route('GET', '/api/transactions', (ctx) => ({ transactions: S.listTransactions(ctx.query) }));

route('GET', '/api/borrows', (ctx) => ({ borrows: S.listBorrows(ctx.query) }));
route('POST', '/api/borrows', (ctx) => http_(201, S.borrowItem(ctx.body)));
route('POST', '/api/borrows/(\\d+)/return', (ctx) => S.returnItem(Number(ctx.m[1]), ctx.body));

route('GET', '/api/activity', (ctx) => ({ activity: S.listActivity(ctx.query) }));

route('GET', '/api/settings', () => S.getSettingsBundle());
route('PUT', '/api/settings', (ctx) => ({ settings: S.updateSettings(ctx.body) }));
route('POST', '/api/categories', (ctx) => http_(201, { categories: S.addCategory(ctx.body) }));
route('DELETE', '/api/categories/(\\d+)', (ctx) => ({ categories: S.deleteCategory(Number(ctx.m[1])) }));
route('POST', '/api/password', (ctx) => S.changePassword(ctx.body, ctx.session.hash));

const REPORT_ACTIONS = ['generated', 'printed', 'exported to PDF', 'exported to Excel'];
route('GET', '/api/reports/([a-z_]+)', (ctx) => {
  const r = reports.build(ctx.m[1], ctx.query);
  if (ctx.query.log === '1') S.log('report', 'Report generated', r.title);
  return r;
});
route('POST', '/api/reports/log', (ctx) => {
  const title = reports.TITLES[ctx.body.type];
  const action = REPORT_ACTIONS.includes(ctx.body.action) ? ctx.body.action : null;
  if (!title || !action) throw new S.HttpError(400, 'Invalid report log entry.');
  S.log('report', `Report ${action}`, title);
  return { ok: true };
});
route('GET', '/api/reports/([a-z_]+)/xlsx', (ctx) => {
  const r = reports.build(ctx.m[1], ctx.query);
  const q = ctx.query;
  const t = (k) => S.text(q[k]).slice(0, 100);
  const generated = new Date();
  const buf = xlsx.build(r, {
    generatedText: generated.toLocaleString('en-US', { timeZone: process.env.APP_TZ || 'Asia/Manila', dateStyle: 'long', timeStyle: 'short' }),
    preparedBy: t('prepared_by'), preparedPosition: t('prepared_by_position'), notedBy: t('noted_by'), notedPosition: t('noted_by_position'),
    remarks: S.text(q.remarks).slice(0, 500)
  });
  S.log('report', 'Report exported to Excel', r.title);
  const name = `GSU-${r.type.replace(/_/g, '-')}-${today().replace(/-/g, '')}.xlsx`;
  return { raw: buf, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'Content-Disposition': `attachment; filename="${name}"` } };
});

// ---- RIS slips and official forms (RSMI, stock cards)
route('GET', '/api/ris', (ctx) => ({ ris: R.listRis(ctx.query) }));
route('GET', '/api/ris/form', (ctx) => R.formData(ctx.query.date));
route('POST', '/api/ris', (ctx) => http_(201, R.save(ctx.body)));
route('GET', '/api/ris/(\\d+)', (ctx) => ({ ris: R.getRis(Number(ctx.m[1])) }));
route('PUT', '/api/ris/(\\d+)', (ctx) => R.save(ctx.body, Number(ctx.m[1])));
route('POST', '/api/ris/(\\d+)/void', (ctx) => R.voidRis(Number(ctx.m[1]), ctx.body));

const sendBook = (title, b) => {
  S.log('report', `${title} downloaded`, b.label);
  return { raw: b.buf, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'Content-Disposition': `attachment; filename="${b.name}"` } };
};
route('GET', '/api/forms/rsmi', (ctx) => forms.rsmi(ctx.query.period));
route('GET', '/api/forms/rsmi/xlsx', (ctx) => sendBook('RSMI', forms.rsmiBook(ctx.query.period)));
route('GET', '/api/forms/cards/(\\d+)', (ctx) => forms.stockCard(Number(ctx.m[1]), ctx.query.year));
route('GET', '/api/forms/cards/(\\d+)/xlsx', (ctx) => sendBook('Stock card', forms.cardsBook(ctx.query.year, Number(ctx.m[1]))));
route('GET', '/api/forms/cards/xlsx', (ctx) => sendBook('Stock cards', forms.cardsBook(ctx.query.year)));
route('GET', '/api/ris/(\\d+)/xlsx', (ctx) => sendBook('RIS form', forms.risBook(Number(ctx.m[1]))));
route('PUT', '/api/forms/settings', (ctx) => ({ settings: R.updateFormSettings(ctx.body) }));
route('POST', '/api/import/preview', (ctx) => importer.preview(ctx.body), { limit: 8 * 1024 * 1024 });
route('POST', '/api/import', (ctx) => importer.run(ctx.body), { limit: 8 * 1024 * 1024 });

route('GET', '/api/backup', (ctx) => {
  const tmp = path.join(os.tmpdir(), `gsu-backup-${crypto.randomBytes(6).toString('hex')}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const buf = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  S.log('settings', 'Database backup downloaded', '');
  return { raw: buf, type: 'application/octet-stream', headers: { 'Content-Disposition': `attachment; filename="dar-ims-backup-${today()}.db"` } };
});

// ---------------------------------------------------------------- static files
function serveFile(res, baseDir, rel, req) {
  const full = path.normalize(path.join(baseDir, rel));
  if (!full.startsWith(baseDir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).pipe(res);
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  const query = Object.fromEntries(url.searchParams);
  try {
    const session = getSession(req);

    if (pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }

    // ---- API
    if (pathname.startsWith('/api/')) {
      const method = req.method;
      if (method !== 'GET' && method !== 'HEAD') {
        // CSRF defence: custom header (forces CORS preflight) + same-origin check
        if (req.headers['x-requested-with'] !== 'GSU') throw new S.HttpError(403, 'Forbidden.');
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new S.HttpError(403, 'Forbidden.');
      }
      const r = routes.find((x) => x.method === method && x.re.test(pathname));
      if (!r) throw new S.HttpError(404, 'Not found.');
      if (r.auth && !session) throw new S.HttpError(401, 'Your session has expired. Please log in again.');
      const body = method === 'POST' || method === 'PUT' ? await readBody(req, r.limit) : {};
      const out = await r.handler({ req, res, session, query, body, m: pathname.match(r.re) });
      if (out && out.raw) {
        res.writeHead(200, { 'Content-Type': out.type, 'Content-Length': out.raw.length, 'Cache-Control': 'no-store', ...(out.headers || {}) });
        return res.end(out.raw);
      }
      if (out && out.__http) return sendJson(res, out.status, out.json, out.headers || {});
      return sendJson(res, 200, out);
    }

    // ---- pages
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (pathname === '/login' || pathname === '/login.html') {
      if (session) return redirect(res, '/');
      return serveFile(res, PUBLIC_DIR, 'login.html', req);
    }
    if (pathname === '/' || pathname === '/index.html') {
      if (!session) return redirect(res, '/login');
      return serveFile(res, APP_DIR, 'index.html', req);
    }
    if (pathname.startsWith('/app/')) {                // application code: administrator only
      if (!session) { res.writeHead(401, { 'Content-Type': 'text/plain' }); return res.end('Unauthorized'); }
      return serveFile(res, APP_DIR, pathname.slice(5), req);
    }
    if (pathname === '/login.js' || pathname === '/favicon.svg' || pathname === '/logo.png' || pathname.startsWith('/css/')) {
      return serveFile(res, PUBLIC_DIR, pathname.slice(1), req);
    }
    if (!session) return redirect(res, '/login');
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    if (err instanceof S.HttpError) {
      return sendJson(res, err.status, { error: err.message, fields: err.fields || undefined });
    }
    console.error('[error]', err);
    sendJson(res, 500, { error: 'Something went wrong on the server. Please try again.' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  DAR-IMS  |  GSU Inventory Management System`);
  console.log(`  Running at  http://localhost:${PORT}`);
  console.log(`  Database    ${DB_PATH}`);
  console.log(`  Started     ${now()}\n`);
});

process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
process.on('SIGINT', () => { server.close(() => process.exit(0)); });
