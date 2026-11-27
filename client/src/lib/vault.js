// Vault operations: everything here encrypts before sending and decrypts
// after receiving, so only ciphertext ever crosses the network.
import { api } from './api.js';
import * as C from './crypto.js';

export const CATEGORIES = ['Personal', 'Work', 'Social', 'Banking', 'Shopping', 'Entertainment', 'Other'];

/** Decrypt the list returned by GET /api/entries. Entries that fail to decrypt are reported, not dropped silently. */
export async function loadEntries(vaultKey) {
  const rows = await api.get('/api/entries');
  const out = [];
  let failed = 0;
  for (const r of rows) {
    try {
      out.push({ id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, ...(await C.decryptJSON(vaultKey, r)) });
    } catch { failed++; }
  }
  return { entries: out, failed };
}

function payload(entry) {
  const { id, createdAt, updatedAt, ...data } = entry; // eslint-disable-line no-unused-vars
  return data;
}

export async function createEntry(vaultKey, entry) {
  const r = await api.post('/api/entries', await C.encryptJSON(vaultKey, payload(entry)));
  return { ...entry, id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt };
}

export async function updateEntry(vaultKey, entry) {
  const r = await api.put(`/api/entries/${entry.id}`, await C.encryptJSON(vaultKey, payload(entry)));
  return { ...entry, updatedAt: r.updatedAt };
}

export async function deleteEntry(id) {
  await api.del(`/api/entries/${id}`);
}

/** Groups of entries that share the same password. */
export function findReused(entries) {
  const map = new Map();
  for (const e of entries) {
    if (e.type !== 'login' || !e.password) continue;
    if (!map.has(e.password)) map.set(e.password, []);
    map.get(e.password).push(e);
  }
  return [...map.values()].filter(g => g.length > 1);
}

export function daysSince(ts) {
  return Math.floor((Date.now() - (ts || Date.now())) / 86400000);
}
