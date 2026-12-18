/**
 * The resident portal from both sides: what a resident does shows up for the managers, and what the
 * managers do shows up for the resident. Made-up people and pretend money (portal/demo.ts).
 */
import { execSync } from 'node:child_process';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_PASSWORD } from '../../src/modules/sare/portal/demo-people';
import { loginAs, SEED } from './helpers';

const OFFICE = '/console/sare/sandbox/app';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.describe.configure({ mode: 'default', timeout: 120_000 });
test.beforeAll(() => {
  execSync('npx tsx scripts/portal-seed.ts', { cwd: path.resolve(__dirname, '..', '..'), stdio: 'inherit' });
});

async function signIn(page: Page, who: string) {
  await page.goto('/resident/sign-in');
  await page.getByRole('button', { name: 'Use a password instead' }).click();
  await page.getByLabel('Email').fill(`${who}.sample@example.com`);
  await page.getByLabel('Password').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/resident$/, { timeout: 30_000 });
}

/** A manager in a browser of their own, beside the resident's. */
async function asOffice(browser: Browser, work: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await loginAs(page, SEED.sareAdmin);
  await work(page);
  await context.close();
}

const confirm = (page: Page, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click();

test('nobody gets in without signing in, and a wrong password says so', async ({ page }) => {
  for (const at of ['', '/payments', '/maintenance', '/documents', '/profile', '/messages']) {
    await page.goto(`/resident${at}`);
    await expect(page).toHaveURL(/\/resident\/sign-in/);
  }
  await page.getByRole('button', { name: 'Use a password instead' }).click();
  await page.getByLabel('Email').fill('maya.sample@example.com');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
});

test('a manager opens the portal from the console as a test resident', async ({ browser }) => {
  await asOffice(browser, async (page) => {
    await page.goto('/console/sare/live/app/portal');
    await page.getByRole('link', { name: 'Try the portal in test mode' }).click();
    await expect(page).toHaveURL(/\/console\/sare\/sandbox\/app\/portal\/access/);
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Open the portal as Maya Sample' }).click();
    const portal = await opened;
    await expect(portal).toHaveURL(/\/resident$/, { timeout: 30_000 });
    await expect(portal.getByText('Balance').first()).toBeVisible();
    await portal.goto('/resident/open/not-a-link');
    await expect(portal).toHaveURL(/\/resident/);
  });
});

test('a bank payment goes from the resident to the managers and back as a receipt', async ({ page, browser }) => {
  await signIn(page, 'maya');
  await page.goto('/resident/payments/pay');
  await page.getByRole('button', { name: /^Pay \$/ }).click();
  await expect(page.getByRole('heading', { name: 'Your payment is on its way' })).toBeVisible({ timeout: 30_000 });
  const number = await page.getByText(/^R-\d+$/).innerText();
  const id = page.url().replace(/\?.*/, '').split('/').pop();
  await page.goto('/resident/payments');
  await expect(page.getByText('Payments on their way')).toBeVisible();

  await asOffice(browser, async (office) => {
    await office.goto(`${OFFICE}/portal/payments?q=${number}`);
    await office.getByRole('link', { name: number }).click();
    await office.getByRole('button', { name: 'The payment clears' }).click();
    await expect(office.getByText('Paid', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

    // The money reaches the pretend bank with a day's payout, and the manager ticks the deposit off.
    await office.goto(`${OFFICE}/portal/payouts`);
    await office.getByRole('button', { name: 'Make a pretend payout' }).click();
    await expect(office.getByText(/is on its way to the pretend bank/)).toBeVisible();
    await office.getByTestId('payout-row').first().getByRole('link').click();
    await expect(office.getByText(/Every line matches a payment in the portal/)).toBeVisible();
    await office.getByRole('button', { name: 'It is at the bank' }).click();
    await expect(office.getByText('At the bank', { exact: true })).toBeVisible();
  });

  await page.goto(`/resident/payments/${id}`);
  await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible();
  const href = await page.getByRole('link', { name: 'Download receipt' }).getAttribute('href');
  const receipt = await page.request.get(href!);
  expect(receipt.headers()['content-type']).toBe('application/pdf');
});

test('a repair with a photo reaches the managers, and their answer reaches the resident', async ({ page, browser }) => {
  await signIn(page, 'maya');
  await page.goto('/resident/maintenance/new');
  await page.getByText('Heating or cooling').click();
  await page.getByLabel('What’s wrong?').fill('The bedroom radiator is cold since Sunday.');
  await page.getByLabel('Add photos or a PDF').setInputFiles({ name: 'radiator.png', mimeType: 'image/png', buffer: PIXEL });
  await page.getByText('Contact me first').click();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('We have your request')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('img', { name: /radiator/ })).toBeVisible();
  const request = page.url().replace(/\?.*/, '');
  const id = request.split('/').pop();

  await asOffice(browser, async (office) => {
    await office.goto(`${OFFICE}/maintenance/${id}`);
    await expect(office.getByText('Contact them first')).toBeVisible();
    const photo = await office.getByRole('img', { name: /radiator/ }).getAttribute('src');
    expect((await office.request.get(photo!)).status()).toBe(200);
    await office.getByLabel('Write to the resident').fill('We can come on Friday at 10.');
    await office.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(office.getByText('We can come on Friday at 10.')).toBeVisible({ timeout: 30_000 });
    await office.getByLabel('Status').selectOption('assigned');
    await office.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(office.getByText('Assigned').first()).toBeVisible();
  });

  await page.goto(request);
  await expect(page.getByText('We can come on Friday at 10.')).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toHaveText('Assigned');
  await page.getByLabel('Write to the office').fill('Friday works.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Friday works.')).toBeVisible();
});

test('a declined card charges nothing, and a saved account can be removed', async ({ page }) => {
  await signIn(page, 'noah');
  await page.goto('/resident/payments/methods/new?next=pay');
  await page.getByText(/Mastercard/).click();
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page).toHaveURL(/\/payments\/pay/, { timeout: 30_000 });
  await page.getByRole('button', { name: /^Pay \$/ }).click();
  await expect(page.getByText(/card was declined/)).toBeVisible({ timeout: 30_000 });
  await page.goto('/resident/payments/methods');
  await page.getByRole('button', { name: 'Remove' }).first().click();
  await confirm(page, 'Remove');
  await expect(page.getByText('No accounts saved yet')).toBeVisible();
});

