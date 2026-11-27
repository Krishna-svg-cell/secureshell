// Unit tests for the client-side cryptography module.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/lib/crypto.js';

const ITER = 100_000;
const salt = () => C.bytesToB64(C.randomBytes(16));

describe('encoding helpers', () => {
  test('base64 round-trips all byte values', () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    assert.deepEqual(C.b64ToBytes(C.bytesToB64(bytes)), bytes);
  });
  test('base64 handles large buffers (chunked encoding)', () => {
    const big = C.randomBytes(200_000);
    assert.deepEqual(C.b64ToBytes(C.bytesToB64(big)), big);
  });
  test('randomBytes returns the requested length and differs each call', () => {
    const a = C.randomBytes(32), b = C.randomBytes(32);
    assert.equal(a.length, 32);
    assert.notDeepEqual(a, b);
  });
});

describe('key derivation', () => {
  test('same password + salt gives the same auth hash (deterministic)', async () => {
    const s = salt();
    const a = await C.deriveFromPassword('pass-word-1', s, ITER);
    const b = await C.deriveFromPassword('pass-word-1', s, ITER);
    assert.equal(a.authHash, b.authHash);
    assert.match(a.authHash, /^[0-9a-f]{64}$/);
  });
  test('different salt or password gives a different auth hash', async () => {
    const s = salt();
    const base = (await C.deriveFromPassword('pass-word-1', s, ITER)).authHash;
    assert.notEqual((await C.deriveFromPassword('pass-word-1', salt(), ITER)).authHash, base);
    assert.notEqual((await C.deriveFromPassword('pass-word-2', s, ITER)).authHash, base);
  });
  test('the encryption key is not extractable', async () => {
    const { encKey } = await C.deriveFromPassword('x', salt(), ITER);
    assert.equal(encKey.extractable, false);
    await assert.rejects(crypto.subtle.exportKey('raw', encKey));
  });
  test('auth hash cannot decrypt anything (it is independent of the encryption key)', async () => {
    const s = salt();
    const { encKey, authHash } = await C.deriveFromPassword('pw-123456', s, ITER);
    const sealed = await C.encryptJSON(encKey, { a: 1 });
    const keyFromAuth = await crypto.subtle.importKey('raw', Buffer.from(authHash, 'hex'), 'AES-GCM', false, ['decrypt']);
    await assert.rejects(C.decryptJSON(keyFromAuth, sealed));
  });
});

describe('AES-256-GCM', () => {
  test('encrypt → decrypt round-trips unicode JSON', async () => {
    const key = await C.generateVaultKey();
    const obj = { title: 'బ్యాంక్ 🔐', password: 'p@ss"\\\n', tags: ['a', 'b'], n: 42 };
    assert.deepEqual(await C.decryptJSON(key, await C.encryptJSON(key, obj)), obj);
  });
  test('every encryption uses a fresh 12-byte IV', async () => {
    const key = await C.generateVaultKey();
    const ivs = new Set();
    for (let i = 0; i < 50; i++) {
      const { iv } = await C.encryptJSON(key, { same: 'data' });
      assert.equal(C.b64ToBytes(iv).length, 12);
      ivs.add(iv);
    }
    assert.equal(ivs.size, 50);
  });
  test('the same plaintext encrypts to different ciphertexts', async () => {
    const key = await C.generateVaultKey();
    const a = await C.encryptJSON(key, { x: 1 }), b = await C.encryptJSON(key, { x: 1 });
    assert.notEqual(a.ct, b.ct);
  });
  test('tampering with the ciphertext is detected', async () => {
    const key = await C.generateVaultKey();
    const sealed = await C.encryptJSON(key, { secret: 'value' });
    const bytes = C.b64ToBytes(sealed.ct); bytes[0] ^= 1;
    await assert.rejects(C.decryptJSON(key, { iv: sealed.iv, ct: C.bytesToB64(bytes) }));
  });
  test('tampering with the IV is detected', async () => {
    const key = await C.generateVaultKey();
    const sealed = await C.encryptJSON(key, { secret: 'value' });
    const iv = C.b64ToBytes(sealed.iv); iv[0] ^= 1;
    await assert.rejects(C.decryptJSON(key, { iv: C.bytesToB64(iv), ct: sealed.ct }));
  });
  test('a different key cannot decrypt', async () => {
    const sealed = await C.encryptJSON(await C.generateVaultKey(), { a: 1 });
    await assert.rejects(C.decryptJSON(await C.generateVaultKey(), sealed));
  });
  test('ciphertext does not contain the plaintext', async () => {
    const key = await C.generateVaultKey();
    const sealed = await C.encryptJSON(key, { password: 'VisibleSecret123' });
    assert.ok(!Buffer.from(sealed.ct, 'base64').toString('latin1').includes('VisibleSecret123'));
  });
});

