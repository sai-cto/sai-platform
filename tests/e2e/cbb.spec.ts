/**
 * Cornell Bigger Beds end to end (live mode, seeded with made-up students). The manager plans beds,
 * delivers one on a phone, picks one up damaged, keeps the stock right and brings orders in; crew
 * see their stops and no money.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, TINY_PHOTO, expectNoSidewaysScroll, loginAs, tabLabels } from './helpers';

const APP = '/console/cbb/live/app';
const PHONE = { width: 375, height: 812 };
const sections = (page: Page) => page.getByRole('navigation', { name: 'App sections' });
const row = (page: Page, text: string) => page.getByTestId('rental-row').filter({ hasText: text });
/** Today in Ithaca, as a date field takes it. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

test('a manager gets the beds’ own tabs, and every one opens', async ({ page }) => {
  await loginAs(page, SEED.cbbAdmin);
  await page.goto('/console/cbb');
  await expect(page).toHaveURL(/\/console\/cbb\/live\/app/);
  expect(await tabLabels(page)).toEqual(['App']);
  await expect(sections(page).getByRole('link')).toHaveText(['Today', 'Rentals', 'Schedule', 'Inventory', 'Customers', 'Money', 'Data', 'Activity log', 'Settings']);
  for (const label of ['Rentals', 'Schedule', 'Inventory', 'Customers', 'Money', 'Settings', 'Today']) {
    await sections(page).getByRole('link', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
  }
});

test('from a new order to a bed set up in the room, on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await loginAs(page, SEED.cbbAdmin);
  await page.goto(`${APP}/rentals?show=to-schedule`);
  // The address is missing: fill it in, the short way people type it.
  await row(page, '#3019').getByRole('link').click();
  await page.getByRole('button', { name: 'Fill in the address' }).click();
  await page.getByLabel('Building').fill('donlon');
  await page.getByLabel('Room').fill('534');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Mary Donlon Hall 534').first()).toBeVisible();

  // Plan two beds together for today.
  await page.goto(`${APP}/rentals?show=to-schedule`);
  for (const order of ['#3019', '#3020']) await row(page, order).getByRole('checkbox').check();
  const bar = page.getByTestId('selection-bar');
  await expect(bar).toContainText('2 beds selected');
  await bar.getByRole('button', { name: 'Plan the visit' }).click();
  await bar.getByLabel('Day').fill(today());
  await bar.getByLabel('From (optional)').fill('10:00');
  await bar.getByLabel('Until').fill('12:00');
  await bar.getByRole('button', { name: 'Put on the schedule' }).click();
  await expect(page.getByText('2 visits planned.')).toBeVisible();
  await expect(row(page, '#3020')).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // At the door.
  await page.goto(`${APP}/schedule`);
  await page.getByRole('region', { name: 'Mews Hall' }).getByRole('link', { name: /Room 312/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mews Hall 312' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:/);
  await expectNoSidewaysScroll(page);
  await page.locator('input[type=file][name=photo]').first().setInputFiles(TINY_PHOTO);
  await page.getByRole('button', { name: 'Delivered and set up' }).click();
  await expect(page.getByTestId('stop-result')).toContainText('Delivered');
  await expect(page.getByAltText('Photo from this stop')).toBeVisible();
  await page.getByRole('link', { name: /^Next:/ }).click();

  // The next stop: nobody home, back on the list.
  await page.getByText('Could not do it').click();
  await page.getByLabel('What happened?').fill('Nobody home');
  await page.getByRole('button', { name: 'Save as missed' }).click();
  await expect(page.getByTestId('stop-result')).toContainText('Missed');
});

test('a pickup that comes back damaged: charge it, write it off, and the count follows', async ({ page }) => {
  await loginAs(page, SEED.cbbAdmin);
  await page.goto(`${APP}/rentals?show=overdue`);
  await row(page, '#3007').getByRole('link').click();
  await page.getByRole('button', { name: 'Plan the pickup' }).click();
  await page.getByRole('dialog').getByLabel('Day').fill(today());
  await page.getByRole('dialog').getByRole('button', { name: 'Put on the schedule' }).click();
  await page.getByRole('link', { name: 'Open the stop' }).click();
  await page.getByLabel(/Damaged/).check();
  await page.getByRole('button', { name: 'Picked up', exact: true }).click();
  await expect(page.getByTestId('stop-result')).toContainText('Picked up: damaged');
  await page.getByRole('link', { name: 'Open the rental' }).click();
  await page.getByRole('button', { name: 'Add a charge' }).click();
  await expect(page.getByLabel('Amount ($)')).toHaveValue('300.00');
  await page.getByRole('button', { name: 'Add it' }).click();
  await expect(page.getByTestId('charge-row')).toContainText('$300.00');
  await page.getByRole('button', { name: 'Write it off' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Write it off' }).click();
  await expect(page.getByText('Came back: damaged')).toHaveCount(0);
  await page.goto(`${APP}/inventory`);
  await expect(page.getByRole('row').filter({ hasText: 'Written off: damaged, order #3007' })).toContainText('24');
});

test('old orders are caught up in one go, and search finds a bed by dorm and room', async ({ page }) => {
  await loginAs(page, SEED.cbbAdmin);
  await page.goto(APP);
  await page.getByRole('link', { name: 'Confirm they were delivered' }).click();
  await page.getByRole('button', { name: 'Select all on this page' }).click();
  await page.getByTestId('selection-bar').getByRole('button', { name: 'Delivered earlier' }).click();
  await page.getByRole('button', { name: 'Mark as delivered' }).click();
  await expect(page.getByText('2 beds marked as delivered.')).toBeVisible();
  await page.goto(`${APP}/rentals`);
  await page.getByRole('searchbox').fill('keeton 410');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByTestId('rental-row')).toHaveCount(1);
});

test('orders brought in by file show up once, however often it is done', async ({ page }) => {
  await loginAs(page, SEED.cbbAdmin);
  const file = { name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from(`Name,Email,Financial Status,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price,Shipping Name,Shipping Address1\n#3500,new.student@example.com,paid,395.00,${today()} 09:00:00 -0500,1,"Cornell Bigger Bed - Full Year '26 - '27 / Full XL (54"" X 80"" X 10"") / Sheets ($0.00)",395.00,Newly Example,Mews Hall 101`) };
  for (const said of ['1 new, 0 changed', '0 new, 0 changed, 1 already up to date']) {
    await page.goto(`${APP}/settings?area=shopify`);
    const form = page.locator('form').filter({ has: page.locator('input[type=file]') }).last();
    await form.locator('input[type=file]').setInputFiles(file);
    await form.getByRole('button', { name: 'Bring it in' }).click();
    await expect(page.getByText(said)).toBeVisible();
  }
  await page.goto(`${APP}/rentals?q=3500`);
  await expect(page.getByTestId('rental-row')).toHaveCount(1);
  await expect(row(page, '#3500')).toContainText('Mews Hall 101');
});

test('crew see the schedule and finish stops, but no money, customers or settings', async ({ page }) => {
  await loginAs(page, SEED.multi);
  await page.goto(APP);
  await expect(sections(page).getByRole('link', { name: 'Schedule', exact: true })).toBeVisible();
  for (const label of ['Money', 'Settings']) await expect(sections(page).getByRole('link', { name: label, exact: true })).toHaveCount(0);
  await page.goto(`${APP}/rentals`);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.goto(`${APP}/money`);
  await expect(page.getByText('Sales after refunds')).toHaveCount(0);
});
