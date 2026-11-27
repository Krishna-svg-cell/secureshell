# SecureSpace – Encrypted Password Vault (React + Express)

**SecureSpace** is a full-stack, **zero-knowledge** password manager. The React frontend encrypts every entry in the browser with **AES-256-GCM** before sending it to the **Express** API, which stores it in a **SQLite** database. The server holds only ciphertext. It never sees your master password and cannot read your passwords, usernames, URLs or notes.

![Vault](docs/screenshots/04-vault.png)

---

## Features

**Security**
- Zero-knowledge login: the master password is stretched with PBKDF2-SHA256 (250,000 rounds) in the browser; only a derived auth hash is sent, stored as bcrypt
- Per-entry AES-256-GCM encryption with a fresh random IV for every save
- Random 256-bit vault key, wrapped by the master key and by a one-time **recovery key**
- Change master password without re-encrypting entries (only the vault key is re-wrapped)
- Reset a forgotten master password with the recovery key, keeping all entries
- httpOnly, SameSite=Strict session cookie (JWT); changing the password signs out other devices
- Rate-limited login, no username enumeration, strict Content-Security-Policy
- Auto-lock after inactivity (1–60 minutes) clears keys and decrypted data from memory
- Clipboard auto-clears 20 seconds after copying a secret

**Vault**
- Logins and secure notes with category, tags, notes and favourites
- Search, category filter, sorting, "weak only" filter
- Reveal / copy password, copy username, open site
- Strength, reuse and password-age badges on each entry

**Tools**
- **Password generator**: `crypto.getRandomValues` with rejection sampling (no modulo bias)
- **Password analyzer**: entropy, crack-time estimates, repeats, sequences, common-password check
- **Breach check** with HaveIBeenPwned using k-anonymity (only 5 hash characters leave the browser)
- **Security report**: vault health score, weak, reused and old passwords with one-click fix

**Account**
- 5 themes, auto-lock setting, recent activity log, encrypted backup download, delete account

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 5, CSS (custom design system) |
| Backend | Node.js, Express 4 |
| Database | SQLite (via sql.js – no native build tools needed) |
| Auth | bcryptjs, JSON Web Tokens in httpOnly cookies, express-rate-limit |
| Cryptography | Web Crypto API: PBKDF2-SHA256, HKDF-SHA256, AES-256-GCM, SHA-1 (breach check) |
| Testing | Node.js test runner (60 unit + 82 API tests), Playwright (36 end-to-end tests) |

---

## How the Encryption Works

```
master password ─PBKDF2-SHA256 (250k rounds, random salt)─► base key
base key ─HKDF "enc"──► master encryption key     (stays in the browser)
base key ─HKDF "auth"─► auth hash ─► server stores bcrypt(auth hash)

random vault key ─AES-GCM wrap with master key────► protectedKey   (stored on server)
                 ─AES-GCM wrap with recovery key──► recoveryBlob   (stored on server)

each entry (JSON) ─AES-256-GCM with vault key, new 12-byte IV─► { iv, ct } (stored on server)
```

**Sign-in:** the browser asks for the user's salt, derives the keys, sends only the auth hash, then unwraps the vault key locally and decrypts the entries.

---

## Project Structure

```
securespace-fullstack/
├── client/                    # React frontend (Vite)
│   ├── src/
│   │   ├── lib/
│   │   │   ├── crypto.js      # key derivation, AES-GCM, vault key wrapping
│   │   │   ├── vault.js       # encrypt → API → decrypt for entries
│   │   │   ├── analyzer.js    # password strength analysis
│   │   │   ├── generator.js   # secure password generator
│   │   │   └── api.js         # fetch wrapper
│   │   ├── components/        # AuthScreen, Sidebar, VaultView, EntryModal,
│   │   │                      # ToolsViews (generator/analyzer/report), SettingsView, ui
│   │   ├── session.jsx        # React context: session, keys in memory, auto-lock
│   │   ├── App.jsx
│   │   └── styles.css
│   ├── test/                  # 60 unit tests (crypto, analyzer, generator, network)
│   └── vite.config.js         # dev proxy /api → :4000
├── e2e/                       # 36 Playwright browser tests
├── server/                    # Express API
│   ├── src/
│   │   ├── index.js           # app setup, security headers, error handling
│   │   ├── db.js              # SQLite schema and queries
│   │   ├── security.js        # JWT sessions, validation
│   │   ├── activity.js        # activity log
│   │   └── routes/            # auth.js, entries.js, account.js
│   └── test/                  # 82 API tests (auth, entries, account, security)
└── docs/screenshots/
```

