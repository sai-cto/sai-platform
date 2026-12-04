/**
 * UI-ROW-1: clicking anywhere on a list row opens its record (not only the number), and the
 * "Look up mileage" / "Look up miles" buttons are gone (MAP-2).
 */
import { expect, test } from '@playwright/test';
import { SEED, loginAs } from './helpers';

const TEST_APP = '/console/hhmc/sandbox/app';

for (const list of [
  { name: 'leads', path: 'leads', opened: /\/app\/leads\/[0-9a-f-]{36}$/ },
  { name: 'work requests', path: 'jobs', opened: /\/app\/jobs\/[0-9a-f-]{36}$/ },
  { name: 'estimates', path: 'estimates', opened: /\/app\/jobs\/[0-9a-f-]{36}$/ },
]) {
  test(`${list.name}: clicking the customer's name in a row opens the record`, async ({ page }) => {
    await loginAs(page, SEED.hhmcAdmin);
    await page.goto(`${TEST_APP}/${list.path}`);
    const row = page.locator('tr[data-href]').first();
    await expect(row).toBeVisible();
    // The second cell holds the name: plain text, not a link.
    await row.locator('td').nth(1).click();
    await expect(page).toHaveURL(list.opened);
  });
}

test('the work request and lead pages have no "Look up" mileage button', async ({ page }) => {
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(`${TEST_APP}/jobs`);
  await page.locator('tr[data-href]').first().locator('td').nth(1).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: /Look up (mileage|miles|again)/ })).toHaveCount(0);
  await page.goto(`${TEST_APP}/leads`);
  await page.locator('tr[data-href]').first().locator('td').nth(1).click();
  await expect(page).toHaveURL(/\/app\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: /Look up (mileage|miles|again)/ })).toHaveCount(0);
});
