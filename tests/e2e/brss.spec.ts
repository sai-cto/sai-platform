/**
 * BRSS end to end (live mode, seeded demo data): a manager creates and books orders and puts the
 * crew on the visit, the crew works it on a phone in their own app (/field/brss), fees and
 * shipping rules apply, and crew see only the visits they are on and cannot reach manager pages
 * or exports. Screenshots of every main screen go to docs/screenshots/brss/.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, asOwner, loginAs, tabLabels } from './helpers';

const APP = '/console/brss/live/app';
const FIELD = '/field/brss';

/** Crew sign in on their own app's sign-in page and land in it (not the console). */
async function loginAsCrew(page: Page, email: string): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`${FIELD}/sign-in`);
  await expect(page.getByRole('heading', { name: 'Crew sign-in' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(email.replace(/\./g, '\\.')) }).click();
  await expect(page).toHaveURL(new RegExp(`${FIELD}$`), { timeout: 30_000 });
}

/** A manager puts these people on the appointment open on the page. */
async function putOnCrew(page: Page, names: string[]) {
  const choices = page.getByTestId('crew-choices');
  for (const name of names) await choices.getByLabel(name).check();
  await page.getByRole('button', { name: 'Save crew' }).click();
  await expect(page.getByTestId('crew-names')).toContainText(names[0]!);
}
const SHOTS = 'docs/screenshots/brss';

function nyDay(offset = 0): string {
  const now = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

async function confirm(page: Page, trigger: string | RegExp, label: string | RegExp) {
  await page.getByRole('button', { name: trigger }).first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: label }).click();
}

/** A new storage (or other) order for a new customer; returns the order page URL. */
async function newOrder(page: Page, opts: { last: string; types: string[]; term?: string; zip?: string; supplies?: number; supply?: RegExp; app?: string }) {
  await page.goto(`${opts.app ?? APP}/orders/new`);
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Create order' }) });
  await form.getByLabel('First name').fill('Testy');
  await form.getByLabel('Last name').fill(opts.last);
  await form.getByLabel('Email').fill(`${opts.last.toLowerCase()}@example.com`);
  for (const t of opts.types) await page.getByTestId(`type-${t}`).check();
  if (opts.term) await page.getByTestId('storage-term').selectOption(opts.term);
  if (opts.zip) {
    await page.getByText('Ship to Home address').click();
    await page.getByTestId('ship-zip').fill(opts.zip);
  }
  if (opts.supplies != null) {
    await page.getByText('Supplies (supplies orders only)').click();
    await page.getByLabel(opts.supply ?? /Bubble Wrap/).fill(String(opts.supplies));
  }
  await page.getByRole('button', { name: 'Create order' }).click();
}

async function book(page: Page, type: string, day: string, override = true) {
  await page.getByTestId('book-appointment').click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByTestId('ap-type').selectOption(type);
  await dialog.getByTestId('ap-day').fill(day);
  await dialog.getByTestId('ap-region').selectOption('North Campus');
  await dialog.getByTestId('ap-building').selectOption('Risley');
  if (override) await dialog.getByTestId('ap-override').check();
  await dialog.getByRole('button', { name: 'Book' }).click();
}

test.describe.configure({ mode: 'serial' });

// The first pages after the test server starts are compiled on demand: warm them up so the
// first sign-in does not run out of time.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(420_000);
  const page = await browser.newPage();
  await page.goto('/login', { timeout: 180_000 });
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: /brss\.admin@sai\.example/ }).click();
  await page.waitForURL(/\/console/, { timeout: 180_000 });
  for (const path of ['', '/orders/new', '/visits/00000000-0000-0000-0000-000000000000']) await page.goto(`${APP}${path}`, { timeout: 180_000 });
  await page.close();
});

