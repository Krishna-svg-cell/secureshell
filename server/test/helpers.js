// Shared helpers for the API tests. Each test file runs in its own process
// with its own temporary database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ITER = 100_000; // lowest allowed iteration count keeps tests fast

export async function startServer(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-test-'));
  process.env.DATA_DIR = dir;
  Object.assign(process.env, { RATE_LIMIT_LOGIN: '1000', RATE_LIMIT_PARAMS: '1000', RATE_LIMIT_REGISTER: '1000', ...env });
  const { createApp } = await import('../src/index.js');
  const C = await import('../../client/src/lib/crypto.js');
  const dbFile = path.join(dir, 'test.db');
  const app = await createApp({ dbFile });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  /** A browser-like client that keeps its own session cookie. */
  function client() {
    let cookie = '';
    async function api(method, url, body, { raw, headers } = {}) {
      const res = await fetch(base + url, {
        method,
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
        body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      return { status: res.status, body: json, headers: res.headers, setCookie: set };
    }
    api.cookie = () => cookie;
    api.setCookie = c => { cookie = c; };
    return api;
  }

  /** Register a user through the real crypto flow. */
  async function register(api, username, password = `${username}-Password-123`) {
    const reg = await C.buildRegistration({ username, displayName: username, password, iterations: ITER });
    const r = await api('POST', '/api/auth/register', reg.body);
    return { ...reg, res: r, password };
  }

  /** Full sign-in: params → derive → login → unwrap. */
  async function login(api, username, password) {
    const p = await api('GET', `/api/auth/params?username=${encodeURIComponent(username)}`);
    const d = await C.deriveFromPassword(password, p.body.salt, p.body.iterations);
    const r = await api('POST', '/api/auth/login', { username, authHash: d.authHash });
    let vaultKey = null;
    if (r.status === 200) vaultKey = await C.unwrapVaultKey(r.body.protectedKey, d.encKey);
    return { res: r, authHash: d.authHash, vaultKey, params: p.body };
  }

  return {
    C, base, dbFile, dir, client, register, login,
    dbBytes: () => fs.readFileSync(dbFile),
    stop: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
