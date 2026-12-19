/**
 * Platform → Users and roles → By business (BRSS brief, part 6): the tech team opens a business,
 * sees its people with crew marked, and adds, re-roles and removes someone there. Nobody without
 * the platform role gets the pages. Screenshots go to docs/screenshots/platform/.
 */
import { expect, test } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const SHOTS = 'docs/screenshots/platform';
const INDEX = '/console/platform/users/by-business';

test('the tech team manages a business’s people from Users and roles', async ({ page }) => {
  const email = `e2e.people.${Date.now()}@sai.example`;
  await loginAs(page, SEED.tech);
  await page.goto('/console/platform/users');
  await page.getByRole('navigation', { name: 'Users and roles' }).getByRole('link', { name: 'By business' }).click();
  await expect(page).toHaveURL(INDEX);
  const rows = page.getByTestId('business-people-row');
  await expect(rows.filter({ hasText: 'Hired Hands' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/people-by-business-1440.png`, fullPage: true });

  // BRSS: its crew are marked.
  await rows.getByRole('link', { name: /Big Red Shipping/ }).click();
  await expect(page).toHaveURL(`${INDEX}/brss`);
  const shay = page.getByTestId('member').filter({ hasText: 'brss.staff@sai.example' });
  await expect(shay.getByTestId('member-crew')).toBeVisible();
  await expect(
    page.getByTestId('member').filter({ hasText: 'brss.admin@sai.example' }).getByTestId('member-crew'),
  ).toHaveCount(0);

  // Add someone, make them an admin, then remove them.
  await page.getByLabel('Full name').fill('Quinn Endtoend');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Add person' }).click();
  const quinn = page.getByTestId('member').filter({ hasText: email });
  await expect(quinn.getByText('Business staff')).toBeVisible();
  await expect(quinn.getByTestId('member-crew')).toBeVisible();
  await expect(quinn.getByText('Never signed in')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/people-business-brss-1440.png`, fullPage: true });

  await quinn.getByRole('button', { name: 'Make admin' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Change role' }).click();
  await expect(quinn.getByText('Business admin')).toBeVisible();
  await quinn.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove access' }).click();
  await expect(quinn).toHaveCount(0);
  await expect(page.getByText(email)).toBeVisible(); // under Removed

  // HHMC works the same way and has no crew app, so nobody is marked.
  await page.goto(`${INDEX}/hhmc`);
  await expect(page.getByTestId('member').filter({ hasText: 'hhmc.staff@sai.example' })).toBeVisible();
  await expect(page.getByTestId('member-crew')).toHaveCount(0);

  // A business badge on Everyone opens that business's people.
  await page.goto('/console/platform/users');
  await page.getByRole('link', { name: /Shay BRSS-Staff/ }).locator('xpath=ancestor::tr').getByRole('link', { name: /BRSS · staff/ }).click();
  await expect(page).toHaveURL(`${INDEX}/brss`);
});

test('the pages are "not found" to executives and business people', async ({ page }) => {
  for (const who of [SEED.executive, SEED.brssAdmin, SEED.hhmcAdmin]) {
    await loginAs(page, who);
    for (const path of [INDEX, `${INDEX}/brss`, `${INDEX}/hhmc`]) {
      expect((await page.request.get(path, { maxRedirects: 0 })).status(), `${who} ${path}`).toBe(404);
    }
  }
});

test('an unknown business is "not found"', async ({ page }) => {
  await loginAs(page, SEED.tech);
  expect((await page.request.get(`${INDEX}/no-such-business`, { maxRedirects: 0 })).status()).toBe(404);
});

test('a super admin acting as a crew member sees their crew app, and stops from there', async ({ page }) => {
  await loginAs(page, SEED.superAdmin);
  const [shay] = await asOwner((sql) => sql`select id, name from users where email = ${SEED.brssStaff}`);
  await page.goto(`/console/platform/users/${shay.id}`);
  await page.getByRole('button', { name: 'Act as this person' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Act as them' }).click();
  // Acting has started once the console shows the bar; only then open the crew app.
  await expect(page.getByTestId('acting-as-banner')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/field/brss');
  const bar = page.getByTestId('acting-as-banner');
  await expect(bar).toContainText(`you are acting as ${shay.name} (crew)`);
  // Their own view: "My visits today", not the managers' "every visit".
  await expect(page.getByText('My visits today')).toBeVisible();
  await expect(page.getByTestId('field-header')).toContainText(`Crew · ${shay.name}`);
  await expect(page.getByTestId('visit-card').first()).toBeVisible(); // the seed puts them on today's visits
  await expect(page.getByTestId('coming-visit').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/acting-as-crew-390.png` });

  await bar.getByRole('button', { name: 'Stop acting' }).click();
  await expect(page).toHaveURL(/\/console\/platform\/users$/);
  await expect(page.getByTestId('acting-as-banner')).toHaveCount(0);
  await page.goto('/field/brss');
  await expect(page.getByTestId('acting-as-banner')).toHaveCount(0);
  await expect(page.getByText('Today: every visit').first()).toBeVisible();
});
