/**
 * The Cornellian end to end (live mode, seeded with made-up buyers, ads and pages). A manager finds
 * the business's own tabs, works an order from Today to its page in the book, matches a form answer,
 * works an ad, plans pages, adds a deadline, reads sales and brings in the sheet. Staff see no
 * sales and no imports; the executives see the overview only.
 */
import { expect, test } from '@playwright/test';
import { SEED, loginAs, tabLabels } from './helpers';

const APP = '/console/corn/live/app';
const PHONE = { width: 375, height: 812 };

test('a manager gets the Cornellian’s own tabs, and every one opens', async ({ page }) => {
  await loginAs(page, SEED.cornAdmin);
  await page.goto('/console/corn');
  await expect(page).toHaveURL(/\/console\/corn\/live\/app/);
  // No generic console tab bar.
  expect(await tabLabels(page)).toEqual(['App']);
  const sections = page.getByRole('navigation', { name: 'App sections' });
  await expect(sections.getByRole('link')).toHaveText(['Today', 'Dedications', 'Ads', 'Production', 'Calendar', 'Sales', 'Data', 'Activity log', 'Settings', 'How to test']);
  for (const label of ['Dedications', 'Ads', 'Production', 'Calendar', 'Sales', 'Settings', 'How to test', 'Today']) {
    await sections.getByRole('link', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
  }
  for (const label of ['Data', 'Activity log']) {
    await sections.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(label === 'Data' ? '/data' : '/activity'));
  }
});

test('Today to the book: take an order, move it along, place it on its page', async ({ page }) => {
  await loginAs(page, SEED.cornStaff);
  await page.goto(APP);
  const fresh = page.getByTestId('today-new').getByTestId('today-item').filter({ hasText: '#2003' });
  await fresh.getByRole('button', { name: 'Assign to me' }).click();
  await expect(fresh).toHaveCount(0);
  const ready = page.getByTestId('today-ready').getByTestId('today-item').filter({ hasText: '#2003' });
  await expect(ready).toContainText('Casey CORN-Staff');
  await ready.getByRole('button', { name: 'Start design' }).click();
  await expect(ready).toHaveCount(0);

  await page.goto(`${APP}/dedications?q=2003`);
  await page.getByTestId('dedication-row').getByRole('link', { name: '#2003' }).click();
  await expect(page.getByRole('heading', { name: 'What the buyer sent' })).toBeVisible();
  await expect(page.getByTestId('form-answer').getByRole('link', { name: /Open file 1 in Google Drive/ })).toHaveAttribute('href', /^https:\/\/drive\.google\.com\//);
  await expect(page.getByRole('link', { name: /Open in Shopify/ })).toHaveAttribute('href', 'https://admin.shopify.com/store/qeapm5-gs/orders?query=2003');
  const current = page.getByTestId('step-track').locator('[aria-current=step]');
  await page.getByRole('button', { name: 'Proof sent' }).click();
  await expect(current).toContainText('Proof sent');
  await page.getByRole('button', { name: 'Buyer approved' }).click();
  await expect(current).toContainText('Approved');
  // Placing it needs the page it is on.
  await page.getByLabel('Status').selectOption('placed');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Type the page it is on in the book.')).toBeVisible();
  await page.getByLabel('Next: the page it is on in the book').fill('120');
  await page.getByRole('button', { name: 'Placed on page' }).click();
  await expect(current).toContainText('Placed on page');
  await page.getByLabel('New note').fill('E2E: checked by the family');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('E2E: checked by the family')).toBeVisible();
});

