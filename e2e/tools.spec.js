// Generator, analyzer, security report and settings.
import { test, expect, register, addEntry, card, PASSWORD } from './fixtures.js';

test.beforeEach(async ({ page }) => { await register(page); });

test('generator respects options', async ({ page }) => {
  await page.getByRole('button', { name: 'Generator' }).click();
  const out = page.locator('.gen-output');
  await expect(out).toHaveText(/^.{20}$/);
  await page.getByLabel(/Length/).fill('40');
  await expect(out).toHaveText(/^.{40}$/);
  await page.getByLabel('Symbols (!@#…)').uncheck();
  await page.getByLabel('Uppercase (A–Z)').uncheck();
  await expect(out).toHaveText(/^[a-z0-9]{40}$/);
  const before = await out.textContent();
  await page.getByRole('button', { name: 'Regenerate' }).click();
  await expect(out).not.toHaveText(before);
  await page.getByRole('button', { name: 'Copy' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await out.textContent());
});

test('analyzer explains weaknesses and runs the breach check', async ({ page }) => {
  await page.getByRole('button', { name: 'Analyzer' }).click();
  await page.getByLabel('Password to test').fill('Sunshine123');
  await expect(page.getByText('Very Weak').first()).toBeVisible();
  await expect(page.getByText('common leaked-password lists')).toBeVisible();
  await page.getByRole('button', { name: 'Check if leaked' }).click();
  await expect(page.getByText(/Found in\s+5,310\s+data breaches/)).toBeVisible();

  await page.getByLabel('Password to test').fill('Kx#mrW9q!pT7Lz2');
  await expect(page.getByText('No common weaknesses detected.')).toBeVisible();
  await page.getByRole('button', { name: 'Check if leaked' }).click();
  await expect(page.getByText('Not found in any known breach.')).toBeVisible();
});

test('security report lists weak and reused passwords and Fix opens the entry', async ({ page }) => {
  await addEntry(page, { title: 'Instagram', password: 'sunshine123' });
  await addEntry(page, { title: 'LinkedIn', password: 'sunshine123' });
  await addEntry(page, { title: 'Strong One', password: 'Kx#mrW9q!pT7Lz2' });
  await page.getByRole('button', { name: 'Security Report' }).click();
  const weak = page.locator('.panel', { hasText: 'Weak passwords' });
  await expect(weak.locator('.report-row')).toHaveCount(2);
  await expect(page.locator('.panel', { hasText: 'Reused passwords' })).toContainText('Shared by 2 entries');
  await weak.locator('.report-row', { hasText: 'Instagram' }).getByRole('button', { name: 'Fix' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit entry' })).toBeVisible();
  await page.getByRole('button', { name: 'Generate' }).click();
  await page.getByRole('button', { name: 'Save entry' }).click();
  await expect(weak.locator('.report-row')).toHaveCount(1);
});

test('report shows a clean bill of health when there are no problems', async ({ page }) => {
  await addEntry(page, { title: 'Good', password: 'Kx#mrW9q!pT7Lz2' });
  await page.getByRole('button', { name: 'Security Report' }).click();
  await expect(page.getByText('No weak, reused or old passwords')).toBeVisible();
});

test('theme and auto-lock settings are saved to the account', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Purple' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'purple');
  await page.locator('.panel', { hasText: 'Auto-lock' }).locator('select').selectOption('15');
  await page.reload();
  await page.getByLabel('Master password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'purple');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('.panel', { hasText: 'Auto-lock' }).locator('select')).toHaveValue('15');
});

test('activity log shows sign-in events', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('.activity')).toContainText('Account created');
});

test('encrypted backup downloads ciphertext only', async ({ page }) => {
  await addEntry(page, { title: 'In Backup', password: 'Backup-Secret-77!' });
  await page.getByRole('button', { name: 'Settings' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download backup/ }).click()]);
  const text = await (await download.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
  const data = JSON.parse(text);
  expect(data.format).toBe('securespace-backup');
  expect(data.entries).toHaveLength(1);
  expect(text).not.toContain('Backup-Secret-77!');
  expect(text).not.toContain('In Backup');
});
