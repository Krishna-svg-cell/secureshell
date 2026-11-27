// Authentication routes.
//
// Zero-knowledge login: the browser stretches the master password with
// PBKDF2 and splits the result (HKDF) into an encryption key, which never
// leaves the browser, and an "auth hash", which is sent here. The server
// stores only bcrypt(auth hash), so it can check a login without ever
// seeing the password or being able to decrypt the vault.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { get, run } from '../db.js';
import { logActivity } from '../activity.js';
import * as v from '../security.js';

const router = Router();
const BCRYPT_ROUNDS = 12;
const DEFAULT_ITERATIONS = 250_000;
const DUMMY_HASH = bcrypt.hashSync('no-such-user', BCRYPT_ROUNDS);

// Rate limits per IP (overridable with environment variables, e.g. for tests).
const limit = (env, def) => Number(process.env[env]) || def;
const limiter = (windowMin, max, extra = {}) => rateLimit({
  windowMs: windowMin * 60 * 1000, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' }, ...extra,
});
// Password guessing: only FAILED attempts count, 10 per 15 minutes.
const loginLimiter = limiter(15, limit('RATE_LIMIT_LOGIN', 10), { skipSuccessfulRequests: true });
// Salt lookups are cheap but could be used to scan usernames.
const paramsLimiter = limiter(15, limit('RATE_LIMIT_PARAMS', 60));
// Account creation: 10 per hour.
const registerLimiter = limiter(60, limit('RATE_LIMIT_REGISTER', 10));

function profile(user) {
  return {
    username: user.username,
    displayName: user.display_name,
    kdf: { salt: user.kdf_salt, iterations: user.kdf_iterations },
    protectedKey: JSON.parse(user.protected_key),
    settings: JSON.parse(user.settings || '{}'),
    createdAt: user.created_at,
  };
}

// Step 1 of login: get the salt and iteration count for a username.
router.get('/params', paramsLimiter, (req, res) => {
  const username = v.username(req.query.username);
  const user = get('SELECT kdf_salt, kdf_iterations FROM users WHERE username = ?', [username]);
  if (user) return res.json({ salt: user.kdf_salt, iterations: user.kdf_iterations });
  res.json({ salt: v.fakeSalt(username, 'kdf'), iterations: DEFAULT_ITERATIONS });
});

