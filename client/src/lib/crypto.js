// SecureSpace client-side cryptography (Web Crypto API).
//
// Key hierarchy
//   master password ──PBKDF2-SHA256 (250k, per-user salt)──► base key
//   base key ──HKDF "enc"──► master encryption key  (never leaves the browser)
//   base key ──HKDF "auth"─► auth hash              (sent to the server, stored bcrypt-hashed)
//   random 256-bit vault key ── wrapped by master encryption key ──► protectedKey (stored on server)
//   every entry ── AES-256-GCM with the vault key, fresh 12-byte IV ──► { iv, ct }
//
// The recovery key works the same way and wraps the same vault key, so it
// can unlock the vault if the master password is forgotten.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const DEFAULT_ITERATIONS = 250_000;

// ---------- encoding helpers ----------
export function bytesToB64(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const toHex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
/** Secure random bytes. getRandomValues is limited to 65,536 bytes per call, so fill in chunks. */
export function randomBytes(n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) globalThis.crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
  return out;
}

// ---------- key derivation ----------
async function pbkdf2Bits(secret, saltBytes, iterations) {
  const material = await subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, material, 256);
}
async function hkdfKeys(baseBits) {
  const hk = await subtle.importKey('raw', baseBits, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const params = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(info) });
  const encKey = await subtle.deriveKey(params('securespace-enc-v2'), hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const authBits = await subtle.deriveBits(params('securespace-auth-v2'), hk, 256);
  return { encKey, authHash: toHex(authBits) };
}

/** Master password + salt → { encKey (CryptoKey), authHash (hex) } */
export async function deriveFromPassword(password, saltB64, iterations) {
  const bits = await pbkdf2Bits(password, b64ToBytes(saltB64), iterations);
  return hkdfKeys(bits);
}

/** Recovery keys are shown with dashes; normalise before deriving. */
export function normalizeRecoveryKey(k) {
  return String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
export async function deriveFromRecoveryKey(recoveryKey, saltB64, iterations) {
  return deriveFromPassword(normalizeRecoveryKey(recoveryKey), saltB64, iterations);
}

/** 25 random characters from a 32-letter alphabet (125 bits), shown in groups of 5. */
export function generateRecoveryKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
  const bytes = randomBytes(25);
  const chars = Array.from(bytes, b => alphabet[b & 31]); // 256 is a multiple of 32, so no bias
  return chars.join('').match(/.{5}/g).join('-');
}

// ---------- vault key ----------
export async function generateVaultKey() {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
export async function wrapVaultKey(vaultKey, wrappingKey) {
  const raw = await subtle.exportKey('raw', vaultKey);
  return encryptBytes(wrappingKey, new Uint8Array(raw));
}
/** Throws if the wrapping key is wrong (AES-GCM authentication fails). */
export async function unwrapVaultKey(sealed, wrappingKey) {
  const raw = await decryptBytes(wrappingKey, sealed);
  // Extractable so it can be re-wrapped when the master password changes.
  // It only ever lives in memory and is dropped when the vault locks.
  return subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

// ---------- AES-256-GCM ----------
async function encryptBytes(key, bytes) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv: bytesToB64(iv), ct: bytesToB64(ct) };
}
async function decryptBytes(key, { iv, ct }) {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(iv) }, key, b64ToBytes(ct)));
}
export async function encryptJSON(key, obj) {
  return encryptBytes(key, enc.encode(JSON.stringify(obj)));
}
export async function decryptJSON(key, sealed) {
  return JSON.parse(dec.decode(await decryptBytes(key, sealed)));
}

// ---------- account setup helpers ----------
/** Everything the server needs to create an account. */
export async function buildRegistration({ username, displayName, password, iterations = DEFAULT_ITERATIONS }) {
  const salt = bytesToB64(randomBytes(16));
  const { encKey, authHash } = await deriveFromPassword(password, salt, iterations);
  const vaultKey = await generateVaultKey();
  const protectedKey = await wrapVaultKey(vaultKey, encKey);

  const recoveryKey = generateRecoveryKey();
  const recSalt = bytesToB64(randomBytes(16));
  const rec = await deriveFromRecoveryKey(recoveryKey, recSalt, iterations);
  const recoveryBlob = await wrapVaultKey(vaultKey, rec.encKey);

  return {
    body: {
      username, displayName, salt, iterations, authHash, protectedKey,
      recovery: { salt: recSalt, authHash: rec.authHash, blob: recoveryBlob },
    },
    recoveryKey,
    vaultKey,
  };
}

/** New salt + auth hash + re-wrapped vault key for a new master password. */
export async function rewrapForNewPassword(vaultKey, newPassword, iterations = DEFAULT_ITERATIONS) {
  const salt = bytesToB64(randomBytes(16));
  const { encKey, authHash } = await deriveFromPassword(newPassword, salt, iterations);
  const protectedKey = await wrapVaultKey(vaultKey, encKey);
  return { salt, iterations, authHash, protectedKey };
}

// ---------- breach check (HaveIBeenPwned, k-anonymity) ----------
export async function sha1Hex(str) {
  return toHex(await subtle.digest('SHA-1', enc.encode(str))).toUpperCase();
}