test('filters, a wrong order number matched by hand, and search', async ({ page }) => {
  await loginAs(page, SEED.cornAdmin);
  await page.goto(`${APP}/dedications`);
  await page.getByRole('link', { name: /^Missing form/ }).click();
  await expect(page.getByTestId('dedication-row')).toHaveCount(3);
  await page.getByLabel('Design help').selectOption('yes');
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(page.getByTestId('dedication-row')).toHaveCount(2);
  await page.getByRole('link', { name: 'Clear' }).click();
  await expect(page.getByTestId('dedication-row')).toHaveCount(3);

  await page.goto(APP);
  await page.getByTestId('today-unmatched').getByRole('link', { name: 'Match them' }).click();
  await page.getByLabel('Belongs to').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Match', exact: true }).click();
  await expect(page.getByText('Every form answer has its order')).toBeVisible();

  await page.getByRole('button', { name: /search/i }).first().click();
  await page.keyboard.type('2006');
  await page.getByRole('option', { name: /#2006/ }).or(page.getByRole('link', { name: /#2006/ })).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /#2006/ })).toBeVisible();
});

test('an ad gets its files, and one can be added by hand', async ({ page }) => {
  await loginAs(page, SEED.cornAdmin);
  await page.goto(`${APP}/ads?show=paid`);
  await page.getByTestId('ad-row').filter({ hasText: 'Example Coffee' }).getByRole('button', { name: 'Files received' }).click();
  await expect(page.getByText('No ads match')).toBeVisible();
  await page.getByRole('link', { name: 'Add an ad' }).click();
  await page.getByLabel('Shopify order number').fill('#2901');
  await page.getByLabel('Business in the ad').fill('E2E Florist');
  await page.getByRole('button', { name: 'Add ad' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Florist' })).toBeVisible();
});

test('pages are planned, moved along and shown as a board', async ({ page }) => {
  await loginAs(page, SEED.cornStaff);
  await page.goto(`${APP}/production`);
  await page.getByTestId('add-pages-5').click();
  await page.getByRole('dialog').getByLabel('Pages, one per line').fill('300 Goodbye\n301 Index');
  await page.getByRole('dialog').getByRole('button', { name: 'Add pages' }).click();
  const row = page.getByTestId('page-row').filter({ hasText: 'Goodbye' });
  await row.getByRole('button', { name: 'Start collecting' }).click();
  await expect(row).toContainText('Collecting content');
  await page.getByRole('link', { name: 'By status' }).click();
  await expect(page.getByTestId('production-board').getByRole('region', { name: 'Collecting content' })).toContainText('Goodbye');
});

test('a deadline goes on the calendar and is ticked off', async ({ page }) => {
  await loginAs(page, SEED.cornAdmin);
  await page.goto(`${APP}/calendar`);
  await page.getByTestId('add-deadline').click();
  await page.getByLabel('What is due').fill('E2E: order the cover paper');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  await page.getByLabel('Date', { exact: true }).fill(today);
  await page.getByRole('dialog').getByRole('button', { name: 'Add deadline' }).click();
  const item = page.getByTestId('calendar-item').filter({ hasText: 'E2E: order the cover paper' });
  await item.getByRole('button', { name: 'Mark done' }).click();
  await expect(item).toContainText('Done');
});

test('sales are read-only, and the sheet can be brought in twice', async ({ page }) => {
  await loginAs(page, SEED.cornAdmin);
  await page.goto(`${APP}/sales`);
  await expect(page.getByTestId('sales-dedication')).toBeVisible();
  await expect(page.locator('main form')).toHaveCount(0);
  await page.goto(`${APP}/dedications/update-data`);
  await expect(page.getByTestId('shopify-not-connected')).toBeVisible();
  const csv = 'Order #,Paid date,Buyer name,Buyer email,Product,Size,Design help,Email sent,Form submitted,Reminder sent\n#2950,12/01/2026,Nia Example,nia@example.com,Dedication,Full Page,Yes,12/01/2026,,';
  for (const expected of ['1 new, 0 changed', '0 new, 0 changed, 1 already up to date']) {
    await page.locator('#file-sheet').setInputFiles({ name: 'sheet.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByRole('button', { name: 'Bring it in' }).first().click();
    await expect(page.getByText(expected)).toBeVisible();
  }
  await page.goto(`${APP}/dedications?q=2950`);
  await expect(page.getByTestId('dedication-row')).toContainText('Nia Example');
});

test('staff see no sales and no imports; the executive sees the overview only', async ({ page }) => {
  await loginAs(page, SEED.cornStaff);
  await page.goto(APP);
  await expect(page.getByRole('navigation', { name: 'App sections' }).getByRole('link', { name: 'Sales' })).toHaveCount(0);
  for (const path of ['sales', 'dedications/update-data']) {
    await page.goto(`${APP}/${path}`);
    await expect(page.getByTestId('sales-total')).toHaveCount(0);
    await expect(page.locator('#file-sheet')).toHaveCount(0);
  }
  await loginAs(page, SEED.executive);
  await page.goto('/console/corn');
  await expect(page.getByText('Dedications to finish')).toBeVisible();
  await page.goto('/console/executive');
  await expect(page.getByText('The Cornellian').first()).toBeVisible();
});

test('on a phone every tab fits the screen', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await loginAs(page, SEED.cornAdmin);
  for (const path of ['', 'dedications', 'dedications/unmatched', 'ads', 'ads/new', 'production', 'production?view=board', 'calendar', 'sales', 'dedications/update-data', 'settings', 'how-to-test']) {
    await page.goto(`${APP}/${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
