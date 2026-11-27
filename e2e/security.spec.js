// Session security: auto-lock, sessions ending, password change, account deletion.
import { test, expect, register, signIn, addEntry, PASSWORD } from './fixtures.js';

test('vault auto-locks after the configured inactivity time', async ({ page }) => {
  await page.clock.install();
  await register(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('.panel', { hasText: 'Auto-lock' }).locator('select').selectOption('1');
  await expect(page.getByRole('status')).toContainText('Settings saved'); // timer restarts once the setting is saved
  await page.clock.fastForward('00:50');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible(); // not yet
  await page.clock.fastForward('00:15');
  await expect(page.getByRole('heading', { name: 'Vault locked' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('locked after inactivity');
});

test('activity resets the auto-lock timer', async ({ page }) => {
  await page.clock.install();
  await register(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('.panel', { hasText: 'Auto-lock' }).locator('select').selectOption('1');
  await expect(page.getByRole('status')).toContainText('Settings saved');
  await page.clock.fastForward('00:45');
  await page.mouse.move(200, 200);
  await page.clock.fastForward('00:45');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});

test('changing the password signs out other devices', async ({ page, browser }) => {
  const { username } = await register(page);
  const other = await (await browser.newContext()).newPage();
  await signIn(other, username);
  await expect(other.getByRole('heading', { name: 'Vault', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  const panel = page.locator('.panel', { hasText: 'Change master password' });
  await panel.getByLabel('Current master password').fill(PASSWORD);
  await panel.getByLabel('New master password').fill('New-Harbor-Lantern-77!');
  await panel.getByLabel('Confirm new password').fill('New-Harbor-Lantern-77!');
  await panel.getByRole('button', { name: 'Change master password' }).click();
  await expect(page.getByRole('status')).toContainText('Master password changed');

  // this device keeps working
  await page.locator('.nav-item', { hasText: 'Vault' }).click();
  await addEntry(page, { title: 'After Change', password: 'Aa-111-bb-222' });

  // the other device is sent back to sign-in on its next request
  await other.locator('.view-head').getByRole('button', { name: 'Add entry' }).click();
  await other.getByLabel('Title').fill('Should Fail');
  await other.getByRole('button', { name: 'Save entry' }).click();
  await expect(other.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(other.getByRole('status')).toContainText('session ended');

  // old password no longer works, new one does
  await signIn(other, username, PASSWORD);
  await expect(other.getByRole('alert')).toBeVisible();
  await other.getByLabel('Master password').fill('New-Harbor-Lantern-77!');
  await other.getByRole('button', { name: 'Unlock vault' }).click();
  await expect(other.getByText('After Change')).toBeVisible();
});

test('wrong current password does not change anything', async ({ page }) => {
  await register(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const panel = page.locator('.panel', { hasText: 'Change master password' });
  await panel.getByLabel('Current master password').fill('Not-My-Password-1');
  await panel.getByLabel('New master password').fill('New-Harbor-Lantern-77!');
  await panel.getByLabel('Confirm new password').fill('New-Harbor-Lantern-77!');
  await panel.getByRole('button', { name: 'Change master password' }).click();
  await expect(panel.locator('.form-error')).toContainText('incorrect');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible(); // still signed in
});

test('delete account: wrong password keeps you signed in, right password erases everything', async ({ page }) => {
  const { username } = await register(page);
  await addEntry(page, { title: 'Doomed', password: 'Aa-111-bb-222' });
  await page.getByRole('button', { name: 'Settings' }).click();
  const zone = page.locator('.danger-zone');

  await zone.getByLabel('Master password').fill('wrong-password-1');
  await zone.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click();
  await expect(zone.locator('.form-error')).toContainText('incorrect');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  await zone.getByLabel('Master password').fill(PASSWORD);
  await zone.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await signIn(page, username);
  await expect(page.getByRole('alert')).toContainText('Incorrect');
});

test('the server never receives the master password', async ({ page }) => {
  const sent = [];
  page.on('request', r => { if (r.url().includes('/api/')) sent.push(r.postData() || ''); });
  const { username } = await register(page);
  await addEntry(page, { title: 'NetworkCheck', username: 'net_user', password: 'Net-Secret-Value-9' });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, username);
  await expect(page.getByText('NetworkCheck')).toBeVisible();
  const all = sent.join('\n');
  expect(all).not.toContain(PASSWORD);
  expect(all).not.toContain('Net-Secret-Value-9');
  expect(all).not.toContain('NetworkCheck');
  expect(all).not.toContain('net_user');
});

test('no console errors or CSP violations during a typical session', async ({ page }) => {
  await register(page);
  await addEntry(page, { title: 'CSP', password: 'Aa-111-bb-222' });
  for (const v of ['Generator', 'Analyzer', 'Security Report', 'Settings', 'Vault']) {
    await page.locator('.nav-item', { hasText: v }).click();
    await expect(page.locator('.view h1')).toBeVisible();
  }
  expect(page.errors).toEqual([]);
});
