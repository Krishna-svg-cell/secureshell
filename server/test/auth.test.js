// Authentication: registration, login, sessions, password change, recovery.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { startServer, ITER } from './helpers.js';

let S;
before(async () => { S = await startServer(); });
after(() => S.stop());

describe('registration', () => {
  test('creates an account, returns the profile and a session', async () => {
    const api = S.client();
    const { res } = await S.register(api, 'alice');
    assert.equal(res.status, 201);
    assert.equal(res.body.username, 'alice');
    assert.equal(res.body.kdf.iterations, ITER);
    assert.ok(res.body.protectedKey.iv && res.body.protectedKey.ct);
    assert.equal(res.body.auth_hash, undefined, 'server never returns the stored hash');
    assert.equal((await api('GET', '/api/auth/me')).status, 200);
  });

  test('session cookie is HttpOnly and SameSite=Strict', async () => {
    const { res } = await S.register(S.client(), 'cookieuser');
    assert.match(res.setCookie, /HttpOnly/i);
    assert.match(res.setCookie, /SameSite=Strict/i);
  });

  test('neither the password nor the raw auth hash is stored', async () => {
    const reg = await S.register(S.client(), 'secretive', 'Very-Distinctive-Pw-991');
    const db = S.dbBytes().toString('latin1');
    assert.ok(!db.includes('Very-Distinctive-Pw-991'));
    assert.ok(!db.includes(reg.body.authHash));
    assert.ok(!db.includes(reg.recoveryKey.replace(/-/g, '')));
  });

  test('usernames are unique, case-insensitively', async () => {
    await S.register(S.client(), 'Bob');
    const r = (await S.register(S.client(), 'bob')).res;
    assert.equal(r.status, 409);
  });

  const bad = [
    ['username too short', b => { b.username = 'ab'; }],
    ['username with spaces', b => { b.username = 'bad name'; }],
    ['username with SQL', b => { b.username = "x' OR '1'='1"; }],
    ['empty display name', b => { b.displayName = '   '; }],
    ['display name too long', b => { b.displayName = 'x'.repeat(61); }],
    ['auth hash not hex', b => { b.authHash = 'z'.repeat(64); }],
    ['auth hash wrong length', b => { b.authHash = 'a'.repeat(63); }],
    ['iterations too low', b => { b.iterations = 1000; }],
    ['iterations too high', b => { b.iterations = 10_000_000; }],
    ['iterations not integer', b => { b.iterations = '250000'; }],
    ['salt not base64', b => { b.salt = '***'; }],
    ['protected key missing', b => { delete b.protectedKey; }],
    ['protected key iv too long', b => { b.protectedKey = { iv: 'A'.repeat(40), ct: 'AAAA' }; }],
    ['recovery missing', b => { delete b.recovery; }],
  ];
  for (const [name, mutate] of bad) {
    test(`rejects invalid input: ${name}`, async () => {
      const reg = await S.C.buildRegistration({ username: 'valid_user', displayName: 'V', password: 'Valid-Password-1', iterations: ITER });
      mutate(reg.body);
      const r = await S.client()('POST', '/api/auth/register', reg.body);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.ok(r.body.error);
    });
  }

  test('rejects malformed JSON with 400', async () => {
    const r = await S.client()('POST', '/api/auth/register', '{"username":', { raw: true });
    assert.equal(r.status, 400);
  });
});

