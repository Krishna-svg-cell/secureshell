// Unit tests for the network layer (api.js + vault.js) with a mocked server.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/lib/crypto.js';

// Minimal browser globals
globalThis.window = new EventTarget();
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t, o); this.detail = o?.detail; } };

let calls, responder;
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : undefined });
  const { status = 200, body } = await responder(url, opts);
  return { ok: status < 400, status, json: async () => body };
};
beforeEach(() => { calls = []; });

const { api, ApiError } = await import('../src/lib/api.js');
const V = await import('../src/lib/vault.js');

describe('api.js', () => {
  test('sends JSON with same-origin credentials and parses the reply', async () => {
    let seen;
    responder = (url, opts) => { seen = opts; return { body: { ok: 1 } }; };
    assert.deepEqual(await api.post('/api/x', { a: 1 }), { ok: 1 });
    assert.equal(seen.credentials, 'same-origin');
    assert.equal(seen.headers['Content-Type'], 'application/json');
  });
  test('turns error responses into ApiError with the server message', async () => {
    responder = () => ({ status: 409, body: { error: 'That username is already taken' } });
    await assert.rejects(api.post('/api/auth/register', {}), e => e instanceof ApiError && e.status === 409 && /taken/.test(e.message));
  });
  test('204 returns null', async () => {
    responder = () => ({ status: 204 });
    assert.equal(await api.del('/api/entries/x'), null);
  });
  test('network failure gives a friendly message', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    await assert.rejects(api.get('/api/x'), /Cannot reach the SecureSpace server/);
    globalThis.fetch = real;
  });
  test('401 on a vault endpoint fires "session ended"; 401 on sign-in does not', async () => {
    let fired = 0; window.addEventListener('ss:session-ended', () => fired++);
    responder = () => ({ status: 401, body: { error: 'no' } });
    await assert.rejects(api.get('/api/entries'));
    assert.equal(fired, 1);
    await assert.rejects(api.post('/api/auth/login', {}));
    assert.equal(fired, 1, 'wrong password at sign-in is not a session end');
  });
});

describe('vault.js', () => {
  test('createEntry sends only ciphertext, never plaintext fields', async () => {
    const key = await C.generateVaultKey();
    responder = () => ({ status: 201, body: { id: 'abc-123-def', createdAt: 1, updatedAt: 1 } });
    const saved = await V.createEntry(key, { title: 'GitHub', password: 'TopSecret!', type: 'login' });
    assert.equal(calls[0].method, 'POST'); assert.equal(calls[0].url, '/api/entries');
    assert.deepEqual(Object.keys(calls[0].body).sort(), ['ct', 'iv']);
    assert.ok(!JSON.stringify(calls[0].body).includes('TopSecret!'));
    assert.equal(saved.id, 'abc-123-def'); assert.equal(saved.title, 'GitHub');
    assert.deepEqual(await C.decryptJSON(key, calls[0].body), { title: 'GitHub', password: 'TopSecret!', type: 'login' });
  });
  test('updateEntry does not put id/timestamps inside the ciphertext', async () => {
    const key = await C.generateVaultKey();
    responder = () => ({ body: { updatedAt: 99 } });
    const out = await V.updateEntry(key, { id: 'abc-123-def', createdAt: 1, updatedAt: 2, title: 'T' });
    assert.equal(calls[0].method, 'PUT'); assert.equal(calls[0].url, '/api/entries/abc-123-def');
    assert.deepEqual(await C.decryptJSON(key, calls[0].body), { title: 'T' });
    assert.equal(out.updatedAt, 99);
  });
  test('deleteEntry calls DELETE', async () => {
    responder = () => ({ status: 204 });
    await V.deleteEntry('abc-123-def');
    assert.deepEqual([calls[0].method, calls[0].url], ['DELETE', '/api/entries/abc-123-def']);
  });
  test('loadEntries decrypts entries and counts ones that fail', async () => {
    const key = await C.generateVaultKey();
    const good = await C.encryptJSON(key, { title: 'Good' });
    const foreign = await C.encryptJSON(await C.generateVaultKey(), { title: 'Other key' });
    responder = () => ({ body: [{ id: '1', createdAt: 5, updatedAt: 6, ...good }, { id: '2', createdAt: 5, updatedAt: 6, ...foreign }] });
    const { entries, failed } = await V.loadEntries(key);
    assert.equal(failed, 1);
    assert.deepEqual(entries, [{ id: '1', createdAt: 5, updatedAt: 6, title: 'Good' }]);
  });
});
