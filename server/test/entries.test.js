// Vault entries: CRUD, isolation between users, validation, bulk import.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let S, api, key, other;
before(async () => {
  S = await startServer();
  api = S.client(); key = (await S.register(api, 'owner')).vaultKey;
  other = S.client(); await S.register(other, 'intruder');
});
after(() => S.stop());

const seal = obj => S.C.encryptJSON(key, obj);

describe('CRUD', () => {
  let id;
  test('starts empty', async () => {
    const r = await api('GET', '/api/entries');
    assert.equal(r.status, 200); assert.deepEqual(r.body, []);
  });
  test('create returns an id and timestamps', async () => {
    const r = await api('POST', '/api/entries', await seal({ type: 'login', title: 'GitHub', password: 'Pw-1' }));
    assert.equal(r.status, 201);
    assert.match(r.body.id, /^[0-9a-f-]{36}$/);
    assert.ok(r.body.createdAt <= Date.now() && r.body.updatedAt === r.body.createdAt);
    id = r.body.id;
  });
  test('list returns the ciphertext, which decrypts to the original', async () => {
    const r = await api('GET', '/api/entries');
    assert.equal(r.body.length, 1);
    assert.deepEqual(Object.keys(r.body[0]).sort(), ['createdAt', 'ct', 'id', 'iv', 'updatedAt']);
    assert.equal((await S.C.decryptJSON(key, r.body[0])).title, 'GitHub');
  });
  test('update replaces the ciphertext and bumps updatedAt', async () => {
    const before = (await api('GET', '/api/entries')).body[0];
    await new Promise(r => setTimeout(r, 5));
    const r = await api('PUT', `/api/entries/${id}`, await seal({ type: 'login', title: 'GitHub (work)', password: 'Pw-2' }));
    assert.equal(r.status, 200);
    assert.ok(r.body.updatedAt > before.updatedAt);
    assert.equal(r.body.createdAt, before.createdAt);
    const after = (await api('GET', '/api/entries')).body[0];
    assert.notEqual(after.iv, before.iv);
    assert.equal((await S.C.decryptJSON(key, after)).title, 'GitHub (work)');
  });
  test('delete removes the entry; deleting again gives 404', async () => {
    assert.equal((await api('DELETE', `/api/entries/${id}`)).status, 204);
    assert.deepEqual((await api('GET', '/api/entries')).body, []);
    assert.equal((await api('DELETE', `/api/entries/${id}`)).status, 404);
  });
  test('updating an unknown entry gives 404', async () => {
    const r = await api('PUT', '/api/entries/00000000-0000-0000-0000-000000000000', await seal({ t: 1 }));
    assert.equal(r.status, 404);
  });
  test('list is in creation order', async () => {
    for (const t of ['one', 'two', 'three']) await api('POST', '/api/entries', await seal({ title: t }));
    const list = (await api('GET', '/api/entries')).body;
    const titles = await Promise.all(list.map(async e => (await S.C.decryptJSON(key, e)).title));
    assert.deepEqual(titles, ['one', 'two', 'three']);
  });
});

describe('isolation between users', () => {
  let id;
  before(async () => { id = (await api('POST', '/api/entries', await seal({ title: 'Private' }))).body.id; });
  test("another user cannot see the owner's entries", async () => {
    assert.deepEqual((await other('GET', '/api/entries')).body, []);
  });
  test("another user cannot update the owner's entry", async () => {
    const r = await other('PUT', `/api/entries/${id}`, { iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAA' });
    assert.equal(r.status, 404);
  });
  test("another user cannot delete the owner's entry", async () => {
    assert.equal((await other('DELETE', `/api/entries/${id}`)).status, 404);
    const mine = (await api('GET', '/api/entries')).body.map(e => e.id);
    assert.ok(mine.includes(id));
  });
});

describe('validation', () => {
  const cases = [
    ['empty body', {}],
    ['missing iv', { ct: 'AAAA' }],
    ['missing ct', { iv: 'AAAAAAAAAAAAAAAA' }],
    ['iv not base64', { iv: '!!!!', ct: 'AAAA' }],
    ['iv too long', { iv: 'A'.repeat(32), ct: 'AAAA' }],
    ['ct not a string', { iv: 'AAAAAAAAAAAAAAAA', ct: 123 }],
    ['plaintext instead of ciphertext', { iv: 'AAAAAAAAAAAAAAAA', ct: 'my password is hunter2' }],
  ];
  for (const [name, body] of cases) {
    test(`rejects ${name}`, async () => assert.equal((await api('POST', '/api/entries', body)).status, 400));
  }
  test('rejects malformed entry ids', async () => {
    assert.equal((await api('DELETE', '/api/entries/short')).status, 400);
    assert.equal((await api('DELETE', `/api/entries/${encodeURIComponent("1' OR '1'='1")}`)).status, 400);
  });
  test('SQL-looking content is stored safely as data', async () => {
    const r = await api('POST', '/api/entries', await seal({ title: "'); DROP TABLE entries; --" }));
    assert.equal(r.status, 201);
    assert.equal((await api('GET', '/api/entries')).status, 200);
  });
  test('oversized request is rejected with 413', async () => {
    const r = await api('POST', '/api/entries', { iv: 'AAAAAAAAAAAAAAAA', ct: 'A'.repeat(6 * 1024 * 1024) });
    assert.equal(r.status, 413);
  });
});

describe('bulk import', () => {
  test('imports many entries in one request', async () => {
    const before = (await api('GET', '/api/entries')).body.length;
    const entries = await Promise.all(Array.from({ length: 50 }, (_, i) => seal({ title: `Imported ${i}` })));
    const r = await api('POST', '/api/entries/import', { entries });
    assert.equal(r.status, 201); assert.equal(r.body.imported, 50);
    assert.equal((await api('GET', '/api/entries')).body.length, before + 50);
  });
  test('is all-or-nothing: one bad entry imports nothing', async () => {
    const before = (await api('GET', '/api/entries')).body.length;
    const entries = [await seal({ title: 'ok' }), { iv: 'bad', ct: '!!' }];
    assert.equal((await api('POST', '/api/entries/import', { entries })).status, 400);
    assert.equal((await api('GET', '/api/entries')).body.length, before);
  });
  test('rejects empty and oversized batches', async () => {
    assert.equal((await api('POST', '/api/entries/import', { entries: [] })).status, 400);
    assert.equal((await api('POST', '/api/entries/import', {})).status, 400);
    const many = Array.from({ length: 1001 }, () => ({ iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAA' }));
    assert.equal((await api('POST', '/api/entries/import', { entries: many })).status, 400);
  });
});

test('database never contains entry plaintext', async () => {
  await api('POST', '/api/entries', await seal({ title: 'DistinctiveTitleXYZ', username: 'distinct_user_77', password: 'Distinct-Pass-42!', notes: 'secret note body' }));
  const db = S.dbBytes().toString('latin1');
  for (const s of ['DistinctiveTitleXYZ', 'distinct_user_77', 'Distinct-Pass-42!', 'secret note body']) assert.ok(!db.includes(s), s);
});
