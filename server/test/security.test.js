// Security headers, error handling, rate limiting and persistence.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let S;
// Low limits for this file only (each test file runs in its own process)
before(async () => { S = await startServer({ RATE_LIMIT_LOGIN: '3', RATE_LIMIT_PARAMS: '200', RATE_LIMIT_REGISTER: '50' }); });
after(() => S.stop());

describe('HTTP hardening', () => {
  test('security headers are set', async () => {
    const r = await S.client()('GET', '/api/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    const csp = r.headers.get('content-security-policy');
    for (const d of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'"]) assert.ok(csp.includes(d), d);
    assert.equal(r.headers.get('x-powered-by'), null);
  });
  test('unknown API routes return JSON 404', async () => {
    const r = await S.client()('GET', '/api/does-not-exist');
    assert.equal(r.status, 404); assert.equal(r.body.error, 'Not found');
  });
  test('errors never leak stack traces', async () => {
    const r = await S.client()('POST', '/api/auth/login', '{bad json', { raw: true });
    assert.equal(r.status, 400);
    assert.ok(!JSON.stringify(r.body).includes('at '), 'no stack trace');
  });
});

describe('rate limiting', () => {
  test('failed logins are limited per IP (limit 3 in this test)', async () => {
    await S.register(S.client(), 'target');
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await S.client()('POST', '/api/auth/login', { username: 'target', authHash: 'c'.repeat(64) })).status);
    assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
  });
  test('the 429 response explains what happened', async () => {
    const r = await S.client()('POST', '/api/auth/login', { username: 'target', authHash: 'c'.repeat(64) });
    assert.equal(r.status, 429);
    assert.match(r.body.error, /Too many attempts/);
    assert.ok(r.headers.get('ratelimit') || r.headers.get('ratelimit-policy'), 'standard RateLimit headers');
  });
});

describe('database transactions', () => {
  test('a failing transaction rolls back every statement', async () => {
    const { transaction, get } = await import('../src/db.js');
    const before = get('SELECT COUNT(*) AS n FROM activity').n;
    assert.throws(() => transaction(({ exec }) => {
      exec("INSERT INTO activity (user_id, event, created_at) VALUES ((SELECT id FROM users LIMIT 1), 'tx-test', 0)");
      exec('INSERT INTO no_such_table VALUES (1)');
    }));
    assert.equal(get('SELECT COUNT(*) AS n FROM activity').n, before);
  });
});

describe('persistence', () => {
  test('data survives a server restart', async () => {
    const api = S.client(); const reg = await S.register(api, 'persist');
    await api('POST', '/api/entries', await S.C.encryptJSON(reg.vaultKey, { title: 'Still here' }));
    // Re-open the same database file, as a restarted server would
    const { openDatabase, all } = await import('../src/db.js');
    await openDatabase(S.dbFile);
    const rows = all("SELECT e.iv, e.ct FROM entries e JOIN users u ON u.id = e.user_id WHERE u.username = 'persist'");
    assert.equal(rows.length, 1);
    assert.equal((await S.C.decryptJSON(reg.vaultKey, rows[0])).title, 'Still here');
  });
  test('older databases without token_version are migrated', async () => {
    const fs = await import('node:fs'); const path = await import('node:path');
    const initSqlJs = (await import('sql.js')).default;
    const SQL = await initSqlJs();
    const old = new SQL.Database();
    old.run(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
      kdf_salt TEXT NOT NULL, kdf_iterations INTEGER NOT NULL, auth_hash TEXT NOT NULL, protected_key TEXT NOT NULL, recovery_salt TEXT NOT NULL,
      recovery_auth_hash TEXT NOT NULL, recovery_blob TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL)`);
    const file = path.join(S.dir, 'old.db'); fs.writeFileSync(file, Buffer.from(old.export()));
    const { openDatabase, all } = await import('../src/db.js');
    await openDatabase(file);
    assert.ok(all('PRAGMA table_info(users)').some(c => c.name === 'token_version'));
    await openDatabase(S.dbFile); // switch back
  });
});