test('autopay turns off and on', async ({ page }) => {
  await signIn(page, 'leo');
  await page.goto('/resident/payments/autopay');
  await page.getByRole('button', { name: 'Turn off' }).click();
  await confirm(page, 'Turn off');
  await expect(page.getByRole('button', { name: 'Turn on autopay' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Turn on autopay' }).click();
  // Saving ends on the payments page; leaving before then can cancel the save.
  await expect(page).toHaveURL(/\/resident\/payments$/, { timeout: 30_000 });
  await page.goto('/resident/payments/autopay');
  await expect(page.getByText(/^On\. The next payment is/)).toBeVisible();
});

test('news, documents, a charge and a renewal offer from the managers reach the resident', async ({ page, browser }) => {
  await asOffice(browser, async (office) => {
    await office.goto(`${OFFICE}/portal/announcements`);
    await office.getByLabel('Title').fill('Fire alarm test');
    await office.locator('textarea[name="body"]').fill('The alarm will sound for a minute on Friday at 11.');
    await office.getByRole('button', { name: /Publish/ }).click();
    await expect(office.getByRole('table').getByText('Fire alarm test')).toBeVisible({ timeout: 30_000 });
    await office.goto(`${OFFICE}/leases?q=5A`);
    await office.getByRole('link', { name: '5A' }).first().click();
    await office.getByLabel('What for').last().fill('Lost key');
    await office.getByLabel('Amount ($)').last().fill('35.00');
    await office.getByRole('button', { name: 'Add to ledger' }).click();
    await expect(office.getByText(/Lost key/).first()).toBeVisible({ timeout: 30_000 });
  });
  await signIn(page, 'maya');
  await expect(page.getByText('Fire alarm test').first()).toBeVisible();
  await page.goto('/resident/payments');
  await expect(page.getByText(/Lost key/).first()).toBeVisible();
  await page.goto('/resident/documents');
  await page.getByRole('button', { name: 'I’d like to stay' }).click();
  await expect(page.getByText('You told us you’d like to stay')).toBeVisible({ timeout: 30_000 });
});

test('a resident never opens another resident’s pages or files', async ({ page, browser }) => {
  await signIn(page, 'maya');
  await page.goto('/resident/payments');
  const payment = await page.locator('a[href^="/resident/payments/"]').evaluateAll((all) => all.map((a) => a.getAttribute('href')!).find((h) => /[0-9a-f-]{36}$/.test(h)));
  await page.goto('/resident/maintenance');
  const request = await page.locator('a[href^="/resident/maintenance/"]').evaluateAll((all) => all.map((a) => a.getAttribute('href')!).find((h) => /[0-9a-f-]{36}$/.test(h)));
  await page.goto('/resident/documents');
  const files = await page.locator('a[href^="/resident/files/"]').evaluateAll((all) => all.map((a) => a.getAttribute('href')!));
  const own = files.find((h) => h.includes('/statement/'))!;

  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'leo');
  for (const at of [payment!, request!]) {
    await other.goto(at);
    await expect(other.getByRole('heading', { name: /not here|find|found/i })).toBeVisible();
  }
  expect((await other.request.get(own)).status()).toBe(404);
  expect((await other.request.get(`/resident/files/receipt/${payment!.split('/').pop()}`)).status()).toBe(404);
  // Neither a resident's session nor no session opens the console.
  await other.goto('/console');
  await expect(other).toHaveURL(/\/login/);
});

test('profile changes are saved, and signing out ends the session', async ({ page }) => {
  await signIn(page, 'priya');
  await page.goto('/resident/profile');
  await page.getByLabel('Phone', { exact: true }).first().fill('607-555-0111');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByRole('status').first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Phone', { exact: true }).first()).toHaveValue(/555-?\s?0111/);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/sign-in/);
  await page.goto('/resident/profile');
  await expect(page).toHaveURL(/sign-in/);
});