test('manager creates a storage order, books a pickup; crew process it; delivery after pickup; Delivered', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await newOrder(page, { last: 'Storer', types: ['storage'], term: '4' });
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  const orderUrl = page.url();
  await expect(page.getByRole('heading', { name: /^Order \d{8}$/ })).toBeVisible();

  // Pickup today: inside the minimum notice, so only "Book anyway" lets the manager book it.
  await page.getByTestId('book-appointment').click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByTestId('ap-day').fill(nyDay());
  await dialog.getByTestId('ap-region').selectOption('North Campus');
  await dialog.getByTestId('ap-building').selectOption('Risley');
  await dialog.getByRole('button', { name: 'Book' }).click();
  await expect(dialog.getByRole('alert')).toContainText(/notice|earliest|days/i);
  await dialog.getByTestId('ap-override').check();
  await dialog.getByRole('button', { name: 'Book' }).click();
  await expect(page.getByTestId('order-timeline')).toContainText('Pickup');

  // A delivery before the pickup is refused.
  await page.reload();
  await book(page, 'delivery', nyDay(-3));
  await expect(page.locator('dialog[open]').getByRole('alert')).toContainText(/pickup/i);
  await page.reload();

  // The manager puts the crew member on the pickup.
  await page.getByTestId('order-timeline').locator('li').filter({ hasText: 'Pickup' }).getByRole('link', { name: 'Open' }).click();
  await putOnCrew(page, ['Shay BRSS-Staff']);

  // ---- the crew, on a phone, in their own app ----
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAsCrew(page, SEED.brssStaff);
  await expect(page.getByTestId('visit-list')).toBeVisible();
  await page.getByTestId('visit-card').filter({ hasText: 'Risley' }).filter({ hasText: 'Pickup' }).last().click();
  await expect(page).toHaveURL(new RegExp(`${FIELD}/visits/`));
  await expect(page.getByTestId('crew-visit')).toBeVisible();

  // Add two identical boxes.
  await page.getByTestId('item-weight').fill('20');
  await page.getByTestId('item-length').fill('12');
  await page.getByTestId('item-width').fill('12');
  await page.getByTestId('item-height').fill('12');
  await page.getByTestId('item-quantity').fill('2');
  await page.getByRole('button', { name: 'Add items' }).click();
  await expect(page.getByTestId('visit-items').locator('li')).toHaveCount(2);

  // Payment is refused until the packing question is answered.
  // Live data: cards are Test mode only, so the crew record a payment taken another way.
  await expect(page.getByTestId('card-payments-off')).toContainText('Test mode only');
  await page.getByTestId('pay-method').selectOption('cash');
  await page.getByRole('button', { name: 'Record payment and complete' }).click();
  await expect(page.getByTestId('step-finish').getByRole('alert')).toContainText('packing question');
  await page.getByTestId('packing-no').check();
  await page.getByRole('button', { name: 'Save answer' }).click();
  await expect(page.getByTestId('step-packing')).toContainText('Answered: No');

  // Locations.
  const locations = page.getByTestId('step-locations');
  await locations.getByLabel('Warehouse', { exact: true }).selectOption('Mecklenburg');
  await locations.getByLabel('Section', { exact: true }).selectOption('Boxes');
  await locations.getByLabel('Row', { exact: true }).selectOption('C');
  await locations.getByLabel('Pallet', { exact: true }).fill('7');
  await locations.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByTestId('visit-items')).toContainText('Mecklenburg');

  // Charges: two storage lines and tax.
  await expect(page.getByTestId('due-lines').locator('tbody tr')).toHaveCount(2);
  const due = await page.getByTestId('due-total').innerText();
  expect(due).toMatch(/\$\d/);
  await page.screenshot({ path: `${SHOTS}/crew-visit-pickup-390.png`, fullPage: true });

  // Record payment; a double tap records once.
  await page.getByTestId('pay-method').selectOption('cash');
  const pay = page.getByRole('button', { name: 'Record payment and complete' });
  await pay.dblclick();
  await expect(page.getByTestId('visit-locked')).toBeVisible();
  await expect(page.getByTestId('nothing-due')).toBeVisible();

  // ---- back to the manager: one payment, storage started, schedule the delivery ----
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAs(page, SEED.brssAdmin);
  await page.goto(orderUrl);
  await expect(page.getByTestId('order-payments').locator('tr')).toHaveCount(1);
  await expect(page.getByTestId('order-balance')).toHaveText('$0.00');
  await expect(page.getByText('Storage starts', { exact: true }).locator('..')).toContainText(/\d{4}/);
  await book(page, 'delivery', nyDay(1));
  await expect(page.getByTestId('order-timeline')).toContainText('Delivery');
  await page.screenshot({ path: `${SHOTS}/manager-order-1440.png`, fullPage: true });

  // The manager opens the delivery in the crew view and marks it Delivered.
  await page.getByTestId('order-timeline').locator('li').filter({ hasText: 'Delivery' }).getByRole('link', { name: 'Crew view' }).click();
  await expect(page.getByTestId('crew-visit')).toBeVisible();
  await confirm(page, /^Delivered$/, /^Delivered$/);
  await expect(page.getByTestId('visit-locked')).toBeVisible();
  await page.goto(orderUrl);
  await expect(page.getByText('Delivered', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('order-history')).toBeVisible();
});

