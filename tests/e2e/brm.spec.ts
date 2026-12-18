/**
 * Big Red Mailroom end to end (live mode, seeded with made-up customers). A day at the desk: scan a
 * box in, hold one nobody ordered, take the route out on a phone with proof at every door, and see
 * it all add up.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, TINY_PHOTO, expectNoSidewaysScroll, loginAs, tabLabels } from './helpers';

const APP = '/console/brm/live/app';
const PHONE = { width: 375, height: 812 };
const sections = (page: Page) => page.getByRole('navigation', { name: 'App sections' });

test.describe.configure({ mode: 'serial' });

test('a manager gets the mailroom’s own tabs, and every one opens', async ({ page }) => {
  await loginAs(page, SEED.brmAdmin);
  await page.goto('/console/brm');
  await expect(page).toHaveURL(/\/console\/brm\/live\/app/);
  expect(await tabLabels(page)).toEqual(['App']);
  await expect(sections(page).getByRole('link')).toHaveText(['Today', 'Receive', 'Route', 'Packages', 'Customers', 'Sales', 'Data', 'Activity log', 'Settings']);
  for (const label of ['Receive', 'Route', 'Packages', 'Customers', 'Sales', 'Settings', 'Today']) {
    await sections(page).getByRole('link', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
  }
});

test('at the desk: scan a box in, find one by name, and hold one nobody ordered', async ({ page }) => {
  await loginAs(page, SEED.brmAdmin);
  await page.goto(`${APP}/packages?show=expected`);
  const tracking = (await page.getByTestId('package-row').filter({ hasText: 'Alice Cook House 109' }).innerText()).match(/TBA\d+/)![0];

  await page.goto(`${APP}/receive`);
  const scan = page.getByTestId('scan-input');
  const result = page.getByTestId('scan-result');
  // A handheld scanner types the number and presses Enter.
  await scan.fill(tracking.toLowerCase());
  await scan.press('Enter');
  await expect(result).toContainText('Alice Cook House 109');
  await result.getByLabel('Shelf (optional)').fill('C2');
  await result.getByRole('button', { name: /^Medium/ }).click();
  await expect(page.getByTestId('desk-message')).toContainText('shelf C2');
  await expect(scan).toBeFocused();
  await expect(scan).toHaveValue('');
  await scan.fill(tracking);
  await scan.press('Enter');
  await expect(result).toContainText('already recorded');
  await result.getByRole('button', { name: 'Next package' }).click();

  // The order had no number: the dorm finds it, and a bigger box is owed the difference.
  await scan.fill('jameson 7102');
  await scan.press('Enter');
  await expect(result).toContainText('Jameson Hall 7102');
  await result.getByRole('button', { name: /^Oversized/ }).click();
  // The next box is scanned before the last one has finished saving: neither is lost.
  await scan.fill('1Z999AA10999999999');
  await scan.press('Enter');
  await expect(page.getByTestId('desk-message')).toContainText('$6.00');
  await expect(result).toContainText('No order found');
  await result.getByRole('button', { name: 'Hold it until we know' }).click();
  await result.getByLabel('Name on the label').fill('Mystery Example');
  await result.getByRole('button', { name: /^Small/ }).click();
  await expect(page.getByTestId('desk-message')).toContainText('Held.');
  await page.goto(APP);
  await expect(page.getByTestId('todo-held')).toContainText('Mystery Example');
});

test('the route on a phone: photo at the door, nobody home, and back', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await loginAs(page, SEED.brmAdmin);
  await page.goto(`${APP}/route`);
  // Today's packages come ticked.
  const bar = page.getByTestId('selection-bar');
  await expect(bar).toContainText('packages selected');
  await bar.getByRole('button', { name: 'Take them out' }).click();
  await bar.getByRole('button', { name: 'Start the route' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /route$/ })).toBeVisible();
  await expectNoSidewaysScroll(page);
  const doors = await page.getByTestId('door-row').count();

  await page.getByRole('link', { name: /^Next:/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Room/ })).toBeVisible();
  await expectNoSidewaysScroll(page);
  // Left at the door needs the photo.
  await page.getByText('Left at the door').click();
  await page.locator('input[type=file][name=photo]').setInputFiles(TINY_PHOTO);
  await page.getByRole('button', { name: /^Delivered/ }).click();
  await expect(page.getByTestId('door-row')).toHaveCount(doors - 1);

  await page.getByRole('link', { name: /^Next:/ }).click();
  await page.getByText('Could not deliver').click();
  await page.getByLabel('What happened?').fill('Nobody home');
  await page.getByRole('button', { name: 'Bring it back for tomorrow' }).click();
  await expect(page.getByTestId('door-row')).toHaveCount(doors - 2);

  await page.getByRole('button', { name: 'Finish early' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Finish the route' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Finished route' })).toBeVisible();
  await page.goto(`${APP}/packages?show=delivered`);
  await page.getByTestId('package-row').first().getByRole('link').first().click();
  await expect(page.getByAltText('Proof of delivery').first()).toBeVisible();
});

test('a held box is matched by hand, and old orders are caught up in one go', async ({ page }) => {
  await loginAs(page, SEED.brmAdmin);
  await page.goto(`${APP}/packages?show=held`);
  await page.getByTestId('package-row').filter({ hasText: 'Mystery Example' }).getByRole('link').first().click();
  const match = page.getByLabel('Orders still waiting for a package');
  await match.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'This is the order' }).click();
  await expect(page.getByRole('heading', { name: 'Next', exact: true })).toBeVisible();

  await page.goto(`${APP}/packages?show=old`);
  await page.getByRole('button', { name: 'Select all on this page' }).click();
  await page.getByTestId('selection-bar').getByRole('button', { name: 'Delivered earlier' }).click();
  await page.getByTestId('selection-bar').locator('button[type=submit]').click();
  await expect(page.getByText(/marked as delivered/)).toBeVisible();
});

test('sales, customers and the tabs of both modules fit a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await loginAs(page, SEED.brmAdmin);
  for (const path of ['', '/receive', '/route', '/packages', '/customers', '/sales', '/sales?view=orders', '/settings', '/settings?area=shopify']) {
    await page.goto(`${APP}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSidewaysScroll(page);
  }
  await loginAs(page, SEED.cbbAdmin);
  for (const path of ['', '/rentals', '/schedule', '/inventory', '/customers', '/money', '/money?view=orders', '/settings', '/settings?area=shopify']) {
    await page.goto(`/console/cbb/live/app${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSidewaysScroll(page);
  }
});
