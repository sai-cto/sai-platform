/**
 * Contact search on a phone (375px): a phone typed in another format finds the contact; a search
 * that finds nobody offers "Create new contact", which opens Add lead filled in from the search.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const APP = '/console/hhmc/live/app';

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

async function search(page: Page, q: string) {
  await page.goto(`${APP}/contacts`);
  await page.locator('#c-q').fill(q);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/\/contacts\?q=/);
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
}

test('contact search: any phone format finds the contact; no match → Create new contact, pre-filled', async ({ page }) => {
  // Letters only: a name has no digits (a search with digits in it is a number, not a name).
  const tag = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
  const [seeded] = await asOwner(
    (sql) => sql<{ id: string; phone: string }[]>`
      select c.id, c.phone from customers c join businesses b on b.id = c.business_id
      where b.slug = 'hhmc' and c.environment = 'live' and c.archived_at is null and length(regexp_replace(c.phone, '[^0-9]', '', 'g')) = 10
      order by c.created_at desc limit 1`,
  );
  const d = seeded.phone.replace(/\D/g, '');
  await loginAs(page, SEED.hhmcAdmin);

  // Typed with a country code and other punctuation than stored: still found.
  await search(page, `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)} ${d.slice(6)}`);
  await expect(page.locator(`a[href="${APP}/contacts/${seeded.id}"]`)).toBeVisible();
  await noSidewaysScroll(page);

  // A phone nobody has: Create new contact → Add lead with the phone filled in.
  const phone = `(212) 000 ${String(Date.now()).slice(-4)}`;
  await search(page, phone);
  await expect(page.getByText('No contacts match.')).toBeVisible();
  await noSidewaysScroll(page);
  await page.getByRole('link', { name: 'Create new contact' }).click();
  await expect(page).toHaveURL(/\/leads\/new\?phone=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Add lead' })).toBeVisible();
  await expect(page.getByLabel('Phone')).toHaveValue(phone);
  await expect(page.getByLabel('First name')).toHaveValue('');
  await noSidewaysScroll(page);

  // A name nobody has: first and last name filled in.
  await search(page, `zelda nobody${tag}`);
  await page.getByRole('link', { name: 'Create new contact' }).click();
  await expect(page.getByLabel('First name')).toHaveValue('Zelda');
  await expect(page.getByLabel('Last name')).toHaveValue(`Nobody${tag}`);

  // An email nobody has: the email filled in.
  await search(page, `Nobody.${tag}@Example.com`);
  await page.getByRole('link', { name: 'Create new contact' }).click();
  await expect(page.getByLabel('Email')).toHaveValue(`nobody.${tag}@example.com`);
});

test('new work request: Find a customer by phone, or Create new contact when nobody matches', async ({ page }) => {
  // Letters only: a name has no digits (a search with digits in it is a number, not a name).
  const tag = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(`${APP}/jobs/new`);
  await page.getByLabel('Find a customer').fill(`zelda nobody${tag}`);
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByTestId('no-customer-found')).toBeVisible();
  await noSidewaysScroll(page);
  await page.getByRole('link', { name: 'Create new contact' }).click();
  await expect(page).toHaveURL(/\/leads\/new\?/);
  await expect(page.getByLabel('First name')).toHaveValue('Zelda');
});
