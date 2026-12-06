/**
 * Estimate and invoice emails in a real browser (Test mode). The server's mail channel is the
 * in-memory fake (playwright.config.ts): nothing is ever emailed.
 */
import { expect, test } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const TEST_APP = '/console/hhmc/sandbox/app';

async function openEstimateJob() {
  return asOwner(async (sql) =>
    (
      await sql`select e.id, e.job_id from hhmc_estimates e join businesses b on b.id = e.business_id
        where b.slug = 'hhmc' and e.environment = 'sandbox' and e.status in ('sent', 'viewed') and e.archived_at is null
        and (e.expires_at is null or e.expires_at > now()) order by e.created_at limit 1`
    )[0] as { id: string; job_id: string },
  );
}

test('a manager previews the estimate email, opens the PDF, sends it (Test mode: to the typed address, marked [TEST]) and sees it in the history', async ({ page }) => {
  const { id: estimateId, job_id: jobId } = await openEstimateJob();
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(`${TEST_APP}/jobs/${jobId}`);
  await expect(page.getByRole('heading', { name: 'Emails' })).toBeVisible();
  // The emails are one short list in the side column; the big history table is gone.
  await expect(page.getByRole('heading', { name: 'Email history' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Email estimate to customer' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/email/estimate/${estimateId}$`));
  await expect(page.getByTestId('test-mode-note')).toContainText('[TEST]');
  await expect(page.getByLabel('To')).toHaveValue(/@/);
  await expect(page.getByLabel('Subject')).not.toHaveValue('');
  const link = await page.getByTestId('customer-link').innerText();
  expect(link).toMatch(/\/e\/\d+-[A-Za-z0-9]{10}$/);
  await expect(page.getByLabel('Message')).toHaveValue(/\/e\/\d+-[A-Za-z0-9]{10}/);

  // The estimate PDF opens from the preview.
  const pdfHref = await page.getByTestId('email-attachments').getByRole('link').first().getAttribute('href');
  const pdf = await page.request.get(pdfHref!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');

  // Nothing has been sent by opening the preview.
  const before = await asOwner(async (sql) => (await sql`select count(*)::int as n from hhmc_customer_emails where estimate_id = ${estimateId} and attempt_key not like 'demo-%'`)[0].n as number);

  await page.getByLabel('To').fill('someone.real@example.com');
  await page.getByLabel('Subject').fill('Your estimate (browser test)');
  await page.getByTestId('send-email').click();
  await expect(page.getByRole('alertdialog')).toContainText('To someone.real@example.com');
  await expect(page.getByRole('alertdialog')).toContainText('Test mode');
  await page.getByTestId('confirm-send').click();

  await expect(page).toHaveURL(/\/emails\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('[TEST] Your estimate (browser test)');
  await expect(page.getByTestId('email-to')).toHaveText('someone.real@example.com');
  await expect(page.getByTestId('sent-attachments')).toContainText('.pdf');
  const after = await asOwner(async (sql) => (await sql`select count(*)::int as n from hhmc_customer_emails where estimate_id = ${estimateId} and attempt_key not like 'demo-%'`)[0].n as number);
  expect(after).toBe(before + 1);

  // Resend reopens the preview with the same text.
  await page.getByTestId('resend-email').click();
  await expect(page.getByLabel('Subject')).toHaveValue('[TEST] Your estimate (browser test)');
  await expect(page.getByLabel('To')).toHaveValue('someone.real@example.com');

  // The work request's Emails list: newest first, and a click opens the email as it went out.
  await page.goto(`${TEST_APP}/jobs/${jobId}`);
  const newest = page.getByTestId('job-emails').getByRole('listitem').first();
  await expect(newest).toContainText('[TEST] Your estimate (browser test)');
  await expect(newest).toContainText('Sent');
  await expect(newest).toContainText('someone.real@example.com');
  await newest.getByRole('link', { name: '[TEST] Your estimate (browser test)' }).click();
  await expect(page).toHaveURL(/\/emails\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('email-body')).toBeVisible();
});

test('in Live, a manager can send to the customer (MAIL-1: on unless a manager switches it off)', async ({ page }) => {
  const id = await asOwner(async (sql) =>
    (
      await sql`select e.id from hhmc_estimates e join businesses b on b.id = e.business_id
        where b.slug = 'hhmc' and e.environment = 'live' and e.status in ('sent', 'viewed', 'signed') and e.archived_at is null
        and (e.expires_at is null or e.expires_at > now() or e.signed_at is not null) limit 1`
    )[0].id as string,
  );
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(`/console/hhmc/live/app/email/estimate/${id}`);
  await expect(page.getByTestId('send-blocked')).toHaveCount(0);
  await expect(page.getByTestId('test-mode-note')).toHaveCount(0);
  await expect(page.getByTestId('send-email')).toBeEnabled();
});

test('a confirmed move: the booking confirmation lists its calendar invites and sends them with the email (Test mode)', async ({ page }) => {
  const jobId = await asOwner(async (sql) =>
    (
      await sql`select j.id from hhmc_jobs j join businesses b on b.id = j.business_id
        where b.slug = 'hhmc' and j.environment = 'sandbox' and j.stage = 'booked' and j.archived_at is null
        and exists (select 1 from hhmc_job_days d where d.job_id = j.id) order by j.created_at limit 1`
    )[0].id as string,
  );
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(`${TEST_APP}/jobs/${jobId}`);
  await page.getByTestId('email-booking').click();
  await expect(page).toHaveURL(new RegExp(`/email/booking/${jobId}$`));
  await expect(page.getByTestId('email-invites').getByRole('listitem').first()).toContainText(/AM|PM/);
  await page.getByTestId('send-email').click();
  await expect(page.getByRole('alertdialog')).toContainText('calendar invite');
  await page.getByTestId('confirm-send').click();
  await expect(page).toHaveURL(/\/emails\/[0-9a-f-]{36}$/);
  await page.goto(`${TEST_APP}/jobs/${jobId}`);
  // The invites go to the customer's own address (no test-inbox redirect any more).
  await expect(page.getByTestId('calendar-invites')).toContainText(/Calendar invites sent to \S+@example\.com/);
  await expect(page.getByTestId('calendar-invites')).not.toContainText('test.inbox');
  await expect(page.getByTestId('email-booking')).toHaveText('Resend booking confirmation');
});