describe('login', () => {
  before(async () => { await S.register(S.client(), 'carol', 'Carol-Password-123'); });

  test('correct password signs in and unlocks the vault key', async () => {
    const api = S.client();
    const { res, vaultKey } = await S.login(api, 'carol', 'Carol-Password-123');
    assert.equal(res.status, 200);
    assert.ok(vaultKey);
  });

  test('username is case-insensitive', async () => {
    const { res } = await S.login(S.client(), 'CAROL', 'Carol-Password-123');
    assert.equal(res.status, 200);
  });

  test('wrong password and unknown user return the same 401 error', async () => {
    const a = await S.login(S.client(), 'carol', 'not-the-password');
    const b = await S.login(S.client(), 'nobody_here', 'not-the-password');
    assert.equal(a.res.status, 401); assert.equal(b.res.status, 401);
    assert.equal(a.res.body.error, b.res.body.error);
  });

  test('unknown usernames get stable, realistic-looking parameters (no enumeration)', async () => {
    const api = S.client();
    const p1 = await api('GET', '/api/auth/params?username=ghost');
    const p2 = await api('GET', '/api/auth/params?username=GHOST');
    const real = await api('GET', '/api/auth/params?username=carol');
    assert.equal(p1.status, 200);
    assert.deepEqual(p1.body, p2.body, 'same answer every time');
    assert.deepEqual(Object.keys(p1.body).sort(), Object.keys(real.body).sort());
    assert.equal(Buffer.from(p1.body.salt, 'base64').length, 16);
  });

  test('params requires a valid username', async () => {
    assert.equal((await S.client()('GET', '/api/auth/params')).status, 400);
    assert.equal((await S.client()('GET', '/api/auth/params?username=a%20b')).status, 400);
  });

  test('failed sign-in is recorded in the activity log', async () => {
    await S.login(S.client(), 'carol', 'wrong-again');
    const api = S.client(); await S.login(api, 'carol', 'Carol-Password-123');
    const events = (await api('GET', '/api/account/activity')).body.map(a => a.event);
    assert.ok(events.includes('Failed sign-in'));
  });
});

describe('sessions', () => {
  let api, userId;
  before(async () => {
    api = S.client();
    await S.register(api, 'dave');
    userId = jwt.decode(decodeURIComponent(api.cookie().split('=')[1])).uid;
  });

  test('requests without a cookie are rejected', async () => {
    assert.equal((await S.client()('GET', '/api/auth/me')).status, 401);
    assert.equal((await S.client()('GET', '/api/entries')).status, 401);
  });

  test('a tampered token is rejected', async () => {
    const c = S.client(); c.setCookie(api.cookie().slice(0, -3) + 'abc');
    assert.equal((await c('GET', '/api/entries')).status, 401);
  });

  test('a token signed with a different secret is rejected', async () => {
    const c = S.client(); c.setCookie('ss_session=' + jwt.sign({ uid: userId, tv: 0 }, 'attacker-secret'));
    assert.equal((await c('GET', '/api/entries')).status, 401);
  });

  test('an unsigned ("alg: none") token is rejected', async () => {
    const c = S.client(); c.setCookie('ss_session=' + jwt.sign({ uid: userId, tv: 0 }, null, { algorithm: 'none' }));
    assert.equal((await c('GET', '/api/entries')).status, 401);
  });

  test('an expired token is rejected', async () => {
    const { SECRET } = await import('../src/security.js');
    const c = S.client(); c.setCookie('ss_session=' + jwt.sign({ uid: userId, tv: 0 }, SECRET, { expiresIn: -10 }));
    assert.equal((await c('GET', '/api/entries')).status, 401);
  });

  test('logout clears the cookie', async () => {
    const c = S.client(); await S.login(c, 'dave', 'dave-Password-123');
    const r = await c('POST', '/api/auth/logout');
    assert.equal(r.status, 200);
    assert.match(r.setCookie, /ss_session=;/);
    assert.equal((await c('GET', '/api/entries')).status, 401);
  });
});

