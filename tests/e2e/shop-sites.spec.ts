/**
 * The two shops in a browser, each at its own address, and what the manager then sees in the
 * console's test mode. Made-up people only; no payment is taken.
 */
import { expect, test } from '@playwright/test';
import { SEED, expectNoSidewaysScroll, loginAs } from './helpers';

const PORT = new URL(process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? 3100}`).port;
const BEDS = `http://beds.localhost:${PORT}`;
const MAIL = `http://mail.localhost:${PORT}`;
const PHONE = { width: 375, height: 812 };

test('a student rents a bed, and the manager sees it', async ({ page }) => {
  await page.goto(BEDS);
  await page.getByLabel('Term').selectOption({ label: `Fall Term '26` });
  await page.getByText('Mid Size', { exact: true }).last().click();
  await expect(page.locator('#cbb-price-display')).toHaveText('$245.00');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page).toHaveURL(`${BEDS}/cart`);
  await page.getByRole('link', { name: 'Check out' }).click();
  for (const [label, value] of [['Email', 'browser.student@example.com'], ['First name', 'Robin'], ['Last name', 'Browser'], ['Address', '555 Mary Donlon Hall'], ['City', 'Ithaca'], ['State', 'NY'], ['ZIP code', '14853'], ['Phone', '(607) 555-0143']]) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you, Robin!' })).toBeVisible();

  await loginAs(page, SEED.cbbAdmin);
  await page.goto('/console/cbb/sandbox/app/rentals?q=Robin');
  const row = page.getByTestId('rental-row');
  await expect(row).toContainText('Mary Donlon Hall 555');
  await row.getByRole('link').first().click();
  await expect(page.getByText('Placed on the website')).toBeVisible();
});

test('a student sends a package from a phone, and the desk finds it by its label', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(MAIL);
  await expectNoSidewaysScroll(page);
  const add = page.locator('#brmc-add');
  await expect(add).toBeDisabled();
  await page.locator('label.size').filter({ hasText: '$14' }).click();
  await page.getByLabel('Carrier').selectOption('FedEx');
  await page.getByLabel('Tracking number').fill('334010449999');
  await page.getByLabel('Dorm / building').fill('Balch Hall');
  await page.getByLabel('Room number').fill('212');
  await page.getByText('I have read and agree to the liability waiver').click();
  await expect(add).toHaveText('Add to cart · $14');
  await add.click();
  await expect(page).toHaveURL(`${MAIL}/checkout`);
  await expectNoSidewaysScroll(page);
  for (const [label, value] of [['Email', 'browser.mail@example.com'], ['First name', 'Casey'], ['Last name', 'Browser'], ['Phone', '(607) 555-0144']]) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you, Casey!' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await loginAs(page, SEED.brmAdmin);
  await page.goto('/console/brm/sandbox/app/receive');
  await page.getByTestId('scan-input').fill('334010449999');
  await page.getByTestId('scan-input').press('Enter');
  await expect(page.getByTestId('scan-result')).toContainText('Casey Browser');
  await expect(page.getByTestId('scan-result')).toContainText('Balch Hall 212');
});

test('a question from the website is answered in the console', async ({ page }) => {
  await page.goto(`${BEDS}/pages/contact`);
  await page.getByLabel('Name').fill('Taylor Browser');
  await page.getByLabel('Email').first().fill('taylor.browser@example.com');
  await page.getByLabel('Comment').fill('Does it fit a lofted bed?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('status')).toContainText('Thanks for contacting us');
  await loginAs(page, SEED.cbbAdmin);
  await page.goto('/console/cbb/sandbox/app');
  await page.getByTestId('todo-messages').getByRole('link', { name: /Taylor Browser/ }).click();
  const message = page.getByTestId('message-row').filter({ hasText: 'lofted bed' });
  await message.getByRole('button', { name: 'Mark as answered' }).click();
  await expect(message).toHaveCount(0);
});

test('the shops and the console never share an address, and nothing on the pages is blocked', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  for (const url of [BEDS, `${BEDS}/products/cornell-bigger-bed`, `${BEDS}/cart`, MAIL, `${MAIL}/products/same-day-package-delivery`, `${MAIL}/pages/contact`]) {
    await page.goto(url, { waitUntil: 'networkidle' });
  }
  expect(problems).toEqual([]);
  for (const url of [`${BEDS}/console`, `${MAIL}/login`, '/shop-site/cbb']) expect((await page.request.get(url)).status(), url).toBe(404);
});
