// Mobile layout.
import { test, expect, register, addEntry } from './fixtures.js';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('mobile: menu opens, navigates and closes; no horizontal scroll', async ({ page }) => {
  await register(page);
  await addEntry(page, { title: 'Phone Entry', password: 'Kx#mrW9q!pT7Lz2' });
  const sidebar = page.locator('.sidebar');
  await expect(sidebar).not.toBeInViewport();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(sidebar).toBeInViewport();
  await page.getByRole('button', { name: 'Generator' }).click();
  await expect(page.getByRole('heading', { name: 'Password Generator' })).toBeVisible();
  await expect(sidebar).not.toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
