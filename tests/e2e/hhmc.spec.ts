/**
 * Hired Hands, end to end in a real browser: a lead becomes a job, the quote reproduces ref
 * §4.2 Example A, the customer signs and pays the deposit from their link (no account), staff
 * book, invoice from actual hours, and the customer pays the balance from the invoice link.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const APP = '/console/hhmc/live/app';

async function confirm(page: Page, label: string) {
  await page.getByRole('alertdialog').getByRole('button', { name: label, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
}

test('a move from lead to Completed · paid, with the customer signing and paying from their links', async ({ page, browser }) => {
  const tag = Date.now().toString(36);
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto(APP);
  await expect(page.getByRole('navigation', { name: 'App sections' }).getByRole('link')).toHaveText(['Today', 'Performance', 'Leads', 'Estimates', 'Work Requests', 'Contacts', 'Calendar', 'Invoices', 'Data', 'Activity log', 'Settings', 'How to test']);

  // Lead.
  await page.goto(`${APP}/leads/new`);
  await page.getByLabel('First name').fill('Robin');
  await page.getByLabel('Last name').fill(`Browser${tag}`);
  await page.getByLabel('Email').fill(`robin.${tag}@example.com`);
  await page.getByLabel('Source', { exact: true }).selectOption('Cornellian');
  await page.getByLabel('Move date').fill(new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`Robin Browser${tag}`);
  await expect(page.getByText('No customer has this email or phone yet')).toBeVisible();

  // Convert → the Job page.
  await page.getByRole('button', { name: 'Convert to work request' }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Request', { exact: true }).first()).toBeVisible();

  // Quote: the default 16' truck is there; add 2 Men × 2.5 h. The total updates while typing.
  await page.locator('#ql-item').selectOption({ label: '2 Men · $195.00/hour' });
  await page.locator('#ql-qty').fill('2.5');
  await expect(page.getByTestId('quote-total')).toHaveText('$682.50');
  await page.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByText('Line added.')).toBeVisible();
  // No card fee (FEE-0): the deposit is 20% of the total, whatever the card.
  await expect(page.getByTestId('quote-total')).toHaveText('$682.50');
  await expect(page.getByLabel('Quote totals')).toContainText('$136.50');
  await expect(page.getByLabel('Quote totals')).not.toContainText(/fee/i);

  // Scope of work, under every itemized section; the estimate buttons come after it, at the bottom of the quote (Joe, Dec 2026).
  const scope = page.getByTestId('scope-of-work');
  await scope.getByLabel('Scope of work (optional)').fill(`About 30 boxes, a sofa and a piano.\nThird-floor walk-up at pick-up (${tag}).`);
  await scope.getByRole('button', { name: 'Save scope of work' }).click();
  await expect(page.getByText('Scope of work saved.')).toBeVisible();
  const below = await page.evaluate(() => {
    const top = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().top;
    return top('make-estimate') > top('scope-of-work') && top('scope-of-work') > top('quote-total');
  });
  expect(below).toBe(true);
  await expect(page.getByTestId('make-estimate')).toHaveCount(1);

  // Make the estimate (no email goes out), then copy the customer's link.
  // "Make estimate" asks who is sending it (default: the signed-in manager).
  await page.getByTestId('make-estimate').click();
  const makeDialog = page.getByRole('dialog', { name: 'Make the estimate?' });
  await expect(makeDialog.getByLabel('Sent by')).toBeVisible();
  await makeDialog.getByRole('button', { name: 'Make estimate', exact: true }).click();
  await expect(makeDialog).toBeHidden();
  await expect(page.getByText('Estimate prepared', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Copy link' }).click();
  const link = await page.getByLabel('Customer link').inputValue();
  // Short and branded: "/e/<estimate number>-<10-character code>", nothing personal in it.
  expect(link).toMatch(/\/e\/\d+-[A-Za-z0-9]{10}$/);
  const linkPath = new URL(link).pathname;

  // The customer, with no account.
  const customer = await (await browser.newContext()).newPage();
  await customer.goto(linkPath);
  // One page: the move, the estimate, the full T&C, then sign and pay.
  await expect(customer.getByRole('heading', { name: 'Your move' })).toBeVisible();
  await expect(customer.getByTestId('secure-checkout')).toBeVisible();
  await expect(customer.getByText('$682.50').first()).toBeVisible();
  await expect(customer.getByLabel('Terms and Conditions')).toBeVisible();
  await expect(customer.getByText(/credit card fee/i)).toHaveCount(0);
  await expect(customer.getByText(`Third-floor walk-up at pick-up (${tag}).`, { exact: false })).toBeVisible();
  // Two separate steps: 1 PLEASE SIGN, 2 PLEASE PAY (the pay step waits for the signature).
  await expect(customer.getByTestId('step-1')).toHaveText(/Please sign/i);
  await expect(customer.getByTestId('pay-after-sign')).toContainText('$136.50');
  const signAndPay = customer.getByTestId('sign-and-pay-button');
  await expect(signAndPay).toHaveText('Sign');
  await expect(signAndPay).toHaveAttribute('aria-disabled', 'true');
  // Screenshots of the one-page link on a phone and on a desktop.
  for (const [width, height] of [[375, 812], [1440, 900]] as const) {
    await customer.setViewportSize({ width, height });
    await customer.screenshot({ path: `test-results/one-page-link-${width}.png`, fullPage: true, style: '.sticky { position: static !important; }' });
    // Nothing is wider than the screen.
    expect(await customer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  // A NY move signs once (SIGN-1): one tick box linking the Terms & Conditions, no initials, the typed name.
  await expect(customer.locator('[data-testid^="initials-"]')).toHaveCount(0);
  // No valuation card in the signing and payment part: it is in the estimate paperwork (Joe, Dec 2026).
  await expect(customer.getByTestId('sign-and-pay')).not.toContainText(/per pound|\/lb|Valuation/i);
  await expect(customer.getByTestId('terms-link')).toHaveAttribute('target', '_blank');
  await expect(customer.getByTestId('terms-link')).toHaveAttribute('href', /^https:\/\//);
  await customer.getByTestId('signature-name').fill(`Robin Browser${tag}`);
  // Without the tick the button stays aria-disabled and says what is missing.
  await expect(signAndPay).toHaveAttribute('aria-disabled', 'true');
  await expect(customer.getByTestId('still-needed')).toContainText('tick the box');
  await customer.getByTestId('esign-consent').check();
  await signAndPay.click();
  // Signed: step 2, PLEASE PAY, with the deposit on the button.
  await expect(customer.getByTestId('signed-done')).toContainText(`SIGNED by Robin Browser${tag}`);
  await expect(customer.getByTestId('signed-copy').first()).toBeVisible();
  await expect(customer.getByTestId('sign-and-pay-button')).toHaveText('Pay deposit $136.50');

  // A card payment that is held, or got no answer: "being checked" instead of the payment form.
  await asOwner(async (sql) => sql`
    insert into payments (business_id, environment, amount_cents, status, provider, subject_type, subject_id, idempotency_key, failure_reason)
    select e.business_id, e.environment, e.deposit_cents, 'pending', 'authorizenet', 'hhmc.estimate', e.id, ${`e2e-pending-${tag}`}, 'Held for review.'
    from hhmc_estimates e where e.signature_name = ${`Robin Browser${tag}`}`);
  await customer.reload();
  await expect(customer.getByTestId('payment-pending')).toContainText('Please do not pay again.');
  await expect(customer.getByTestId('sign-and-pay-button')).toHaveCount(0);
  await customer.getByRole('button', { name: 'Check my payment' }).click();
  await expect(customer.getByTestId('payment-pending').getByRole('status')).toContainText('Please do not pay again');
  await page.reload();
  await expect(page.getByTestId('payment-being-checked').first()).toContainText('Do not charge the customer again');
  await asOwner(async (sql) => sql`delete from payments where idempotency_key = ${`e2e-pending-${tag}`}`);
  await customer.reload();
  await expect(customer.getByTestId('sign-and-pay-button')).toHaveText('Pay deposit $136.50');
  // A declined card first: the estimate stays signed and the page asks for another card.
  await customer.getByTestId('mock-card').selectOption('mock_declined');
  await customer.getByTestId('sign-and-pay-button').click();
  await expect(customer.getByTestId('pay-error')).toContainText('declined');
  // Retry straight away, without reloading: a new attempt, not the declined one again.
  await customer.getByTestId('mock-card').selectOption('');
  await customer.getByTestId('sign-and-pay-button').click();
  // After paying: the receipt first, then the date is NOT confirmed yet: a manager does that (BOOK-2).
  await expect(customer.getByTestId('after-payment')).toContainText('Deposit received');
  await expect(customer.getByTestId('booking-outcome')).toHaveAttribute('data-booked', 'false');
  // A tampered link is "not found".
  expect((await customer.request.get(`${linkPath}x`)).status()).toBe(404);

  await expect(customer.getByTestId('receipt')).not.toContainText('credit card fee');

  // Staff: the deposit is paid and the card is on file, but the move waits for a manager (BOOK-2).
  await page.reload();
  await expect(page.getByText('Deposit paid: $136.50')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm move', exact: true }).first().click();
  await confirm(page, 'Confirm');
  await expect(page.getByText('Confirmed', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm move', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('card-on-file').first()).toHaveText('Visa •••• 4242');
  const jobUrl = page.url();
  const jobNumber = (await page.getByRole('heading', { level: 1 }).innerText()).split(' ')[0];

  // It is on the schedule.
  const day = await asOwner(async (sql) => (await sql`select move_date::text as d from hhmc_jobs where job_number = ${jobNumber} and environment = 'live'`)[0].d as string);
  await page.goto(`${APP}/schedule?view=day&date=${day}`);
  await expect(page.getByRole('link', { name: jobNumber }).first()).toBeVisible();

  // After the move: 1 hour actually worked → invoice. Hours and the invoice wait until the day has
  // come, so the test moves the job day to yesterday.
  await asOwner((sql) => sql`update hhmc_job_days set day_date = current_date - 1 where job_id = (select id from hhmc_jobs where job_number = ${jobNumber} and environment = 'live')`);
  await page.goto(jobUrl);
  await page.getByLabel(/Actual hours/).fill('1');
  // The Save of the job-day form (notes and details have their own Save buttons).
  await page.locator('form', { has: page.getByLabel(/Actual hours/) }).getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Create invoice' }).click();
  await expect(page).toHaveURL(/\/app\/invoices\/[0-9a-f-]{36}$/);
  // 2 Men 1 h $195 + truck $195 = $390 − $136.50 deposit = $253.50, the same by any card (FEE-0).
  await expect(page.getByTestId('balance-due')).toHaveText('$253.50');
  // Customers are emailed only from the preview: here the invoice is marked as sent without one.
  await page.getByRole('button', { name: 'Mark as sent (no email)' }).click();
  await confirm(page, 'Mark as sent');
  await expect(page.getByText('Sent', { exact: true }).first()).toBeVisible();

  // The customer pays from the invoice's payment link.
  await page.getByRole('button', { name: 'Copy payment link' }).click();
  const invoicePath = new URL(await page.getByLabel('Customer link').inputValue()).pathname;
  expect(invoicePath).toMatch(/^\/i\/\d+-[A-Za-z0-9]{10}$/);
  await customer.goto(invoicePath);
  await expect(customer.getByTestId('sign-and-pay-button')).toHaveText('Pay $253.50');
  await expect(customer.getByText('Use my card on file: Visa •••• 4242 ($253.50)')).toBeVisible();

  // The manager charges the card on file for the balance: the amount is in the confirm dialog.
  await page.getByRole('button', { name: 'Charge remaining balance' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Charge $253.50 to Visa •••• 4242?');
  await expect(page.getByRole('alertdialog')).not.toContainText(/fee/i);
  await confirm(page, 'Charge $253.50');
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('balance-due')).toHaveText('$0.00');
  await customer.reload();
  await expect(customer.getByText('Paid in full. Thank you!')).toBeVisible();

  // A partial refund, with a reason: the invoice stays paid and shows it.
  await page.getByTestId('payment').first().locator('summary', { hasText: 'Refund' }).click();
  await page.getByLabel(/Amount \(\$, up to/).first().fill('20.00');
  await page.getByLabel('Reason').first().fill('Scratched table');
  await page.getByRole('button', { name: 'Refund', exact: true }).first().click();
  await expect(page.getByTestId('invoice-refunded')).toHaveText('$20.00');
  await expect(page.getByText('Partly refunded').first()).toBeVisible();

  await page.goto(jobUrl);
  await expect(page.getByText('Completed · paid', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Refunded $20.00').first()).toBeVisible();

  // Data › Payment methods: details stay hidden until asked for.
  await page.goto(`${APP}/payment-methods`);
  await expect(page.getByTestId('payment-methods')).toContainText('Visa •••• 4242');
  await expect(page.getByTestId('card-details')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show payment details' }).first().click();
  await expect(page.getByTestId('card-details').first()).toContainText('Payment profile ID');
});

test('staff see what they were granted: no Confirm button or invoice actions without the permission', async ({ page }) => {
  const jobId = await asOwner(async (sql) =>
    (await sql`select j.id from hhmc_jobs j join businesses b on b.id = j.business_id
               join hhmc_estimates e on e.job_id = j.id and e.status = 'signed'
               where b.slug = 'hhmc' and j.environment = 'live' and j.stage = 'estimate_sent' limit 1`)[0].id as string,
  );
  await loginAs(page, 'hhmc.staff@sai.example');
  await page.goto(`${APP}/jobs/${jobId}`);
  await expect(page.getByText('Estimate sent', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm move' })).toHaveCount(0);
  const sections = page.getByRole('navigation', { name: 'App sections' });
  await expect(sections.getByRole('link', { name: 'Leads' })).toBeVisible();
  // Executives get no app at all; another business's admin gets "not found".
  await loginAs(page, SEED.executive);
  expect((await page.request.get(`${APP}/jobs/${jobId}`)).status()).toBe(404);
  await loginAs(page, SEED.brssAdmin);
  expect((await page.request.get(`${APP}/jobs/${jobId}`)).status()).toBe(404);
});

test('test mode has its own jobs; a live job is "not found" there', async ({ page }) => {
  const jobId = await asOwner(async (sql) =>
    (await sql`select j.id from hhmc_jobs j join businesses b on b.id = j.business_id where b.slug = 'hhmc' and j.environment = 'live' limit 1`)[0].id as string,
  );
  await loginAs(page, SEED.hhmcAdmin);
  await page.goto('/console/hhmc/sandbox/app/jobs');
  await expect(page.getByTestId('sandbox-banner')).toBeVisible();
  await expect(page.locator('tbody tr').first()).toBeVisible();
  expect((await page.request.get(`/console/hhmc/sandbox/app/jobs/${jobId}`)).status()).toBe(404);
});

test('managers export the list behind a dashboard number to CSV; staff get no button', async ({ page }) => {
  await loginAs(page, SEED.hhmcAdmin);
  // A phone: the button must fit next to Close.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${APP}/performance?list=requests&range=all`);
  const records = page.locator('#records');
  const button = records.getByTestId('export-dashboard');
  await expect(button).toHaveText('Export CSV');
  const box = (await button.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  const count = Number(((await records.getByText(/\d+ records?$/).first().textContent()) ?? '').match(/([\d,]+) records?$/)![1].replace(/,/g, ''));
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^hhmc-dashboard-requests-live-\d{4}-\d{2}-\d{2}\.csv$/);
  const fs = await import('node:fs/promises');
  const text = await fs.readFile((await download.path())!, 'utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const lines = text.slice(1).trim().split('\r\n');
  expect(lines[0]).toBe('Customer,Record,Move date,Created,Source,Amount,Paid,Balance,Status');
  expect(lines.length - 1).toBe(count);

  // The Leads list has the same button; staff without the permission see none and are refused.
  await page.goto(`${APP}/leads`);
  await expect(page.getByTestId('export-leads')).toBeVisible();
  await loginAs(page, 'hhmc.staff@sai.example');
  await page.goto(`${APP}/leads`);
  await expect(page.getByRole('heading', { name: 'Leads', level: 1 })).toBeVisible();
  await expect(page.getByTestId('export-leads')).toHaveCount(0);
  expect((await page.request.get('/console/hhmc/live/app-export/leads')).status()).toBe(404);
});
