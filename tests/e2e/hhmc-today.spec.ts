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

test('job page: route above a full-width quote; the line form has headings and a Description', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto('/console/hhmc/sandbox/app/jobs');
  await page.locator('tr[data-href] td:nth-child(2)').first().click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]+$/);
  const route = page.getByRole('heading', { name: 'Route and mileage' });
  const quote = page.getByRole('heading', { name: 'Quote', exact: true });
  const [r, q, full] = await Promise.all([route.boundingBox(), quote.boundingBox(), page.getByTestId('job-main-full').boundingBox()]);
  expect(r!.y).toBeLessThan(q!.y);
  // The quote spans the page: as wide as the header area, not two thirds of it.
  const header = await page.getByTestId('customer-section').boundingBox();
  expect(full!.width).toBeGreaterThan(header!.width * 1.3);
  const form = page.getByTestId('quote-line-form');
  if (await form.count()) {
    for (const h of ['Category', 'Item', 'Unit', 'Qty', 'Rate ($)', 'Discount', 'Type', 'Total']) await expect(form.locator('th', { hasText: h }).first()).toBeVisible();
    await expect(page.getByLabel('Description')).toBeVisible();
  }
  await page.screenshot({ path: 'test-results/job-layout.png', fullPage: true });
});
