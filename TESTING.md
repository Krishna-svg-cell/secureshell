# SecureSpace – Test Report

**Result: 178 automated tests, 178 passing.** The end-to-end suite passed three runs in a row with no flaky tests.

| Suite | Tool | Tests | Result | Time |
|---|---|---|---|---|
| Unit tests (client libraries) | Node.js test runner | 60 | ✅ 60 / 60 | ~4 s |
| API tests (Express + SQLite) | Node.js test runner + real HTTP | 82 | ✅ 82 / 82 | ~50 s |
| End-to-end (browser) | Playwright (Chromium) | 36 | ✅ 36 / 36 | ~2 min |
| **Total** | | **178** | ✅ **178 / 178** | |

## How to Run

```bash
npm run install-all            # once
npm test                       # unit + API tests (no browser needed)
npm run test:coverage          # API tests with a coverage report

npx playwright install chromium   # once, downloads the test browser
npm run test:e2e                  # end-to-end tests (builds the app and starts a fresh server)
npx playwright show-report e2e-report   # HTML report with traces of any failures
```

Each API test file and every E2E run uses its **own empty temporary database**, so tests never touch real data and can run in any order.

---

## Code Coverage

**Server (`server/src`)** – measured with `node --test --experimental-test-coverage`

| File | Lines | Branches | Functions |
|---|---|---|---|
| routes/auth.js | 100% | 83% | 100% |
| routes/entries.js | 100% | 88% | 100% |
| routes/account.js | 100% | 89% | 100% |
| security.js | 100% | 96% | 100% |
| activity.js | 100% | 50% | 100% |
| db.js | 96% | 82% | 90% |
| index.js | 91% | 83% | 71% |
| **All server code** | **99%** | **93%** | **98%** |

The uncovered lines in `index.js` are serving the built React app (covered by the E2E suite instead) and the generic 500 handler.

**Client libraries (`client/src/lib`)**

| File | Lines | Branches | Functions |
|---|---|---|---|
| crypto.js | 100% | 97% | 100% |
| generator.js | 100% | 100% | 100% |
| vault.js | 100% | 100% | 100% |
| api.js | 100% | 95% | 86% |
| analyzer.js | 99% | 96% | 100% |
| **All client libraries** | **99.9%** | **98%** | **99%** |

The React components are covered by the end-to-end suite.

---

## What Is Tested

### 1. Unit tests – `client/test/` (60)

| File | Tests | What it checks |
|---|---|---|
| crypto.test.js | 23 | Base64 round-trips (incl. 200 KB buffers); PBKDF2/HKDF derivation is deterministic and salt-dependent; encryption key is non-extractable; auth hash cannot decrypt data; AES-GCM round-trips Unicode; **every encryption uses a fresh 12-byte IV**; ciphertext and IV **tampering is detected**; wrong key fails; vault key wrap/unwrap; recovery key format, uniqueness (1,000 keys) and case/dash-insensitive input; registration body never contains the password; password change re-wraps correctly; SHA-1 test vector |
| analyzer.test.js | 14 | Common leaked passwords are Very Weak; hidden common words caught; strength labels increase monotonically; character variety; penalties for repeats, sequences (forward/backward/keyboard) and site name/username; score always 0–100; duration formatting |
| generator.test.js | 9 | Length; at least one character from each chosen group; only chosen groups used; look-alike exclusion; fallback; 2,000 unique passwords; **chi-square test on 400,000 characters shows no bias** |
| vault-api.test.js | 9 | Network layer with a mocked server: only ciphertext is sent; IDs/timestamps are not encrypted into entries; error messages; offline message; a 401 on vault routes ends the session but a wrong password at sign-in does not; entries that fail to decrypt are counted, not silently dropped |
| vault.test.js | 5 | Reused-password grouping (ignores notes/empty, case-sensitive); password age |

### 2. API tests – `server/test/` (82)

