import { run } from './db.js';

const KEEP = 50; // activity rows kept per user

export function logActivity(req, userId, event) {
  const ua = String(req.get('user-agent') || '').slice(0, 300);
  run('INSERT INTO activity (user_id, event, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?)',
      [userId, event, req.ip || null, ua, Date.now()]);
  run(`DELETE FROM activity WHERE user_id = ? AND id NOT IN
         (SELECT id FROM activity WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)`,
      [userId, userId, KEEP]);
}
