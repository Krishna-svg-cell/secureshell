// Shared fixtures and helpers for the E2E tests.
import { test as base, expect } from '@playwright/test';

let counter = 0;
export const uniqueUser = prefix => `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}`;
export const PASSWORD = 'Monsoon-Lantern-42!river';

export const test = base.extend({
  page: async ({ page }, use) => {
    // Keep tests independent of the internet: stub web fonts and the breach API.
    await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('https://fonts.gstatic.com/**', r => r.fulfill({ status: 204 }));
    await page.route('https://api.pwnedpasswords.com/range/**', r => {
      // Pretend "Sunshine123" (SHA-1 prefix E1345) is breached; everything else is clean.
      const prefix = r.request().url().split('/').pop();
      r.fulfill({ contentType: 'text/plain', body: prefix === 'E1345' ? 'BAABD92FCA43278FDFE27CCDCB9957B0212:5310\n' : '00000000000000000000000000000000000:0\n' });
    });
    // Collect page errors and CSP violations so tests can assert there are none
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/401|403|409|429|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    await use(page);
  },
});
export { expect };

export async function register(page, username = uniqueUser('user'), password = PASSWORD) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('Test User');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Master password', { exact: true }).fill(password);
  await page.getByLabel('Confirm master password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('.recovery-key')).toBeVisible();
  const recoveryKey = (await page.locator('.recovery-key').textContent()).trim();
  await page.getByLabel('I have saved my recovery key').check();
  await page.getByRole('button', { name: 'Continue to my vault' }).click();
  await expect(page.getByRole('heading', { name: 'Vault', exact: true })).toBeVisible();
  return { username, password, recoveryKey };
}

export async function signIn(page, username, password = PASSWORD) {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Master password').fill(password);
  await page.getByRole('button', { name: 'Unlock vault' }).click();
}

export async function addEntry(page, e) {
  await page.locator('.view-head').getByRole('button', { name: 'Add entry' }).click();
  const m = page.getByRole('dialog');
  if (e.type === 'note') await m.getByRole('button', { name: 'Secure note' }).click();
  await m.getByLabel('Title').fill(e.title);
  if (e.category) await m.getByLabel('Category').selectOption(e.category);
  if (e.type !== 'note') {
    if (e.username) await m.getByLabel('Username / email').fill(e.username);
    if (e.url) await m.getByLabel('Website').fill(e.url);
    if (e.password) await m.locator('input[autocomplete="new-password"]').fill(e.password);
  }
  if (e.tags) await m.getByLabel('Tags').fill(e.tags);
  if (e.notes) await m.getByLabel('Notes').fill(e.notes);
  if (e.favorite) await m.getByLabel('Pin to favourites').check();
  await m.getByRole('button', { name: 'Save entry' }).click();
  await expect(m).toBeHidden();
}

export const card = (page, title) => page.locator('.entry-card', { has: page.getByRole('heading', { name: title, exact: true }) });
