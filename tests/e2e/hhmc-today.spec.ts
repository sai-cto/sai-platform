/**
 * The Today page (managers, Dec 2026): new website leads nobody has contacted on the left; next
 * departures on the right with "Needs action" under them.
 */
import { expect, test } from '@playwright/test';
import { SEED, loginAs } from './helpers';

test('Today: new website leads on the left, departures then needs action on the right', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto('/console/hhmc/sandbox/app');
  const leads = page.getByTestId('today-new-leads');
  const departures = page.getByTestId('today-departures');
  const actions = page.getByTestId('today-exceptions');
  await expect(leads.getByRole('heading', { name: /New leads from the website/ })).toBeVisible();
  const [l, d, a] = await Promise.all([leads.boundingBox(), departures.boundingBox(), actions.boundingBox()]);
  expect(l && d && a).toBeTruthy();
  expect(l!.x).toBeLessThan(d!.x);
  expect(Math.abs(d!.x - a!.x)).toBeLessThan(2);
  expect(d!.y).toBeLessThan(a!.y);
  await page.screenshot({ path: 'test-results/today-layout.png', fullPage: true });

  // A lead card opens the lead when clicked anywhere on it.
  const first = leads.getByTestId('today-new-lead').first();
  if (await first.count()) {
    await first.click({ position: { x: 20, y: 40 } });
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]+$/);
  }
});
