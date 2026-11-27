// Account: settings, activity log, backup, deletion.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, ITER } from './helpers.js';

let S;
before(async () => { S = await startServer(); });
after(() => S.stop());

describe('settings', () => {
  let api;
  before(async () => { api = S.client(); await S.register(api, 'sam'); });
  test('new accounts get default settings', async () => {
    assert.deepEqual((await api('GET', '/api/auth/me')).body.settings, { autoLockMinutes: 5, theme: 'dark' });
  });
  test('valid changes are saved and returned on /me', async () => {
    assert.equal((await api('PUT', '/api/account/settings', { theme: 'purple', autoLockMinutes: 15 })).status, 200);
    assert.deepEqual((await api('GET', '/api/auth/me')).body.settings, { autoLockMinutes: 15, theme: 'purple' });
  });
  test('partial update keeps other settings', async () => {
    await api('PUT', '/api/account/settings', { theme: 'blue' });
    assert.equal((await api('GET', '/api/auth/me')).body.settings.autoLockMinutes, 15);
  });
  for (const [name, body] of [['unknown theme', { theme: 'neon' }], ['auto-lock 0', { autoLockMinutes: 0 }], ['auto-lock as string', { autoLockMinutes: '5' }], ['auto-lock 7', { autoLockMinutes: 7 }]]) {
    test(`rejects ${name}`, async () => assert.equal((await api('PUT', '/api/account/settings', body)).status, 400));
  }
  test('unknown keys are ignored, not stored', async () => {
    await api('PUT', '/api/account/settings', { isAdmin: true });
    assert.equal((await api('GET', '/api/auth/me')).body.settings.isAdmin, undefined);
  });
});

describe('activity log', () => {
  test('records security events newest first, with the device', async () => {
    const api = S.client(); const reg = await S.register(api, 'tina');
    await S.login(S.client(), 'tina', 'wrong-password');
    await S.login(api, 'tina', reg.password);
    const r = await api('GET', '/api/account/activity', undefined, {});
    assert.deepEqual(r.body.map(a => a.event), ['Signed in', 'Failed sign-in', 'Account created']);
    assert.ok(r.body[0].at >= r.body[1].at);
    assert.ok('userAgent' in r.body[0]);
  });
  test('is capped (oldest events are dropped)', async () => {
    const api = S.client(); const reg = await S.register(api, 'uma');
    for (let i = 0; i < 55; i++) await S.login(S.client(), 'uma', reg.password);
    const r = await api('GET', '/api/account/activity');
    assert.equal(r.body.length, 20, 'API returns the latest 20');
    const { all } = await import('../src/db.js');
    assert.equal(all("SELECT COUNT(*) AS n FROM activity a JOIN users u ON u.id = a.user_id WHERE u.username = 'uma'")[0].n, 50);
  });
});

describe('encrypted backup', () => {
  test('contains everything needed to restore, and only ciphertext', async () => {
    const api = S.client(); const reg = await S.register(api, 'vic', 'Vic-Backup-Password-1');
    await api('POST', '/api/entries', await S.C.encryptJSON(reg.vaultKey, { title: 'Backed up', password: 'BackupSecret!' }));
    const r = await api('GET', '/api/account/backup');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /attachment/);
    const b = r.body;
    assert.equal(b.format, 'securespace-backup');
    assert.ok(!JSON.stringify(b).includes('BackupSecret!'));
    // restore offline: password → key → entries
    const d = await S.C.deriveFromPassword('Vic-Backup-Password-1', b.kdf.salt, b.kdf.iterations);
    const vk = await S.C.unwrapVaultKey(b.protectedKey, d.encKey);
    assert.equal((await S.C.decryptJSON(vk, b.entries[0])).title, 'Backed up');
  });
});

describe('delete account', () => {
  test('wrong password → 403 and the session stays valid', async () => {
    const api = S.client(); await S.register(api, 'wendy');
    const r = await api('DELETE', '/api/account', { authHash: 'b'.repeat(64) });
    assert.equal(r.status, 403);
    assert.equal((await api('GET', '/api/auth/me')).status, 200);
  });
  test('removes the user, entries and activity, and ends all sessions', async () => {
    const api = S.client(); const reg = await S.register(api, 'xena');
    await api('POST', '/api/entries', await S.C.encryptJSON(reg.vaultKey, { t: 1 }));
    const second = S.client(); await S.login(second, 'xena', reg.password);
    const d = await S.C.deriveFromPassword(reg.password, reg.body.salt, ITER);
    assert.equal((await api('DELETE', '/api/account', { authHash: d.authHash })).status, 200);

    const { all } = await import('../src/db.js');
    assert.equal(all("SELECT COUNT(*) AS n FROM users WHERE username = 'xena'")[0].n, 0);
    assert.equal(all('SELECT COUNT(*) AS n FROM entries e LEFT JOIN users u ON u.id = e.user_id WHERE u.id IS NULL')[0].n, 0, 'no orphan entries');
    assert.equal(all('SELECT COUNT(*) AS n FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE u.id IS NULL')[0].n, 0, 'no orphan activity');

    assert.equal((await api('GET', '/api/entries')).status, 401);
    const post = await second('POST', '/api/entries', await S.C.encryptJSON(reg.vaultKey, { t: 2 }));
    assert.equal(post.status, 401, 'other session gets 401, not a server error');
    assert.equal((await S.login(S.client(), 'xena', reg.password)).res.status, 401);
    assert.equal((await S.register(S.client(), 'xena')).res.status, 201, 'username can be reused');
  });
});
