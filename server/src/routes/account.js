// Account routes: settings, activity log, encrypted backup, delete account.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { all, get, run, transaction } from '../db.js';
import { requireAuth, clearSession, authHash, BadRequest, asyncHandler } from '../security.js';

const router = Router();
router.use(requireAuth);

const THEMES = ['dark', 'amoled', 'blue', 'purple', 'emerald'];

// PUT /api/account/settings – non-secret preferences only
router.put('/settings', (req, res) => {
  const user = get('SELECT settings FROM users WHERE id = ?', [req.userId]);
  const current = JSON.parse(user.settings || '{}');
  const b = req.body || {};
  if (b.autoLockMinutes !== undefined) {
    if (![1, 5, 15, 30, 60].includes(b.autoLockMinutes)) throw new BadRequest('Invalid auto-lock time');
    current.autoLockMinutes = b.autoLockMinutes;
  }
  if (b.theme !== undefined) {
    if (!THEMES.includes(b.theme)) throw new BadRequest('Invalid theme');
    current.theme = b.theme;
  }
  run('UPDATE users SET settings = ? WHERE id = ?', [JSON.stringify(current), req.userId]);
  res.json(current);
});

// GET /api/account/activity – recent sign-ins and security events
router.get('/activity', (req, res) => {
  const rows = all('SELECT event, ip, user_agent, created_at FROM activity WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20', [req.userId]);
  res.json(rows.map(r => ({ event: r.event, ip: r.ip, userAgent: r.user_agent, at: r.created_at })));
});

// GET /api/account/backup – everything needed to restore, still encrypted
router.get('/backup', (req, res) => {
  const u = get('SELECT username, kdf_salt, kdf_iterations, protected_key FROM users WHERE id = ?', [req.userId]);
  const entries = all('SELECT iv, ct, created_at, updated_at FROM entries WHERE user_id = ?', [req.userId]);
  res.setHeader('Content-Disposition', `attachment; filename="securespace-backup-${u.username}.json"`);
  res.json({
    format: 'securespace-backup', version: 2, exportedAt: Date.now(), username: u.username,
    kdf: { salt: u.kdf_salt, iterations: u.kdf_iterations }, protectedKey: JSON.parse(u.protected_key),
    entries: entries.map(e => ({ iv: e.iv, ct: e.ct, createdAt: e.created_at, updatedAt: e.updated_at })),
  });
});

// DELETE /api/account – permanently delete the account and all entries
router.delete('/', asyncHandler(async (req, res) => {
  const hash = authHash(req.body?.authHash);
  const user = get('SELECT auth_hash FROM users WHERE id = ?', [req.userId]);
  if (!user || !(await bcrypt.compare(hash, user.auth_hash))) {
    return res.status(403).json({ error: 'Master password is incorrect' }); // 403, not 401: the session itself is fine
  }
  transaction(({ exec }) => {
    exec('DELETE FROM entries WHERE user_id = ?', [req.userId]);
    exec('DELETE FROM activity WHERE user_id = ?', [req.userId]);
    exec('DELETE FROM users WHERE id = ?', [req.userId]);
  });
  clearSession(res);
  res.json({ ok: true });
}));

export default router;
