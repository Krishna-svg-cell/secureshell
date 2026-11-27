// Vault entry routes (REST).
// Every entry arrives already encrypted with AES-256-GCM in the browser.
// The server stores and returns { id, iv, ct } and cannot read any of it:
// title, username, password, URL, category and notes are all inside `ct`.
import { Router } from 'express';
import crypto from 'node:crypto';
import { all, get, run, transaction } from '../db.js';
import { requireAuth, sealed, BadRequest } from '../security.js';

const router = Router();
router.use(requireAuth);

const MAX_ENTRIES = 5000;
const ID = /^[a-zA-Z0-9_-]{8,64}$/;

function row(r) {
  return { id: r.id, iv: r.iv, ct: r.ct, createdAt: r.created_at, updatedAt: r.updated_at };
}

// GET /api/entries – all of the user's encrypted entries
router.get('/', (req, res) => {
  const rows = all('SELECT * FROM entries WHERE user_id = ? ORDER BY created_at', [req.userId]);
  res.json(rows.map(row));
});

// POST /api/entries – add one encrypted entry
router.post('/', (req, res) => {
  const data = JSON.parse(sealed(req.body, 'entry'));
  const count = get('SELECT COUNT(*) AS n FROM entries WHERE user_id = ?', [req.userId]).n;
  if (count >= MAX_ENTRIES) throw new BadRequest(`Vault limit of ${MAX_ENTRIES} entries reached`);
  const id = crypto.randomUUID();
  const now = Date.now();
  run('INSERT INTO entries (id, user_id, iv, ct, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, req.userId, data.iv, data.ct, now, now]);
  res.status(201).json(row(get('SELECT * FROM entries WHERE id = ?', [id])));
});

// PUT /api/entries/:id – replace one entry's ciphertext
router.put('/:id', (req, res) => {
  if (!ID.test(req.params.id)) throw new BadRequest('Invalid entry id');
  const data = JSON.parse(sealed(req.body, 'entry'));
  const changed = run('UPDATE entries SET iv = ?, ct = ?, updated_at = ? WHERE id = ? AND user_id = ?',
                      [data.iv, data.ct, Date.now(), req.params.id, req.userId]);
  if (!changed) return res.status(404).json({ error: 'Entry not found' });
  res.json(row(get('SELECT * FROM entries WHERE id = ?', [req.params.id])));
});

// DELETE /api/entries/:id
router.delete('/:id', (req, res) => {
  if (!ID.test(req.params.id)) throw new BadRequest('Invalid entry id');
  const changed = run('DELETE FROM entries WHERE id = ? AND user_id = ?', [req.params.id, req.userId]);
  if (!changed) return res.status(404).json({ error: 'Entry not found' });
  res.status(204).end();
});

// POST /api/entries/import – add many encrypted entries in one transaction
router.post('/import', (req, res) => {
  const list = req.body?.entries;
  if (!Array.isArray(list) || !list.length || list.length > 1000) throw new BadRequest('Send 1–1000 entries');
  const items = list.map(e => JSON.parse(sealed(e, 'entry')));
  const count = get('SELECT COUNT(*) AS n FROM entries WHERE user_id = ?', [req.userId]).n;
  if (count + items.length > MAX_ENTRIES) throw new BadRequest(`Vault limit of ${MAX_ENTRIES} entries reached`);
  const now = Date.now();
  transaction(({ exec }) => {
    for (const it of items) {
      exec('INSERT INTO entries (id, user_id, iv, ct, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
           [crypto.randomUUID(), req.userId, it.iv, it.ct, now, now]);
    }
  });
  res.status(201).json({ imported: items.length });
});

export default router;
