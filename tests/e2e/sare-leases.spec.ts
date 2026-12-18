/**
 * Running a lease in the console from start to end (test mode, made-up building): a manager makes a
 * lease on an empty unit, adds a roommate, renews it, takes a notice and records the move-out.
 */
import { expect, test } from '@playwright/test';
import { SEED, loginAs } from './helpers';

const APP = '/console/sare/sandbox/app';
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

test('a manager makes a lease, adds a roommate, renews it and moves them out', async ({ page }) => {
  await loginAs(page, SEED.sareAdmin);
  await page.goto(`${APP}/properties`);
  await page.getByTestId('unit-row').filter({ hasText: /vacant/i }).first().getByRole('link').first().click();
  await page.getByRole('link', { name: 'New lease' }).click();

  await page.getByLabel('Starts').fill(day(0));
  await page.getByLabel('Ends').fill(day(200));
  await page.getByLabel('Rent a month ($)').fill('1500');
  await page.getByLabel('Deposit ($)').fill('1500');
  await page.getByLabel('Lease document').selectOption({ label: 'Signed by everyone' });
  await page.getByLabel('First name').fill('Robin');
  await page.getByLabel('Last name').fill('Example');
  await page.getByLabel('Email').fill('robin.e2e@example.com');
  await page.getByRole('button', { name: 'Create lease' }).click();
  await expect(page).toHaveURL(/\/leases\/[0-9a-f-]{36}$/);
  const lease = page.url();
  await expect(page.getByText('Robin Example').first()).toBeVisible();

  await page.locator('#ap-first').fill('Kit');
  await page.locator('#ap-last').fill('Example');
  await page.getByRole('button', { name: 'Add to lease' }).click();
  await expect(page.getByRole('link', { name: 'Kit Example' }).first()).toBeVisible();

  await page.getByRole('link', { name: 'Renew', exact: true }).click();
  await page.getByRole('checkbox', { name: /Kit Example/ }).uncheck();
  await page.getByLabel('Rent a month ($)').fill('1550');
  await page.getByRole('button', { name: 'Create the new lease' }).click();
  await expect(page).not.toHaveURL(lease);
  await expect(page).toHaveURL(/\/leases\/[0-9a-f-]{36}$/);
  await expect(page.getByText('$1,550.00').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Kit Example' })).toHaveCount(0);

  await page.goto(lease);
  await page.getByText('Give notice', { exact: true }).click();
  await page.locator('#lt-notice').fill(day(30));
  await page.getByRole('button', { name: 'Save notice' }).click();
  await expect(page.getByText('Change the notice')).toBeVisible();

  await page.getByText('Move out', { exact: true }).click();
  await page.getByLabel('The lease ends that day too, with no more rent').check();
  await page.getByRole('button', { name: 'Record move-out' }).click();
  await expect(page.getByText('Change this lease')).toBeVisible();
  await expect(page.getByText('Move out', { exact: true })).toHaveCount(0);
});

test('staff without the permission see no way to make or change a lease', async ({ page }) => {
  await loginAs(page, SEED.sareStaff);
  await page.goto(`${APP}/leases/new`);
  await expect(page.getByRole('button', { name: 'Create lease' })).toHaveCount(0);
});
