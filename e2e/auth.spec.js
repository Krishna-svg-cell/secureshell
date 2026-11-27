// Sign-up, sign-in, recovery and lock/unlock flows.
import { test, expect, register, signIn, uniqueUser, PASSWORD } from './fixtures.js';

test.describe('sign up', () => {
  test('creates an account and requires saving the recovery key', async ({ page }) => {
    const username = uniqueUser('new');
    await page.goto('/');
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Your name').fill('New User');
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Master password', { exact: true }).fill(PASSWORD);
    await expect(page.getByText('Very Strong')).toBeVisible();
    await page.getByLabel('Confirm master password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();

    const key = page.locator('.recovery-key');
    await expect(key).toHaveText(/^([A-Z2-9]{5}-){4}[A-Z2-9]{5}$/);
    const cont = page.getByRole('button', { name: 'Continue to my vault' });
    await expect(cont).toBeDisabled();
    await page.getByLabel('I have saved my recovery key').check();
    await cont.click();
    await expect(page.getByText('Your vault is empty')).toBeVisible();
    expect(page.errors).toEqual([]);
  });

  test('rejects a weak master password', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Your name').fill('Weak');
    await page.getByLabel('Username').fill(uniqueUser('weak'));
    await page.getByLabel('Master password', { exact: true }).fill('password123');
    await page.getByLabel('Confirm master password').fill('password123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toContainText('too weak');
  });

  test('rejects mismatched confirmation', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Your name').fill('Mismatch');
    await page.getByLabel('Username').fill(uniqueUser('mm'));
    await page.getByLabel('Master password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm master password').fill(PASSWORD + 'x');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toContainText('do not match');
  });

  test('shows an error for a taken username', async ({ page, browser }) => {
    const { username } = await register(page);
    const p2 = await (await browser.newContext()).newPage();
    await p2.goto('/');
    await p2.getByRole('button', { name: 'Create an account' }).click();
    await p2.getByLabel('Your name').fill('Dup');
    await p2.getByLabel('Username').fill(username.toUpperCase());
    await p2.getByLabel('Master password', { exact: true }).fill(PASSWORD);
    await p2.getByLabel('Confirm master password').fill(PASSWORD);
    await p2.getByRole('button', { name: 'Create account' }).click();
    await expect(p2.getByRole('alert')).toContainText('already taken');
  });
});

test.describe('sign in', () => {
  test('wrong password shows an error, right password opens the vault', async ({ page }) => {
    const { username } = await register(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, username, 'Wrong-Password-000');
    await expect(page.getByRole('alert')).toContainText('Incorrect username or master password');
    await page.getByLabel('Master password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock vault' }).click();
    await expect(page.getByRole('heading', { name: 'Vault', exact: true })).toBeVisible();
  });

  test('unknown user gets the same error as a wrong password', async ({ page }) => {
    await signIn(page, uniqueUser('ghost'), PASSWORD);
    await expect(page.getByRole('alert')).toContainText('Incorrect username or master password');
  });
});

test.describe('lock and unlock', () => {
  test('manual lock, wrong password rejected, then unlock', async ({ page }) => {
    await register(page);
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Vault locked' })).toBeVisible();
    await page.getByLabel('Master password').fill('nope-nope-nope');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('alert')).toContainText('Incorrect master password');
    await page.getByLabel('Master password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('heading', { name: 'Vault', exact: true })).toBeVisible();
  });

  test('reloading keeps the session but locks the vault', async ({ page }) => {
    await register(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Vault locked' })).toBeVisible();
    await page.getByLabel('Master password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('heading', { name: 'Vault', exact: true })).toBeVisible();
  });

  test('decrypted data is gone from the page after locking', async ({ page }) => {
    await register(page);
    await page.locator('.view-head').getByRole('button', { name: 'Add entry' }).click();
    await page.getByLabel('Title').fill('Hidden After Lock');
    await page.getByRole('button', { name: 'Save entry' }).click();
    await expect(page.getByText('Hidden After Lock')).toBeVisible();
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(page.locator('body')).not.toContainText('Hidden After Lock');
  });
});

test.describe('recovery', () => {
  test('recovery key resets the master password and keeps entries', async ({ page }) => {
    const { username, recoveryKey } = await register(page);
    await page.locator('.view-head').getByRole('button', { name: 'Add entry' }).click();
    await page.getByLabel('Title').fill('Before Recovery');
    await page.getByRole('button', { name: 'Save entry' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();

    await page.getByRole('button', { name: 'Forgot master password?' }).click();
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Recovery key').fill(recoveryKey.toLowerCase().replace(/-/g, ' '));
    await page.getByLabel('New master password', { exact: true }).fill('Recovered-River-Stone-55');
    await page.getByLabel('Confirm new master password').fill('Recovered-River-Stone-55');
    await page.getByRole('button', { name: 'Reset and unlock' }).click();
    await expect(page.getByText('Before Recovery')).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, username, 'Recovered-River-Stone-55');
    await expect(page.getByText('Before Recovery')).toBeVisible();
  });

  test('wrong recovery key is rejected', async ({ page }) => {
    const { username } = await register(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Forgot master password?' }).click();
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Recovery key').fill('AAAAA-BBBBB-CCCCC-DDDDD-EEEEE');
    await page.getByLabel('New master password', { exact: true }).fill('Recovered-River-Stone-55');
    await page.getByLabel('Confirm new master password').fill('Recovered-River-Stone-55');
    await page.getByRole('button', { name: 'Reset and unlock' }).click();
    await expect(page.getByRole('alert')).toContainText('recovery key is not correct');
  });
});