---

## REST API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/auth/params?username=` | Salt and iteration count for sign-in |
| POST | `/api/auth/register` | Create account (auth hash + wrapped keys) |
| POST | `/api/auth/login` | Sign in, sets session cookie |
| POST | `/api/auth/logout` | Sign out |
| GET | `/api/auth/me` | Current profile (after page reload) |
| POST | `/api/auth/recovery/params` | Recovery salt and wrapped key |
| POST | `/api/auth/recovery/reset` | Reset master password with recovery key |
| POST | `/api/auth/change-password` | Change master password |
| GET / POST | `/api/entries` | List / add encrypted entries |
| PUT / DELETE | `/api/entries/:id` | Update / delete an entry |
| POST | `/api/entries/import` | Add many encrypted entries in one transaction |
| PUT | `/api/account/settings` | Theme and auto-lock |
| GET | `/api/account/activity` | Recent security events |
| GET | `/api/account/backup` | Encrypted backup |
| DELETE | `/api/account` | Delete account and all data |

## Database Schema (SQLite)

| Table | Columns |
|---|---|
| `users` | id, username, display_name, kdf_salt, kdf_iterations, auth_hash (bcrypt), protected_key, recovery_salt, recovery_auth_hash, recovery_blob, settings, created_at |
| `entries` | id, user_id → users, iv, ct, created_at, updated_at |
| `activity` | id, user_id → users, event, ip, user_agent, created_at |

---

## Getting Started

**Requirements:** Node.js 18 or newer.

```bash
git clone https://github.com/Slash-neitzen/SecureSpace.git
cd SecureSpace
npm run install-all     # installs root, server and client dependencies
```

**Development** (React on :5173 with hot reload, API on :4000):
```bash
npm run dev
```
Open http://localhost:5173

**Production** (Express serves the built React app):
```bash
npm run build
npm start
```
Open http://localhost:4000

**Tests** (178 automated tests – see [TESTING.md](TESTING.md)):
```bash
npm test                          # 60 unit + 82 API tests
npx playwright install chromium   # once
npm run test:e2e                  # 36 browser end-to-end tests
```

The database is created automatically at `server/data/securespace.db`.

---

## Screenshots

| Sign in | Create account |
|---|---|
| ![Sign in](docs/screenshots/01-login.png) | ![Register](docs/screenshots/02-register.png) |

| Recovery key | Add entry |
|---|---|
| ![Recovery key](docs/screenshots/03-recovery-key.png) | ![Add entry](docs/screenshots/05-add-entry.png) |

| Security report | Analyzer |
|---|---|
| ![Report](docs/screenshots/06-report.png) | ![Analyzer](docs/screenshots/07-analyzer.png) |

| Generator | Settings |
|---|---|
| ![Generator](docs/screenshots/08-generator.png) | ![Settings](docs/screenshots/09-settings.png) |

---

## Security Notes

- If you lose **both** the master password and the recovery key, the vault cannot be recovered. This is by design.
- For deployment, run behind HTTPS and set `NODE_ENV=production` so the session cookie is marked `Secure`.
- Back up `server/data/` (the database and the session secret).

## Author

**N Lakshmi Narayana** – Computer Science and Engineering
Full Stack Technologies (22CSE71)
