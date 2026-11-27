// Vault entries: add, edit, delete, search, filters, copy, XSS safety.
import { test, expect, register, addEntry, card } from './fixtures.js';

test.beforeEach(async ({ page }) => { await register(page); });

test('add, edit and delete an entry', async ({ page }) => {
  await addEntry(page, { title: 'GitHub', username: 'octo', url: 'https://github.com', password: 'Gh$8kW!q3Zr9@Tn1xQ', category: 'Work', tags: 'code, work' });
  const c = card(page, 'GitHub');
  await expect(c).toContainText('octo');
  await expect(c).toContainText('Work');
  await expect(c.getByText('Very Strong')).toBeVisible();

  await c.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Title').fill('GitHub Work');
  await page.getByRole('button', { name: 'Save entry' }).click();
  await expect(card(page, 'GitHub Work')).toBeVisible();

  await card(page, 'GitHub Work').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Your vault is empty')).toBeVisible();
  expect(page.errors).toEqual([]);
});

test('entries persist after signing out and back in', async ({ page }) => {
  await addEntry(page, { title: 'Persistent', password: 'Abc-123-xyz-999' });
  await page.reload();
  await page.getByLabel('Master password').fill('Monsoon-Lantern-42!river');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(card(page, 'Persistent')).toBeVisible();
});

test('reveal and copy password; clipboard clears after 20 seconds', async ({ page }) => {
  await page.clock.install();
  await addEntry(page, { title: 'Bank', username: 'me', password: 'Vy4!pL9#qK2@wE7$' });
  const c = card(page, 'Bank');
  await expect(c.locator('.secret')).toHaveText('••••••••••••');
  await c.getByRole('button', { name: 'Reveal' }).click();
  await expect(c.locator('.secret')).toHaveText('Vy4!pL9#qK2@wE7$');
  await c.getByRole('button', { name: 'Copy password' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Vy4!pL9#qK2@wE7$');
  await expect(page.getByRole('status')).toContainText('clipboard clears in 20s');
  await page.clock.fastForward(21_000);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('');
});

test('copy username', async ({ page }) => {
  await addEntry(page, { title: 'Mail', username: 'someone@example.com', password: 'Xx-123-yy-456' });
  await card(page, 'Mail').getByRole('button', { name: 'Copy username' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('someone@example.com');
});

test('generate a password inside the entry form', async ({ page }) => {
  await page.locator('.view-head').getByRole('button', { name: 'Add entry' }).click();
  await page.getByLabel('Title').fill('Generated');
  await page.getByRole('button', { name: 'Generate' }).click();
  const pw = await page.locator('input[autocomplete="new-password"]').inputValue();
  expect(pw).toHaveLength(20);
  await expect(page.getByRole('dialog').getByText('Very Strong')).toBeVisible();
});

test('secure notes', async ({ page }) => {
  await addEntry(page, { type: 'note', title: 'Wi-Fi', notes: 'Guest network: Home-Guest' });
  await expect(card(page, 'Wi-Fi')).toContainText('Secure note');
  await expect(card(page, 'Wi-Fi')).toContainText('Guest network: Home-Guest');
});

test('search, category filter, weak filter and favourites', async ({ page }) => {
  await addEntry(page, { title: 'Instagram', username: 'insta', password: 'sunshine123', category: 'Social' });
  await addEntry(page, { title: 'LinkedIn', username: 'li', password: 'sunshine123', category: 'Work' });
  await addEntry(page, { title: 'Amazon', username: 'shop', password: 'Tiger#Lamp-73-Orbit', category: 'Shopping', tags: 'orders' });
  await addEntry(page, { title: 'Zeta', password: 'Kx#mrW9q!pT7Lz2', category: 'Personal', favorite: true });
  const cards = page.locator('.entry-card');
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toContainText('Zeta'); // favourite pinned first despite A–Z sort

  await page.getByLabel('Search entries').fill('link');
  await expect(cards).toHaveCount(1);
  await page.getByLabel('Search entries').fill('orders'); // tags are searchable
  await expect(cards).toHaveCount(1);
  await page.getByLabel('Search entries').fill('sunshine'); // passwords are NOT searchable
  await expect(page.getByText('No entries match')).toBeVisible();
  await page.getByLabel('Search entries').fill('');

  await page.getByLabel('Category').selectOption('Work');
  await expect(cards).toHaveCount(1);
  await page.getByLabel('Category').selectOption('All');

  await page.getByRole('button', { name: 'Weak only' }).click();
  await expect(cards).toHaveCount(2);
  await page.getByRole('button', { name: 'Weak only' }).click();

  await expect(card(page, 'Instagram').getByText('Reused')).toBeVisible();
  await expect(page.locator('.stat', { hasText: 'Reused passwords' }).locator('.stat-num')).toHaveText('2');
});

test('warns about a duplicate title', async ({ page }) => {
  await addEntry(page, { title: 'Netflix', password: 'Aa-111-bb-222' });
  await page.locator('.view-head').getByRole('button', { name: 'Add entry' }).click();
  await page.getByLabel('Title').fill('netflix');
  await expect(page.getByText('Another entry already has this title.')).toBeVisible();
});

test('HTML and script in entries are shown as text, never executed', async ({ page }) => {
  const evil = '<img src=x onerror="window.__xss=1">';
  await addEntry(page, { title: evil, username: '<script>window.__xss=2</script>', url: 'javascript:window.__xss=3', password: 'Aa-111-bb-222', notes: evil });
  await expect(page.getByRole('heading', { name: evil })).toBeVisible();
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(page.locator('.entry-card img')).toHaveCount(0);
  await expect(page.locator('.entry-card').getByRole('link', { name: 'Open site' })).toHaveCount(0); // javascript: URL is not linked
});

test('keyboard shortcuts: N opens a new entry, / focuses search', async ({ page }) => {
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New entry' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.keyboard.press('/');
  await expect(page.getByLabel('Search entries')).toBeFocused();
});
