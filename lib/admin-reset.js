'use strict';
/**
 * "Forgot password" for the single administrator, usable only by someone who can edit the server's variables.
 *   ADMIN_RESET_PASSWORD   the temporary password to set
 *   ADMIN_RESET_USERNAME   optional, the username to set
 * Each value is applied once. Later restarts do not undo a password changed in Settings; to reset again, use a different value.
 */
module.exports = function applyAdminReset(db, { hashPassword, verifyPassword, now }) {
  const password = process.env.ADMIN_RESET_PASSWORD || '';
  const username = (process.env.ADMIN_RESET_USERNAME || '').trim();
  if (!password) return false;
  if (password.length > 128 || username.length > 60) { console.error('[admin reset] ignored: the value is too long.'); return false; }

  db.exec('CREATE TABLE IF NOT EXISTS admin_reset (id INTEGER PRIMARY KEY CHECK (id = 1), applied_hash TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const key = `${username}\n${password}`;
  const last = db.prepare('SELECT applied_hash FROM admin_reset WHERE id = 1').get();
  if (last && verifyPassword(key, last.applied_hash)) return false;                      // this value was already used

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE admin SET username = COALESCE(NULLIF(?, ''), username), password_hash = ?, must_change = 1, updated_at = ? WHERE id = 1").run(username, hashPassword(password), now());
    db.prepare('DELETE FROM sessions').run();
    db.prepare('INSERT INTO admin_reset (id, applied_hash, applied_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET applied_hash = excluded.applied_hash, applied_at = excluded.applied_at').run(hashPassword(key), now());
    db.prepare("INSERT INTO activity_log (kind, action, details, created_at) VALUES ('security', 'Password reset', 'Administrator login was reset from the server variables', ?)").run(now());
    db.exec('COMMIT');
  } catch (err) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw err; }
  console.log('  [admin reset] The administrator login was reset. Change the password in Settings after logging in.');
  return true;
};
