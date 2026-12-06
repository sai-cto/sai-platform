/**
 * "Preview on phone": a manager sees the customer's estimate page in a phone-sized frame. The
 * preview does not count as the customer opening it, and its SIGN / PAY button is off. A customer
 * adding "?preview=1" to their link gets the normal page.
 */
import { expect, test } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const TEST_APP = '/console/hhmc/sandbox/app';

test('a manager previews the estimate page on a phone; nothing is recorded and the button is off', async ({ page, browser }) => {
  const row = await asOwner(async (sql) =>
    (
      await sql`select e.id, e.job_id from hhmc_estimates e join businesses b on b.id = e.business_id
        where b.slug = 'hhmc' and e.environment = 'sandbox' and e.status = 'sent' and e.archived_at is null
        and (e.expires_at is null or e.expires_at > now()) order by e.created_at desc limit 1`
    )[0] as { id: string; job_id: string },
  );
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(`${TEST_APP}/jobs/${row.job_id}`);
  await page.getByTestId('phone-preview').first().click();
  const frame = page.frameLocator('[data-testid="phone-preview-frame"]');
  // Generous: the customer page inside the frame is built on first use by the test server, which
  // took 5.5 to 9 seconds in CI against the default 5.
  await expect(frame.getByTestId('staff-preview')).toBeVisible({ timeout: 30_000 });
  await expect(frame.getByTestId('step-1')).toHaveText(/Please sign/i);
  await expect(frame.getByTestId('sign-and-pay-button')).toBeDisabled();
  await expect(frame.getByTestId('preview-note')).toBeVisible();
  // The iframe is a phone's width.
  expect(await page.getByTestId('phone-preview-frame').evaluate((el) => el.clientWidth)).toBe(390);
  // Opening the preview is not the customer viewing it.
  const status = await asOwner(async (sql) => (await sql`select status from hhmc_estimates where id = ${row.id}`)[0].status as string);
  expect(status).toBe('sent');
  await page.getByTestId('phone-preview-close').click();
  await expect(page.getByTestId('phone-preview-frame')).toHaveCount(0);

  // A customer (no console session) adding ?preview=1 gets the normal page: no preview, button live.
  await page.getByRole('button', { name: 'Copy link' }).first().click();
  const path = new URL(await page.getByLabel('Customer link').first().inputValue()).pathname;
  const customer = await (await browser.newContext()).newPage();
  await customer.goto(`${path}?preview=1`);
  await expect(customer.getByTestId('step-1')).toBeVisible();
  await expect(customer.getByTestId('staff-preview')).toHaveCount(0);
  // Not switched off (aria-disabled only until the customer has filled everything in).
  await expect(customer.getByTestId('sign-and-pay-button')).not.toHaveAttribute('disabled');
  await expect(customer.getByTestId('preview-note')).toHaveCount(0);
});