test('reschedule and cancel inside 48 hours add the late fees', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await newOrder(page, { last: 'Latefee', types: ['storage'], term: '4' });
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  const orderUrl = page.url();
  await book(page, 'pickup', nyDay(1));
  await page.getByTestId('order-timeline').getByRole('link', { name: 'Open' }).first().click();
  await expect(page.getByTestId('appointment-page')).toBeVisible();

  await page.getByTestId('reschedule').click();
  let dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText(/late change/i);
  // Same day, last window: the cancel below is then always inside 48 hours, whatever the time
  // of day the test runs (a day later at the same window was 55+ hours away just after midnight).
  await dialog.getByTestId('rs-day').fill(nyDay(1));
  await dialog.locator('#rs-window').selectOption('5 PM - 7 PM');
  await dialog.getByLabel(/Book anyway/).check();
  await dialog.getByRole('button', { name: 'Move' }).click();
  // Saved: the dialog closes (it stays open with the reason when refused).
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.reload();
  await page.getByTestId('cancel-appointment').click();
  dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Cancel appointment' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('appointment-page')).toContainText('Cancelled');

  await page.goto(orderUrl);
  const lines = page.getByTestId('order-lines');
  await expect(lines).toContainText('$25.00');
  await expect(lines).toContainText('$65.00');
});

test('a Ship to Home order gets its zone from the zip and a non-zero shipping price', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await newOrder(page, { last: 'Shipper', types: ['ship_to_home'], zip: '10001' });
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.getByText('FedEx zone', { exact: true }).locator('..')).toContainText('2');
  await book(page, 'pickup', nyDay());
  await page.getByTestId('order-timeline').getByRole('link', { name: 'Crew view' }).first().click();
  await page.getByTestId('item-weight').fill('30');
  await page.getByTestId('item-length').fill('18');
  await page.getByTestId('item-width').fill('18');
  await page.getByTestId('item-height').fill('16');
  await page.getByRole('button', { name: 'Add items' }).click();
  await expect(page.getByTestId('due-lines')).toContainText('Ship to Home, zone 2');
  const total = await page.getByTestId('due-total').innerText();
  expect(Number(total.replace(/[^0-9.]/g, ''))).toBeGreaterThan(0);
});

test('a supplies order must reach the $20 minimum (with the $15 delivery fee)', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  // Nothing chosen: refused.
  await newOrder(page, { last: 'Supplier', types: ['supplies'], supplies: 0 });
  await expect(page.locator('form [role="alert"]')).toBeVisible();
  // One $3 tape + $15 delivery = $18: under the minimum.
  await newOrder(page, { last: 'Supplier', types: ['supplies'], supplies: 1, supply: /Tape/ });
  await expect(page.locator('form [role="alert"]')).toContainText(/\$20/);
  // One $7.69 bubble wrap + $15 delivery = $22.69: accepted.
  await newOrder(page, { last: 'Supplier', types: ['supplies'], supplies: 1 });
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  const lines = page.getByTestId('order-lines');
  await expect(lines).toContainText('Bubble Wrap');
  await expect(lines).toContainText('$7.69');
  await expect(lines).toContainText('$15.00');
});

test('crew see only the visits they are on, in their own app; the console sends them there; manager pages and exports are refused', async ({ page }) => {
  // A visit today that nobody is on (the demo data leaves two).
  const nobodys = await asOwner(async (sql) => (await sql`select a.id from brss_appointments a join businesses b on b.id = a.business_id where b.slug = 'brss' and a.environment = 'live' and a.day = ${nyDay()} and a.crew_user_ids = '{}' and a.status <> 'cancelled' limit 1`)[0]?.id as string);
  expect(nobodys).toBeTruthy();

  await loginAsCrew(page, SEED.brssStaff);
  const nav = page.locator('nav').filter({ hasText: 'My visits' }).first();
  await expect(nav).toContainText('Find item');
  await expect(nav).not.toContainText('Orders');
  await expect(page.getByTestId('visit-card').first()).toBeVisible();
  for (const crew of await page.getByTestId('visit-crew').allInnerTexts()) expect(crew).toContain('Shay BRSS-Staff');
  expect((await page.goto(`${FIELD}/visits/${nobodys}`))?.status()).toBe(404);

  // The console: its home sends crew to their app; every staff-app page is refused.
  await page.goto('/console/brss');
  await expect(page).toHaveURL(new RegExp(`${FIELD}$`));
  await page.goto(APP);
  await expect(page).toHaveURL(new RegExp(`${FIELD}$`));
  for (const path of ['today', `visits/${nobodys}`, 'find-item', 'items', 'orders', 'orders/new', 'settings', 'prices', 'reports', 'performance', 'customers', 'calendar', 'housing', 'outbox', 'outbox/new', 'website-orders']) {
    const res = await page.goto(`${APP}/${path}`);
    expect(res?.status(), path).toBe(404);
  }
  const csv = await page.goto('/console/brss/live/app-export/orders');
  expect(csv?.status()).toBeGreaterThanOrEqual(400);

  // Sign out goes back to the crew sign-in page.
  await page.goto(FIELD);
  await page.getByTestId('field-sign-out').click();
  await expect(page).toHaveURL(new RegExp(`${FIELD}/sign-in$`));
  await page.goto(FIELD);
  await expect(page).toHaveURL(new RegExp(`${FIELD}/sign-in$`));
});