describe('vault key wrapping', () => {
  test('wrap with password key → unwrap gives a working equivalent key', async () => {
    const vk = await C.generateVaultKey();
    const { encKey } = await C.deriveFromPassword('pw-abcdef', salt(), ITER);
    const unwrapped = await C.unwrapVaultKey(await C.wrapVaultKey(vk, encKey), encKey);
    const sealed = await C.encryptJSON(vk, { ok: true });
    assert.deepEqual(await C.decryptJSON(unwrapped, sealed), { ok: true });
  });
  test('unwrapping with the wrong password fails', async () => {
    const vk = await C.generateVaultKey();
    const s = salt();
    const right = await C.deriveFromPassword('right-password', s, ITER);
    const wrong = await C.deriveFromPassword('wrong-password', s, ITER);
    await assert.rejects(C.unwrapVaultKey(await C.wrapVaultKey(vk, right.encKey), wrong.encKey));
  });
});

describe('recovery key', () => {
  test('format: 5 groups of 5 from an unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) assert.match(C.generateRecoveryKey(), /^([A-HJ-NP-Z2-9]{5}-){4}[A-HJ-NP-Z2-9]{5}$/);
  });
  test('recovery keys are unique', () => {
    const set = new Set(Array.from({ length: 1000 }, C.generateRecoveryKey));
    assert.equal(set.size, 1000);
  });
  test('normalisation ignores case, spaces and dashes', () => {
    assert.equal(C.normalizeRecoveryKey(' abcde-FGHJK  mnpqr-stuvw-xyz23 '), 'ABCDEFGHJKMNPQRSTUVWXYZ23');
  });
  test('recovery key typed in lowercase without dashes still unlocks', async () => {
    const vk = await C.generateVaultKey();
    const rk = C.generateRecoveryKey(); const s = salt();
    const a = await C.deriveFromRecoveryKey(rk, s, ITER);
    const blob = await C.wrapVaultKey(vk, a.encKey);
    const b = await C.deriveFromRecoveryKey(rk.toLowerCase().replace(/-/g, ' '), s, ITER);
    await C.unwrapVaultKey(blob, b.encKey); // does not throw
    assert.equal(a.authHash, b.authHash);
  });
});

describe('account helpers', () => {
  test('buildRegistration: password and recovery key both unlock the same vault key', async () => {
    const reg = await C.buildRegistration({ username: 'u', displayName: 'U', password: 'Registration-Pw-1', iterations: ITER });
    const sealed = await C.encryptJSON(reg.vaultKey, { hello: 'world' });
    const p = await C.deriveFromPassword('Registration-Pw-1', reg.body.salt, ITER);
    assert.equal(p.authHash, reg.body.authHash);
    const k1 = await C.unwrapVaultKey(reg.body.protectedKey, p.encKey);
    const r = await C.deriveFromRecoveryKey(reg.recoveryKey, reg.body.recovery.salt, ITER);
    const k2 = await C.unwrapVaultKey(reg.body.recovery.blob, r.encKey);
    assert.deepEqual(await C.decryptJSON(k1, sealed), { hello: 'world' });
    assert.deepEqual(await C.decryptJSON(k2, sealed), { hello: 'world' });
    assert.ok(!JSON.stringify(reg.body).includes('Registration-Pw-1'), 'password never in the request body');
    assert.notEqual(reg.body.salt, reg.body.recovery.salt);
  });
  test('rewrapForNewPassword: new password unlocks, old one does not, data still readable', async () => {
    const reg = await C.buildRegistration({ username: 'u', displayName: 'U', password: 'Old-Password-1', iterations: ITER });
    const sealed = await C.encryptJSON(reg.vaultKey, { n: 1 });
    const next = await C.rewrapForNewPassword(reg.vaultKey, 'New-Password-2', ITER);
    assert.notEqual(next.salt, reg.body.salt);
    const ok = await C.deriveFromPassword('New-Password-2', next.salt, ITER);
    assert.deepEqual(await C.decryptJSON(await C.unwrapVaultKey(next.protectedKey, ok.encKey), sealed), { n: 1 });
    const old = await C.deriveFromPassword('Old-Password-1', next.salt, ITER);
    await assert.rejects(C.unwrapVaultKey(next.protectedKey, old.encKey));
  });
  test('sha1Hex matches a known test vector', async () => {
    assert.equal(await C.sha1Hex('password'), '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8');
  });
});
