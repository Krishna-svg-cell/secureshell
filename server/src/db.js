// SQLite database layer.
// Uses sql.js (SQLite compiled to WebAssembly) so the project installs on any
// OS without native build tools. The database lives in memory and is written
// to disk (data/securespace.db) after every change.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  username            TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  display_name        TEXT    NOT NULL,
  kdf_salt            TEXT    NOT NULL,          -- base64, random per user
  kdf_iterations      INTEGER NOT NULL,          -- PBKDF2 work factor
  auth_hash           TEXT    NOT NULL,          -- bcrypt(client auth hash); never the password
  protected_key       TEXT    NOT NULL,          -- vault key wrapped with the master key (JSON {iv,ct})
  recovery_salt       TEXT    NOT NULL,
  recovery_auth_hash  TEXT    NOT NULL,          -- bcrypt(recovery auth hash)
  recovery_blob       TEXT    NOT NULL,          -- vault key wrapped with the recovery key (JSON {iv,ct})
  settings            TEXT    NOT NULL DEFAULT '{}',
  token_version       INTEGER NOT NULL DEFAULT 0,  -- bumped on password change: signs out other sessions
  created_at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  iv          TEXT    NOT NULL,                  -- AES-GCM nonce (base64)
  ct          TEXT    NOT NULL,                  -- encrypted entry JSON (base64)
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_user ON entries(user_id);

CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event       TEXT    NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity(user_id, created_at);
`;

let db;
let dbFile;

export async function openDatabase(file = path.join(DATA_DIR, 'securespace.db')) {
  const SQL = await initSqlJs();
  dbFile = file;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = (file !== ':memory:' && fs.existsSync(file)) ? new SQL.Database(fs.readFileSync(file)) : new SQL.Database();
  db.run('PRAGMA foreign_keys = ON;');
  db.run(SCHEMA);
  migrate();
  persist();
  return db;
}

// Bring databases created by older versions up to date.
function migrate() {
  const cols = all("PRAGMA table_info(users)").map(c => c.name);
  if (!cols.includes('token_version')) db.run('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
}

function persist() {
  if (!dbFile || dbFile === ':memory:') return;
  const tmp = dbFile + '.tmp';
  fs.writeFileSync(tmp, Buffer.from(db.export()));
  fs.renameSync(tmp, dbFile); // atomic replace, so a crash never leaves a half-written file
  // db.export() resets this pragma, so turn it back on
  db.run('PRAGMA foreign_keys = ON;');
}

/** Run an INSERT/UPDATE/DELETE and save to disk. Returns rows changed. */
export function run(sql, params = []) {
  db.run(sql, params);
  const changes = db.getRowsModified();
  persist();
  return changes;
}

/** Run several statements as one transaction (all or nothing). */
export function transaction(fn) {
  db.run('BEGIN');
  try {
    fn({ exec: (sql, params = []) => db.run(sql, params) });
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  persist();
}

/** Return all matching rows as plain objects. */
export function all(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

/** Return the first matching row, or undefined. */
export function get(sql, params = []) {
  return all(sql, params)[0];
}