test('a manager sees the crew app as one crew member; crew cannot', async ({ page }) => {
  const [shay] = await asOwner((sql) => sql`select id from users where email = ${SEED.brssStaff}`);
  await loginAs(page, SEED.brssAdmin);
  await page.goto(FIELD);
  await expect(page.getByText('Today: every visit').first()).toBeVisible();
  await page.getByTestId('crew-preview-links').getByRole('link', { name: 'Shay BRSS-Staff' }).click();
  await expect(page).toHaveURL(new RegExp(`${FIELD}/as/${shay.id}$`));
  await expect(page.getByTestId('crew-preview-bar')).toContainText('You are seeing the crew app as Shay BRSS-Staff');
  await expect(page.getByText('Shay BRSS-Staff: visits today').first()).toBeVisible();
  await expect(page.getByTestId('visit-card').first()).toBeVisible();
  for (const crew of await page.getByTestId('visit-crew').allInnerTexts()) expect(crew).toContain('Shay BRSS-Staff');
  await expect(page.getByTestId('coming-visit').first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/manager-sees-crew-app-as-390.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: 'Back to every visit' }).click();
  await expect(page.getByText('Today: every visit').first()).toBeVisible();

  // Crew cannot look at a coworker's app, or open this page at all.
  await loginAsCrew(page, SEED.brssStaff);
  expect((await page.goto(`${FIELD}/as/${shay.id}`))?.status()).toBe(404);
  await page.goto(FIELD);
  await expect(page.getByTestId('visit-card').first()).toBeVisible();
  await expect(page.getByTestId('crew-preview-links')).toHaveCount(0);
});