router.post('/register', registerLimiter, v.asyncHandler(async (req, res) => {
  const b = req.body || {};
  const username = v.username(b.username);
  const displayName = v.displayName(b.displayName);
  const salt = v.b64(b.salt, 'salt', 64);
  const iterations = v.iterations(b.iterations);
  const authHash = v.authHash(b.authHash);
  const protectedKey = v.sealed(b.protectedKey, 'protected key');
  const recSalt = v.b64(b.recovery?.salt, 'recovery salt', 64);
  const recAuth = v.authHash(b.recovery?.authHash, 'recovery auth hash');
  const recBlob = v.sealed(b.recovery?.blob, 'recovery blob');

  if (get('SELECT 1 FROM users WHERE username = ?', [username])) {
    return res.status(409).json({ error: 'That username is already taken' });
  }
  const [authStored, recStored] = await Promise.all([bcrypt.hash(authHash, BCRYPT_ROUNDS), bcrypt.hash(recAuth, BCRYPT_ROUNDS)]);
  run(`INSERT INTO users (username, display_name, kdf_salt, kdf_iterations, auth_hash, protected_key,
                          recovery_salt, recovery_auth_hash, recovery_blob, settings, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [username, displayName, salt, iterations, authStored, protectedKey, recSalt, recStored, recBlob,
       JSON.stringify({ autoLockMinutes: 5, theme: 'dark' }), Date.now()]);
  const user = get('SELECT * FROM users WHERE username = ?', [username]);
  logActivity(req, user.id, 'Account created');
  v.issueSession(res, user);
  res.status(201).json(profile(user));
}));

router.post('/login', loginLimiter, v.asyncHandler(async (req, res) => {
  const username = v.username(req.body?.username);
  const authHash = v.authHash(req.body?.authHash);
  const user = get('SELECT * FROM users WHERE username = ?', [username]);
  // Compare against a dummy hash when the user doesn't exist, so the response
  // time doesn't reveal whether the username is registered.
  const ok = await bcrypt.compare(authHash, user?.auth_hash || DUMMY_HASH);
  if (!user || !ok) {
    if (user) logActivity(req, user.id, 'Failed sign-in');
    return res.status(401).json({ error: 'Incorrect username or master password' });
  }
  logActivity(req, user.id, 'Signed in');
  v.issueSession(res, user);
  res.json(profile(user));
}));

router.post('/logout', (req, res) => {
  v.clearSession(res);
  res.json({ ok: true });
});

// Restores the profile after a page reload (the vault stays locked until
// the user re-enters the master password in the browser).
router.get('/me', v.requireAuth, (req, res) => {
  const user = get('SELECT * FROM users WHERE id = ?', [req.userId]);
  if (!user) { v.clearSession(res); return res.status(401).json({ error: 'Account not found' }); }
  res.json(profile(user));
});

// ---- Recovery with the recovery key ----
router.post('/recovery/params', paramsLimiter, (req, res) => {
  const username = v.username(req.body?.username);
  const user = get('SELECT recovery_salt, recovery_blob, kdf_iterations FROM users WHERE username = ?', [username]);
  if (user) return res.json({ salt: user.recovery_salt, iterations: user.kdf_iterations, blob: JSON.parse(user.recovery_blob) });
  // Unknown user: plausible-looking but useless values
  res.json({ salt: v.fakeSalt(username, 'rec'), iterations: DEFAULT_ITERATIONS, blob: { iv: v.fakeSalt(username, 'iv').slice(0, 16), ct: v.fakeSalt(username, 'ct') + v.fakeSalt(username, 'ct2') } });
});

router.post('/recovery/reset', loginLimiter, v.asyncHandler(async (req, res) => {
  const b = req.body || {};
  const username = v.username(b.username);
  const recAuth = v.authHash(b.recoveryAuthHash, 'recovery auth hash');
  const salt = v.b64(b.salt, 'salt', 64);
  const iterations = v.iterations(b.iterations);
  const authHash = v.authHash(b.authHash);
  const protectedKey = v.sealed(b.protectedKey, 'protected key');

  const user = get('SELECT * FROM users WHERE username = ?', [username]);
  const ok = user && await bcrypt.compare(recAuth, user.recovery_auth_hash);
  if (!ok) return res.status(401).json({ error: 'That recovery key is not correct for this account' });

  run('UPDATE users SET kdf_salt = ?, kdf_iterations = ?, auth_hash = ?, protected_key = ?, token_version = token_version + 1 WHERE id = ?',
      [salt, iterations, await bcrypt.hash(authHash, BCRYPT_ROUNDS), protectedKey, user.id]);
  logActivity(req, user.id, 'Master password reset with recovery key');
  const fresh = get('SELECT * FROM users WHERE id = ?', [user.id]);
  v.issueSession(res, fresh);
  res.json(profile(fresh));
}));

// ---- Change master password (signed in) ----
// Entries are encrypted with a random vault key, so changing the master
// password only re-wraps that key: no entry has to be re-encrypted.
router.post('/change-password', v.requireAuth, loginLimiter, v.asyncHandler(async (req, res) => {
  const b = req.body || {};
  const current = v.authHash(b.currentAuthHash, 'current auth hash');
  const salt = v.b64(b.salt, 'salt', 64);
  const iterations = v.iterations(b.iterations);
  const authHash = v.authHash(b.authHash);
  const protectedKey = v.sealed(b.protectedKey, 'protected key');

  const user = get('SELECT * FROM users WHERE id = ?', [req.userId]);
  if (!user || !(await bcrypt.compare(current, user.auth_hash))) {
    return res.status(403).json({ error: 'Current master password is incorrect' });
  }
  const newStored = await bcrypt.hash(authHash, BCRYPT_ROUNDS);
  run('UPDATE users SET kdf_salt = ?, kdf_iterations = ?, auth_hash = ?, protected_key = ?, token_version = token_version + 1 WHERE id = ?',
      [salt, iterations, newStored, protectedKey, user.id]);
  logActivity(req, user.id, 'Master password changed');
  // Other devices are now signed out; keep this one signed in with a fresh token.
  v.issueSession(res, get('SELECT * FROM users WHERE id = ?', [user.id]));
  res.json({ ok: true, kdf: { salt, iterations }, protectedKey: JSON.parse(protectedKey) });
}));

export default router;
