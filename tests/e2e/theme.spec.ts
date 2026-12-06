/**
 * Light / dark mode (src/core/theme.ts): picked in the console sidebar or at the foot of the
 * sign-in page, kept on this device across pages and reloads (a cookie the server reads, so the
 * page is drawn in it from the start). Light is the default.
 */
import { expect, test } from '@playwright/test';
import { SEED, loginAs } from './helpers';

/** The body's background brightness, 0 (black) to 255 (white), whatever colour format it uses. */
function lightness(): number {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return (r + g + b) / 3;
}

const html = (page: import('@playwright/test').Page) => page.locator('html');

test('the console starts light and remembers dark across pages and reloads', async ({ page }) => {
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto('/console/hhmc/sandbox/app/jobs');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');

  const toggle = page.locator('[data-testid="sidebar-footer"]:visible [data-testid="theme-toggle"]');
  await toggle.getByRole('radio', { name: 'Dark' }).click();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect(toggle.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
  // The page really is dark: the body's background is no longer near-white.
  const bodyLightness = await page.evaluate(lightness);
  expect(bodyLightness).toBeLessThan(60);

  await page.reload();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await page.goto('/console/hhmc/sandbox/app/estimates');
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');

  await toggle.getByRole('radio', { name: 'Light' }).click();
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
});

test('"Match device" follows the device setting', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  await page.getByTestId('theme-toggle').getByRole('radio', { name: 'Match device' }).click();
  await expect(html(page)).toHaveAttribute('data-theme', 'system');
  // The page is dark while the device is dark, and light again when the device switches.
  expect(await page.evaluate(lightness)).toBeLessThan(60);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await page.evaluate(lightness)).toBeGreaterThan(200);
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-theme', 'system');
  expect(await page.evaluate(lightness)).toBeGreaterThan(200);
});

test('printing is always light', async ({ page }) => {
  await page.goto('/login');
  await page.getByTestId('theme-toggle').getByRole('radio', { name: 'Dark' }).click();
  await page.emulateMedia({ media: 'print' });
  const bodyLightness = await page.evaluate(lightness);
  expect(bodyLightness).toBeGreaterThan(200);
});

test('a customer link page that does not work keeps the choice, with nothing about the console', async ({ page }) => {
  await page.goto('/login');
  await page.getByTestId('theme-toggle').getByRole('radio', { name: 'Dark' }).click();
  await page.goto('/e/not-a-link');
  await expect(page.getByTestId('link-not-found')).toBeVisible();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(lightness)).toBeLessThan(60);
  await expect(page.getByText(/console|sign in/i)).toHaveCount(0);
});