| File | Tests | What it checks |
|---|---|---|
| auth.test.js | 37 | Registration (profile, cookie flags `HttpOnly` + `SameSite=Strict`, **password, auth hash and recovery key never stored**, case-insensitive unique usernames, **14 invalid-input cases**, malformed JSON); login (correct/case-insensitive/wrong/unknown give identical errors, **no username enumeration** via salt lookup, failed attempts logged); sessions (missing, tampered, wrong-secret, **unsigned `alg:none`** and expired tokens rejected; logout); password change (wrong current → 403, new works / old fails, **entries survive**, **other devices signed out**); recovery (reset keeps entries and signs out other sessions, wrong key rejected and password unchanged, unknown users get same-shaped responses) |
| entries.test.js | 24 | Create/list/update/delete; update changes IV and `updatedAt` but not `createdAt`; 404s; creation order; **users cannot read, update or delete each other's entries**; 7 invalid-payload cases incl. plaintext instead of ciphertext; malformed and SQL-injection IDs; SQL-like content stored safely; 6 MB request → 413; bulk import, **all-or-nothing transaction**, batch limits; **database file contains no entry plaintext** |
| account.test.js | 13 | Default settings; valid/partial updates; invalid themes and auto-lock values rejected; unknown keys (e.g. `isAdmin`) ignored; activity log order and 50-row cap; **encrypted backup restores offline** and contains no plaintext; delete account (wrong password → 403 keeps session; success removes user, entries and activity with no orphans, ends every session, username reusable) |
| security.test.js | 8 | Security headers incl. Content-Security-Policy, no `X-Powered-By`; JSON 404s; no stack traces in errors; **rate limiting** (3rd failed login allowed, 4th blocked with 429 and standard headers); transaction rollback; data survives a restart; old databases are migrated |

### 3. End-to-end tests – `e2e/` (36)

| File | Tests | What it checks |
|---|---|---|
| auth.spec.js | 11 | Sign-up with recovery key (Continue disabled until "saved" is ticked); weak and mismatched passwords rejected; taken username; wrong password / unknown user; manual lock and unlock; reload keeps the session but locks the vault; **decrypted data is removed from the page on lock**; recovery reset with a lowercase, space-separated key; wrong recovery key |
| vault.spec.js | 10 | Add/edit/delete; persistence across reload; reveal and copy; **clipboard clears after 20 s** (fake clock); copy username; generate inside the form; secure notes; search (tags searchable, **passwords not searchable**), category and weak filters, favourites pinned, reuse badge; duplicate-title warning; **XSS: HTML/script in title, username, notes and a `javascript:` URL are shown as text and never executed or linked**; keyboard shortcuts |
| tools.spec.js | 7 | Generator options and copy; analyzer feedback and breach check (stubbed API); security report lists weak/reused and **Fix** resolves an item; clean report; theme and auto-lock saved to the account; activity log; **backup download contains only ciphertext** |
| security.spec.js | 7 | **Auto-lock** after the configured time and **activity resets the timer** (fake clock); **changing the password signs out a second browser**, which is sent to sign-in with a message; wrong current password; delete account; **network traffic never contains the master password or any entry content**; no console errors or CSP violations |
| responsive.spec.js | 1 | Phone viewport: menu opens, navigates and closes; no horizontal scrolling |

---

## Bugs Found by Testing (all fixed)

| # | Bug | Found by | Fix |
|---|---|---|---|
| 1 | After changing the master password, **other signed-in devices kept access** to the vault | Probe → API test | Added `token_version` to users and to the session token; it increases on password change or recovery, which invalidates older sessions |
| 2 | A deleted account's remaining sessions caused a **500 server error** (foreign-key failure) when saving | Probe → API test | Every request now checks that the account still exists and returns 401 |
| 3 | Rate limit was shared by all sign-in steps and counted **successful** logins, locking users out after ~7 attempts | Probe → API test | Separate limits for salt lookups, failed logins (10 per 15 min, successes don't count) and registration |
| 4 | When a session ended on the server, the app showed errors instead of returning to sign-in | Review | API layer emits a "session ended" event; the app wipes keys and returns to sign-in with a message |
| 5 | Entering a wrong password to delete the account (now that 401 ends the session) would **sign the user out** | Review of fix 4 | Wrong password while signed in now returns 403, not 401 |
| 6 | Crack-time text said "1.1 **year**" (wrong plural, inherited from the original app) | Unit test | Plural unless the value is exactly 1.0 |
| 7 | `randomBytes()` **crashed above 65,536 bytes** (browser limit) | Unit test | Fills the buffer in 64 KB chunks |
| 8 | No Content-Security-Policy header | Review | Strict CSP added; E2E confirms no violations |

---

## Known Limitations of the Testing

- E2E tests run in **Chromium only** (Firefox and Safari not tested).
- The 5,000-entry limit per vault and very large vaults are not load-tested.
- The breach check is tested against a **stub**, not the live HaveIBeenPwned API.
- The clipboard is cleared 20 s after copying even if the user copied something else in between (browsers don't let the page check without extra permission).
- Auto-lock is per browser tab.