test('Emails: an automatic email waits; a manager changes it and sends it, to the test inbox only', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await newOrder(page, { last: `Mailer${Date.now().toString(36)}`, types: ['storage'], term: '4' });
  await expect(page.getByTestId('email-customer')).toBeVisible();
  await page.getByRole('link', { name: 'Emails and texts for this order' }).click();
  await expect(page.getByTestId('email-mode')).toContainText('no customer gets an email');
  await expect(page.getByTestId('email-mode')).toContainText('brss.test.inbox@example.com');
  const row = page.getByTestId('outbox-row').filter({ hasText: 'We received your BRSS order' });
  await expect(row).toContainText('Waiting to go');
  await row.getByRole('link').click();
  await page.getByTestId('email-subject').fill('Your order is in (checked by a manager)');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await confirm(page, 'Send now', 'Send now');
  await expect(page.getByRole('button', { name: 'Send again' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your order is in (checked by a manager)' })).toBeVisible();
  await expect(page.getByText('To the test inbox').first()).toBeVisible();
  await expect(page.getByText('brss.test.inbox@example.com (test inbox)')).toBeVisible();

  await page.getByRole('link', { name: 'Open the order' }).click();
  await page.getByTestId('email-customer').click();
  await page.getByTestId('email-subject').fill('About your pickup');
  await page.getByTestId('email-body').fill('Hi,\n\nPlease leave the boxes by the door.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('email-result')).toContainText('Sent.');
  await expect(page.getByRole('heading', { name: 'About your pickup' })).toBeVisible();
});

test('Website orders: the form is off; a manager makes the order and the visit from one sent in', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await page.goto(`${APP}/website-orders`);
  await expect(page.getByTestId('website-orders-state')).toContainText("The website's order form is off");
  await page.getByTestId('website-order-row').filter({ hasText: 'Riley Webform' }).getByRole('link').click();
  await expect(page.getByTestId('website-order')).toContainText('Can you come after 11?');
  await page.screenshot({ path: `${SHOTS}/manager-website-order-1440.png`, fullPage: true });
  await page.getByRole('button', { name: 'Make the order' }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.getByTestId('order-timeline')).toContainText('Pickup');
  await page.goto(`${APP}/website-orders?filter=accepted`);
  await expect(page.getByTestId('website-order-row').filter({ hasText: 'Riley Webform' })).toContainText('Order made');
});

test('one row of sections for the CTO and managers, as in HHMC', async ({ page }) => {
  for (const email of [SEED.superAdmin, SEED.brssAdmin]) {
    await loginAs(page, email);
    await page.goto('/console/brss');
    await expect(page).toHaveURL(/\/console\/brss\/live\/app/);
    expect(await tabLabels(page), email).toEqual(['App']);
    const sections = page.locator('nav').filter({ hasText: 'Calendar' }).first();
    await expect(sections.getByRole('link', { name: 'Data', exact: true })).toBeVisible();
    await expect(sections.getByRole('link', { name: 'Activity log', exact: true })).toBeVisible();
    await page.goto(`${APP}/settings`);
    await expect(page.getByRole('link', { name: 'People and access' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Business settings' })).toBeVisible();
  }
});

test('Performance: revenue by range, by service and by order type, adding up', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await page.goto(APP);
  // Performance is its own section in the one row at the top, not part of Home.
  await page.getByRole('link', { name: 'Performance', exact: true }).first().click();
  await expect(page).toHaveURL(/\/performance/);
  await expect(page.getByTestId('brss-performance')).toBeVisible();
  for (const chart of ['services-columns', 'services-donut', 'collected-columns', 'type', 'referrer', 'visits-columns', 'cards-donut']) await expect(page.getByTestId(chart)).toBeVisible();
  await expect(page.getByTestId('range-this_month')).toHaveAttribute('aria-current', 'page');
  for (const range of ['this_week', 'this_year', 'last_12_months', 'all'] as const) {
    await page.getByTestId(`range-${range}`).click();
    await expect(page.getByTestId(`range-${range}`)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('perf-collected-value')).toHaveText(/^\$/);
  }
  // The service lines, tax, discounts and tips reconcile to "Charged on orders placed".
  await expect(page.getByTestId('services-reconciled')).toHaveText((await page.getByTestId('perf-charged-value').textContent())!);
  await expect(page.getByTestId('service-storage')).toBeVisible();
  // A number opens the orders behind it.
  await page.getByTestId('perf-orders').click();
  await expect(page).toHaveURL(/\/orders/);
  await expect(page.getByTestId('order-row').first()).toBeVisible();
});

test('screenshots of the main screens (1440 and 390)', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  const screens: [string, string][] = [
    ['dashboard', ''],
    ['calendar', 'calendar'],
    ['orders', 'orders'],
    ['new-order', 'orders/new'],
    ['appointments', 'appointments'],
    ['customers', 'customers'],
    ['items', 'items'],
    ['items-missing-location', 'items?missing=1'],
    ['campus-moves', 'moves'],
    ['reports-storage', 'reports?report=storage'],
    ['reports-paid', 'reports?report=paid'],
    ['emails', 'outbox'],
    ['website-orders', 'website-orders'],
    ['email-compose', 'outbox/new'],
    ['issues', 'issues'],
    ['housing-import', 'housing'],
    ['price-list', 'prices'],
    ['settings', 'settings'],
    ['settings-blocked-dates', 'settings?area=blocked'],
    ['performance', 'performance?range=all'],
    ['performance-this-year', 'performance?range=this_year'],
  ];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const [name, path] of screens) {
      await page.goto(`${APP}/${path}`);
      await expect(page.getByTestId('brss-loading')).toHaveCount(0);
      await expect(page.getByTestId('brss-error')).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/manager-${name}-${width}.png`, fullPage: true });
    }
    await page.goto(`${APP}/orders`);
    await page.getByTestId('order-row').first().click();
    await page.screenshot({ path: `${SHOTS}/manager-order-detail-${width}.png`, fullPage: true });
    await page.goto(`${APP}/appointments`);
    await page.getByTestId('appointment-row').first().click();
    await page.screenshot({ path: `${SHOTS}/manager-appointment-${width}.png`, fullPage: true });
  }
  await loginAsCrew(page, SEED.brssStaff);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(FIELD);
    await expect(page.getByTestId('visit-card').first()).toBeVisible();
    await expect(page.getByTestId('coming-visit').first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/crew-today-${width}.png`, fullPage: true });
    await page.getByTestId('visit-card').first().click();
    await expect(page.getByTestId('crew-visit')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/crew-visit-${width}.png`, fullPage: true });
    await page.goto(`${FIELD}/find-item?q=A-9`);
    await page.screenshot({ path: `${SHOTS}/crew-find-item-${width}.png`, fullPage: true });
  }
});

test('the section tabs never scroll sideways: they wrap onto a second row, every tab visible', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${APP}/orders`);
    const nav = page.getByTestId('app-sections');
    await expect(nav).toBeVisible();
    // Nothing hidden off to the side, and the row wraps (it is taller than one row of tabs).
    const box = await nav.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, overflowX: getComputedStyle(el).overflowX, wrap: getComputedStyle(el).flexWrap }));
    expect(box.scroll, `width ${width}`).toBeLessThanOrEqual(box.client);
    expect(box.wrap).toBe('wrap');
    const navBox = await nav.boundingBox();
    for (const link of await nav.getByRole('link').all()) {
      const b = await link.boundingBox();
      expect(b, `width ${width}`).not.toBeNull();
      expect(b!.x + b!.width, `width ${width}: ${await link.innerText()}`).toBeLessThanOrEqual(navBox!.x + navBox!.width + 0.5);
    }
    await expect(nav.getByRole('link', { name: 'Settings', exact: true })).toBeInViewport();
    // The page itself never scrolls sideways either.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `width ${width}`).toBeLessThanOrEqual(0);
  }
});

