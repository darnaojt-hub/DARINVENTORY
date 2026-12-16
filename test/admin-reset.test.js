'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ims-')), 't.db');
// each call is a fresh server start
const start = (env, code) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '-e', `const d=require('./lib/db');const a=()=>d.db.prepare('SELECT * FROM admin').get();${code}`],
  { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, DB_PATH: DB, ...env } }).toString().trim().split('\n').pop());
const check = (pw) => `console.log(JSON.stringify([a().username, d.verifyPassword(${JSON.stringify(pw)}, a().password_hash), a().must_change, d.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n]))`;
const env = { ADMIN_RESET_USERNAME: 'GSU', ADMIN_RESET_PASSWORD: 'Temp-Pass' };

test('without the variable nothing changes', () => {
  start({}, "d.db.prepare(\"INSERT INTO sessions VALUES ('x', 9e15)\").run(); d.db.prepare('UPDATE admin SET password_hash=?, must_change=0').run(d.hashPassword('forgotten1')); console.log('1')");
  assert.deepEqual(start({}, check('forgotten1')), ['GSU', true, 0, 1]);
});
test('the reset sets the login and signs everyone out', () => assert.deepEqual(start(env, check('Temp-Pass')), ['GSU', true, 1, 0]));
test('a restart does not undo a password changed afterwards', () => {
  start(env, "d.db.prepare('UPDATE admin SET password_hash=?, must_change=0').run(d.hashPassword('MyNewPass1')); console.log('1')");
  assert.deepEqual(start(env, check('MyNewPass1')), ['GSU', true, 0, 0]);
});
test('a different value resets again', () => assert.deepEqual(start({ ...env, ADMIN_RESET_PASSWORD: 'Another-1' }, check('Another-1')), ['GSU', true, 1, 0]));
