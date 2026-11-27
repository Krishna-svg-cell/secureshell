// Session tokens, request validation and helpers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { get } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

// A random server secret, created on first run and kept in data/.secret,
// unless JWT_SECRET is set in the environment.
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, '.secret');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}
export const SECRET = loadSecret();

export const COOKIE = 'ss_session';
const SESSION_HOURS = 12;

export function issueSession(res, user) {
  const token = jwt.sign({ uid: user.id, tv: user.token_version || 0 }, SECRET, { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(COOKIE, token, {
    httpOnly: true,                     // not readable from JavaScript
    sameSite: 'strict',                 // not sent on cross-site requests (CSRF protection)
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_HOURS * 3600 * 1000,
  });
}

export function clearSession(res) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
}

/** Express middleware: require a valid session cookie. */
export function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  let payload;
  try {
    payload = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  } catch {
    clearSession(res);
    return res.status(401).json({ error: 'Session expired, please sign in again' });
  }
  // The account must still exist, and the session must not predate a
  // password change (token_version is bumped when the password changes).
  const user = get('SELECT id, token_version FROM users WHERE id = ?', [payload.uid]);
  if (!user || user.token_version !== payload.tv) {
    clearSession(res);
    return res.status(401).json({ error: 'Session ended, please sign in again' });
  }
  req.userId = user.id;
  next();
}

/**
 * For usernames that do not exist we still return KDF parameters, derived
 * from the server secret, so an attacker cannot use the login form to find
 * out which usernames are registered.
 */
export function fakeSalt(username, purpose) {
  return crypto.createHmac('sha256', SECRET).update(`${purpose}:${username.toLowerCase()}`).digest().subarray(0, 16).toString('base64');
}

// ---- input validation ----
export const MIN_ITERATIONS = 100_000;
export const MAX_ITERATIONS = 2_000_000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export class BadRequest extends Error {}

export function username(v) {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9_.-]{3,32}$/.test(v)) throw new BadRequest('Username must be 3–32 letters, numbers, dots, dashes or underscores');
  return v;
}
export function displayName(v) {
  if (typeof v !== 'string' || !v.trim() || v.length > 60) throw new BadRequest('Name must be 1–60 characters');
  return v.trim();
}
export function b64(v, name, maxLen = 2_000_000) {
  if (typeof v !== 'string' || !v.length || v.length > maxLen || !B64.test(v)) throw new BadRequest(`Invalid ${name}`);
  return v;
}
export function authHash(v, name = 'auth hash') {
  if (typeof v !== 'string' || !HEX64.test(v)) throw new BadRequest(`Invalid ${name}`);
  return v;
}
export function iterations(v) {
  if (!Number.isInteger(v) || v < MIN_ITERATIONS || v > MAX_ITERATIONS) throw new BadRequest('Invalid iteration count');
  return v;
}
/** An AES-GCM ciphertext: { iv, ct } in base64. Returned as a JSON string for storage. */
export function sealed(v, name) {
  if (!v || typeof v !== 'object') throw new BadRequest(`Invalid ${name}`);
  b64(v.iv, `${name} iv`, 24);
  b64(v.ct, `${name} ciphertext`);
  return JSON.stringify({ iv: v.iv, ct: v.ct });
}

/** Express 4 does not catch errors from async handlers; this forwards them to the error handler. */
export const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
