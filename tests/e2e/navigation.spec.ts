/**
 * The installed app has no browser back button (docs/pwa.md), so every detail page must show a
 * way back of its own: a "←" link to where it came from. Checked on the pages managers open
 * from a list: HHMC's work requests, invoices, estimates, contacts, leads and emails, and the
 * console's own detail pages.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const APP = '/console/hhmc/live/app';

/** The first live HHMC row of a table, or null if there is none. */
async function firstId(table: string): Promise<string | null> {
  return asOwner(async (sql) => {
    const rows = await sql`
      select t.id from ${sql(table)} t join businesses b on b.id = t.business_id
      where b.slug = 'hhmc' and t.environment = 'live' and t.archived_at is null
      order by t.created_at desc limit 1`;
    return rows.length > 0 ? String(rows[0].id) : null;
  });
}

async function expectWayBack(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  const back = page.locator('main a[href]').filter({ hasText: /^\s*←/ }).first();
  await expect(back, `${path} needs a "←" link back`).toBeVisible();
  const href = await back.getAttribute('href');
  expect(href, path).toMatch(/^\/console\//);
}

test('every HHMC detail page has a visible way back', async ({ page }) => {
  await loginAs(page, SEED.hhmcAdmin);
  const job = await firstId('hhmc_jobs');
  const invoice = await firstId('hhmc_invoices');
  const estimate = await firstId('hhmc_estimates');
  const lead = await firstId('hhmc_leads');
  const email = await firstId('hhmc_customer_emails');
  const contact = await asOwner(async (sql) => {
    const [row] = await sql`
      select c.id from customers c join businesses b on b.id = c.business_id
      where b.slug = 'hhmc' and c.environment = 'live' and c.archived_at is null
      order by c.created_at desc limit 1`;
    return row ? String(row.id) : null;
  });
  expect(job && invoice && estimate && lead && contact, 'the seed has HHMC records to open').toBeTruthy();

  const pages = [
    `${APP}/jobs/${job}`,
    `${APP}/jobs/new`,
    `${APP}/invoices/${invoice}`,
    `${APP}/invoices/${invoice}/print`,
    `${APP}/estimates/${estimate}/print`,
    `${APP}/contacts/${contact}`,
    `${APP}/leads/${lead}`,
    `${APP}/leads/new`,
    ...(email ? [`${APP}/emails/${email}`] : []),
  ];
  for (const path of pages) await expectWayBack(page, path);

  // The app's own sections stay on screen on every page, as the other way around.
  await page.goto(`${APP}/jobs/${job}`);
  await expect(page.getByRole('navigation', { name: 'App sections' })).toBeVisible();
});

test('the console\'s own detail pages have a way back too', async ({ page }) => {
  await loginAs(page, SEED.superAdmin);
  const user = await asOwner(async (sql) => String((await sql`select id from users order by created_at limit 1`)[0].id));
  const customer = await asOwner(async (sql) => {
    const [row] = await sql`
      select c.id from customers c join businesses b on b.id = c.business_id
      where b.slug = 'brss' and c.environment = 'live' and c.archived_at is null limit 1`;
    return String(row.id);
  });
  for (const path of [
    `/console/platform/users/${user}`,
    '/console/platform/imports/new',
    '/console/brss/live/data/core.customer',
    `/console/brss/live/data/core.customer/${customer}`,
  ])
    await expectWayBack(page, path);
});