describe('change master password', () => {
  test('wrong current password → 403 and nothing changes', async () => {
    const api = S.client(); const reg = await S.register(api, 'erin');
    const next = await S.C.rewrapForNewPassword(reg.vaultKey, 'Erin-New-Password-9', ITER);
    const r = await api('POST', '/api/auth/change-password', { currentAuthHash: 'a'.repeat(64), ...next });
    assert.equal(r.status, 403);
    assert.equal((await S.login(S.client(), 'erin', reg.password)).res.status, 200);
  });

  test('new password works, old fails, entries survive, other devices are signed out', async () => {
    const api = S.client(); const reg = await S.register(api, 'frank');
    await api('POST', '/api/entries', await S.C.encryptJSON(reg.vaultKey, { title: 'Kept' }));
    const other = S.client(); await S.login(other, 'frank', reg.password);

    const cur = await S.C.deriveFromPassword(reg.password, reg.body.salt, ITER);
    const next = await S.C.rewrapForNewPassword(reg.vaultKey, 'Frank-New-Password-9', ITER);
    const r = await api('POST', '/api/auth/change-password', { currentAuthHash: cur.authHash, ...next });
    assert.equal(r.status, 200);

    assert.equal((await api('GET', '/api/entries')).status, 200, 'this device stays signed in');
    assert.equal((await other('GET', '/api/entries')).status, 401, 'other device is signed out');
    assert.equal((await S.login(S.client(), 'frank', reg.password)).res.status, 401, 'old password fails');
    const fresh = await S.login(S.client(), 'frank', 'Frank-New-Password-9');
    assert.equal(fresh.res.status, 200);
    const list = await api('GET', '/api/entries');
    assert.equal((await S.C.decryptJSON(fresh.vaultKey, list.body[0])).title, 'Kept');
  });

  test('requires a session', async () => {
    assert.equal((await S.client()('POST', '/api/auth/change-password', {})).status, 401);
  });
});

describe('recovery key', () => {
  test('resets the password, keeps entries and signs out other sessions', async () => {
    const api = S.client(); const reg = await S.register(api, 'grace');
    await api('POST', '/api/entries', await S.C.encryptJSON(reg.vaultKey, { title: 'Survives' }));

    const c = S.client();
    const rp = (await c('POST', '/api/auth/recovery/params', { username: 'grace' })).body;
    const rec = await S.C.deriveFromRecoveryKey(reg.recoveryKey, rp.salt, rp.iterations);
    const key = await S.C.unwrapVaultKey(rp.blob, rec.encKey);
    const next = await S.C.rewrapForNewPassword(key, 'Grace-Recovered-Pw-1', ITER);
    const r = await c('POST', '/api/auth/recovery/reset', { username: 'grace', recoveryAuthHash: rec.authHash, ...next });
    assert.equal(r.status, 200);

    assert.equal((await api('GET', '/api/entries')).status, 401, 'old session ended');
    const list = await c('GET', '/api/entries');
    assert.equal((await S.C.decryptJSON(key, list.body[0])).title, 'Survives');
    assert.equal((await S.login(S.client(), 'grace', reg.password)).res.status, 401);
    assert.equal((await S.login(S.client(), 'grace', 'Grace-Recovered-Pw-1')).res.status, 200);
  });

  test('wrong recovery key is rejected', async () => {
    const reg = await S.register(S.client(), 'heidi');
    const c = S.client();
    const rp = (await c('POST', '/api/auth/recovery/params', { username: 'heidi' })).body;
    const wrong = await S.C.deriveFromRecoveryKey(S.C.generateRecoveryKey(), rp.salt, rp.iterations);
    await assert.rejects(S.C.unwrapVaultKey(rp.blob, wrong.encKey), 'cannot unwrap locally');
    const next = await S.C.rewrapForNewPassword(reg.vaultKey, 'Attacker-Pw-123', ITER);
    const r = await c('POST', '/api/auth/recovery/reset', { username: 'heidi', recoveryAuthHash: wrong.authHash, ...next });
    assert.equal(r.status, 401);
    assert.equal((await S.login(S.client(), 'heidi', reg.password)).res.status, 200, 'password unchanged');
  });

  test('unknown users get a same-shaped, stable recovery response', async () => {
    await S.register(S.client(), 'ivan');
    const c = S.client();
    const real = (await c('POST', '/api/auth/recovery/params', { username: 'ivan' })).body;
    const fake1 = (await c('POST', '/api/auth/recovery/params', { username: 'nope_user' })).body;
    const fake2 = (await c('POST', '/api/auth/recovery/params', { username: 'nope_user' })).body;
    assert.deepEqual(Object.keys(fake1).sort(), Object.keys(real).sort());
    assert.deepEqual(Object.keys(fake1.blob).sort(), ['ct', 'iv']);
    assert.deepEqual(fake1, fake2);
  });
});
