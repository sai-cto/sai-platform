/**
 * Real Estate end to end (live mode, the seeded demo building: six apartments and a shop, fake
 * people). A manager reads the dashboard, follows a number to its list, opens a unit and its lease,
 * records and removes a deposit deduction, and opens and completes a work order. Real Estate Staff
 * work maintenance but see no money and no leasing.
 */
import { expect, test } from '@playwright/test';
import { SEED, loginAs } from './helpers';

const APP = '/console/sare/live/app';

test('a manager reads the dashboard and follows the numbers to the lists behind them', async ({ page }) => {
  await loginAs(page, SEED.sareAdmin);
  await page.goto(APP);
  await expect(page.getByRole('heading', { name: 'Real Estate', level: 1 })).toBeVisible();
  // Five of the seven demo units are let; their rents add up to $13,580.
  await expect(page.getByTestId('stat-occupancy')).toHaveText('5 of 7');
  await expect(page.getByTestId('stat-rent-roll')).toHaveText('$13,580.00');
  // Next year: three of six apartments have a lease, two are undecided, one is vacant.
  await expect(page.getByTestId('stat-next-year-leased')).toHaveText('3 of 6');
  await expect(page.getByTestId('stat-next-year-undecided')).toHaveText('2');
  await expect(page.getByTestId('stat-next-year-open')).toHaveText('1');
  // One resident has not paid this month.
  await expect(page.getByTestId('stat-delinquent')).toHaveText('$1,950.00');

  await page.getByTestId('stat-rent-roll').click();
  await expect(page).toHaveURL(/\/rent-roll$/);
  await expect(page.getByTestId('rent-roll-total')).toHaveText('$13,580.00');

  await page.goto(`${APP}/delinquency`);
  await expect(page.getByTestId('debt-residents')).toHaveText('$1,950.00');
  await expect(page.getByTestId('debt-row')).toHaveCount(1);
  await expect(page.getByTestId('debt-row')).toContainText('A102');

  await page.goto(`${APP}/leasing`);
  await expect(page.getByTestId('board-leased')).toHaveText('3 of 6');
  await expect(page.getByTestId('board-signing')).toHaveText('1');
  await page.goto(`${APP}/leasing?show=undecided`);
  await expect(page.getByTestId('board-row')).toHaveCount(2);
});

test('a unit shows who lives there and who comes next; its lease takes a deposit deduction', async ({ page }) => {
  await loginAs(page, SEED.sareAdmin);
  await page.goto(`${APP}/properties`);
  await expect(page.getByTestId('unit-row')).toHaveCount(7);
  await page.getByTestId('unit-row').filter({ hasText: 'A201' }).getByRole('link', { name: 'A201' }).click();
  await expect(page.getByRole('heading', { name: 'A201', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Living here now' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Next: lease year .* out for signing/ })).toBeVisible();

  await page.getByRole('link', { name: 'Open lease' }).first().click();
  await expect(page).toHaveURL(/\/leases\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('deposit-to-return')).toHaveText('$2,495.00');
  await page.locator('#deduction-description').fill('E2E cleaning');
  await page.locator('#deduction-amount').fill('150.00');
  await page.getByRole('button', { name: 'Add deduction' }).click();
  await expect(page.getByTestId('deposit-to-return')).toHaveText('$2,345.00');
  // More than what is left of the deposit is refused, with the reason.
  await page.locator('#deduction-description').fill('E2E too much');
  await page.locator('#deduction-amount').fill('99999');
  await page.getByRole('button', { name: 'Add deduction' }).click();
  await expect(page.getByText('above the deposit held')).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId('deposit-to-return')).toHaveText('$2,495.00');
});

test('staff open and complete a work order, and are refused money and leasing', async ({ page }) => {
  await loginAs(page, SEED.sareStaff);
  await page.goto(APP);
  // No money on the dashboard, and no money or leasing pages.
  await expect(page.getByTestId('stat-occupancy')).toHaveText('5 of 7');
  await expect(page.getByTestId('stat-rent-roll')).toHaveCount(0);
  await expect(page.getByTestId('stat-delinquent')).toHaveCount(0);
  for (const path of ['rent-roll', 'delinquency', 'leasing', 'leasing/applications']) {
    expect((await page.request.get(`${APP}/${path}`)).status(), path).toBe(404);
  }
  await page.goto(`${APP}/properties`);
  await expect(page.getByRole('columnheader', { name: 'Rent' })).toHaveCount(0);

  await page.goto(`${APP}/maintenance`);
  await page.getByTestId('new-work-order').click();
  await page.getByLabel('Unit').selectOption({ label: 'A301' });
  await page.getByLabel('What needs doing').fill('E2E: the hallway light flickers.');
  await page.getByLabel('Priority').selectOption('urgent');
  await page.getByRole('button', { name: 'Create work order' }).click();
  await expect(page.getByRole('heading', { name: /^Work order \d+$/, level: 1 })).toBeVisible();
  await page.getByLabel('Status').selectOption('completed');
  await page.getByLabel('Assigned to (staff)').fill('E2E Staff');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.goto(`${APP}/maintenance?status=completed`);
  await expect(page.getByTestId('work-order-row').filter({ hasText: 'the hallway light flickers' })).toBeVisible();
});