test('lists keep their filters in one bar, with Clear once a filter is set', async ({ page }) => {
  await loginAs(page, SEED.brssAdmin);
  await page.goto(`${APP}/orders?status=open`);
  await expect(page.getByTestId('clear-filters')).toBeVisible();
  await page.getByTestId('clear-filters').click();
  await expect(page).toHaveURL(new RegExp(`${APP}/orders$`));
  await expect(page.getByTestId('clear-filters')).toHaveCount(0);
});

test('Test mode: the office charges a card (simulator), saves it, charges the saved card, and refunds to it', async ({ page }) => {
  const SANDBOX = '/console/brss/sandbox/app';
  await loginAs(page, SEED.brssAdmin);
  await newOrder(page, { last: 'Carder', types: ['supplies'], supplies: 1, app: SANDBOX });
  await expect(page).toHaveURL(/\/sandbox\/app\/orders\/[0-9a-f-]+$/);
  const orderUrl = page.url();

  // A new card: the customer would type it on Stripe's page; the simulator comes straight back.
  await page.getByTestId('charge-card').click();
  let dialog = page.locator('dialog[open]');
  await expect(dialog.getByTestId('new-card')).toBeChecked();
  await dialog.getByTestId('save-card').check();
  await dialog.getByRole('button', { name: 'Charge card' }).click();
  await expect(page.getByTestId('card-paid')).toContainText('$');
  await page.getByTestId('card-return-back').click();
  await expect(page).toHaveURL(orderUrl);
  await expect(page.getByTestId('order-payments')).toContainText('simulator');
  await expect(page.getByTestId('charge-card')).toHaveCount(0); // nothing left to pay

  // A second charge goes on the saved card with no page in between.
  await page.getByTestId('add-charge').click();
  dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Product or fee').selectOption({ index: 1 });
  await dialog.getByLabel(/Price each/).fill('5');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('charge-card')).toBeVisible();
  await page.getByTestId('charge-card').click();
  dialog = page.locator('dialog[open]');
  await expect(dialog.getByTestId('saved-card')).toBeChecked();
  await dialog.getByRole('button', { name: 'Charge card' }).click();
  await expect(page.getByTestId('charge-card')).toHaveCount(0);

  // A refund goes back to the card.
  await page.locator('[data-testid^="refund-"]').first().click();
  dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('simulator: pretend money');
  await dialog.getByLabel('Amount to refund ($)').fill('1');
  await dialog.getByRole('button', { name: 'Refund to card' }).click();
  await expect(page.getByTestId('order-payments')).toContainText('$1.00');

  // Leave Test mode as it was (fresh fake data), card rows included.
  await page.goto('/console/brss/test-mode');
  await page.getByRole('button', { name: 'Reset sandbox' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reset sandbox' }).click();
  await expect(page.getByText(/Last reset .* by Blake BRSS-Admin/)).toBeVisible();
  await page.goto(orderUrl);
  await expect(page.getByText(/not found/i).first()).toBeVisible();
});
