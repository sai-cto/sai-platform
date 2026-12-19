/**
 * The customer website (bigredboxes.com's copy), from both sides: a made-up customer signs up, books,
 * pays with the pretend card, moves and cancels visits, extends storage and asks for a delivery, and
 * a manager finds all of it in the console's Test mode. The site runs at its own address
 * (brss.localhost) and nothing of the console is there.
 */
import { expect, test, type Page } from '@playwright/test';
import { asOwner, SEED } from './helpers';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const SITE = `http://brss.localhost:${PORT}`;
const OFFICE = '/console/brss/sandbox/app';
const PASSWORD = 'boxes-2027-red';
const ME = { email: `site.customer.${Date.now().toString(36)}@example.com`, first: 'Casey', last: 'Websiteson', phone: '(607) 555-0142' };
const NAME = `${ME.first} ${ME.last}`;

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.use({ baseURL: SITE });

/** mm/dd/yyyy, this many days from now. */
function usDate(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

async function latestEmail(to: string, template: string): Promise<string> {
  return asOwner(async (sql) => (await sql`select body from brss_outbox where to_address = ${to} and template = ${template} order by created_at desc limit 1`)[0].body as string);
}

async function logIn(page: Page, password = PASSWORD) {
  await page.goto('/BRSS_Login');
  await page.getByLabel('Username').fill(ME.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

const next = (page: Page) => page.getByRole('link', { name: 'Save and go to Next step' }).click();
const step = (page: Page, name: string) => expect(page.locator('.order-section.expanded .order-section-title')).toContainText(name);

/** Picks a day in the calendar, as customers do: the date fields cannot be typed in. */
async function typeDate(page: Page, name: string, days: number) {
  const [month, day, year] = usDate(days).split('/').map(Number);
  await page.locator(`[name="${name}"]`).click();
  const calendar = page.locator('#ui-datepicker-div');
  const title = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 15));
  for (let i = 0; i < 3 && (await calendar.locator('.ui-datepicker-title').innerText()).replace(/\s+/g, ' ') !== title; i += 1) await calendar.locator('.ui-datepicker-next').click();
  await calendar.locator('td:not(.ui-datepicker-other-month) a').filter({ hasText: new RegExp(`^${day}$`) }).click();
  await expect(page.locator(`[name="${name}"]`)).toHaveValue(usDate(days));
}

async function fillPlace(page: Page, group: string, days: number) {
  await page.locator(`[name="${group}.region"]`).selectOption('North Campus');
  await page.locator(`[name="${group}.building"]`).selectOption('Risley');
  await page.locator(`[name="${group}.room"]`).fill('214');
  await page.locator(`[name="${group}.phone"]`).fill(ME.phone);
  await typeDate(page, `${group}.date`, days);
}

async function payWithPretendCard(page: Page) {
  await step(page, 'Payment');
  await page.getByLabel('Billing country').fill('United States');
  await page.getByLabel('Billing state').fill('NY');
  await page.getByLabel('Name on Card').fill(NAME);
  await page.locator('[name="payment.terms"]').check();
}

const completeOrder = (page: Page) => page.locator('.order-summary').getByRole('link', { name: 'Complete Order' }).click();

async function newestOrder(type: string): Promise<{ id: string; number: string }> {
  return asOwner(async (sql) => {
    const [row] = await sql`select o.id, o.order_number from brss_orders o join customers c on c.id = o.customer_id where c.email = ${ME.email} and o.types @> ${sql.json([type])} and o.archived_at is null order by o.created_at desc limit 1`;
    return { id: row.id as string, number: row.order_number as string };
  });
}

/** Nothing is wider than the screen on common phones: text is a few pixels wider on some devices than on others. */
async function expectToFitPhones(page: Page, name: string) {
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} is wider than a ${width}px screen`).toBeLessThanOrEqual(1);
  }
}

test('every public page opens, its links work and nothing is wider than a phone', async ({ page, request }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
  const seen = new Set<string>();
  const queue = ['/BRSS_Home'];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const response = await page.goto(path);
    expect(response?.status(), path).toBeLessThan(400);
    await expectToFitPhones(page, path);
    const { links, images } = await page.evaluate(() => ({
      links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!).filter((h) => h.startsWith('/')),
      images: [...document.querySelectorAll('img')].map((i) => i.getAttribute('src')!).filter((s) => s.startsWith('/')),
    }));
    queue.push(...links.map((h) => h.split('#')[0]).filter((h) => h && h !== '/logout' && !seen.has(h)));
    for (const src of new Set(images)) expect((await request.get(`${SITE}${src}`)).status(), src).toBe(200);
  }
  expect(seen.size).toBeGreaterThan(12);
  expect(problems).toEqual([]);
});

test('the site and the console are never on each other’s address', async ({ request }) => {
  const console_ = `http://localhost:${PORT}`;
  expect((await request.get(`${SITE}/console`)).status()).toBe(404);
  expect((await request.get(`${SITE}/api/health`)).status()).toBe(404);
  expect((await request.get(`${console_}/site/BRSS_Home`)).status()).toBe(404);
  const missing = await request.get(`${SITE}/NoSuchPage`);
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain('We can&#39;t find that page'.replace('&#39;', "'"));
  // A form sent from another website is refused.
  expect((await request.post(`${SITE}/BRSS_Login`, { form: { username: 'a@example.com', password: 'x' }, headers: { Origin: 'https://evil.example' } })).status()).toBe(403);
});

test('the storage calculator prices items from the console’s price list', async ({ page }) => {
  await page.goto('/BRSS_Pricing');
  const calculator = page.locator('.s26-calc');
  await calculator.scrollIntoViewIfNeeded();
  await calculator.getByRole('button', { name: /add.*small box|more.*small box|\+/i }).first().click();
  await expect(calculator).toContainText('$39.00'); // Small Red Box: $9.75 a month for 4 months
  await expect(calculator).toContainText('$42.12'); // plus 8% tax
});

test('a new customer signs up with the emailed code', async ({ page }) => {
  await page.goto('/BRSS_SelfRegistration');
  await page.getByLabel('Enter your email').fill(ME.email);
  await page.getByRole('link', { name: 'Request Confirmation Code' }).click();
  await expect(page.locator('[data-region]')).toContainText('We sent a confirmation code to your email address.');
  const code = /\n(\d{8})\n/.exec(await latestEmail(ME.email, 'Website: confirmation code'))![1];
  const fill = async (confirmation: string) => {
    await page.getByLabel('Confirmation Code').fill(confirmation);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm Password').fill(PASSWORD);
    await page.getByLabel('First Name').fill(ME.first);
    await page.getByLabel('Last Name').fill(ME.last);
    await page.getByLabel('Gender').selectOption('Prefer Not to Say');
    await page.getByLabel('Phone').fill(ME.phone);
    await page.getByLabel('College').selectOption('Engineering');
    await page.getByLabel('Cornell Affiliation').selectOption('Undergrad');
    await page.getByLabel('Class Year').selectOption('2028');
  };
  await fill('00000000');
  await page.getByRole('link', { name: 'Complete Registration' }).click();
  await expect(page.locator('[data-region]')).toContainText('Confirmation code is incorrect.');
  await expect(page.getByLabel('First Name')).toHaveValue(ME.first); // nothing typed is lost
  await page.getByLabel('Confirmation Code').fill(code);
  await page.getByRole('link', { name: 'Complete Registration' }).click();
  await expect(page).toHaveURL(/BRSS_OrdersDashboard\?welcome=1/);
  await expect(page.getByText(`Thanks for signing up, ${ME.first}!`)).toBeVisible();
  await page.getByRole('link', { name: 'Log out' }).click();
  await page.goto('/BRSS_OrdersDashboard');
  await expect(page).toHaveURL(/BRSS_Login\?startURL=%2FBRSS_OrdersDashboard/);
});

test('books storage with supplies, insurance and the pretend card', async ({ page }) => {
  await page.goto('/BRSS_CreateComplexOrder');
  await page.getByLabel('Username').fill(ME.email);
  await page.getByLabel('Password').fill('wrong-password-1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toContainText('Your login attempt has failed.');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/BRSS_CreateComplexOrder/); // back where they were going

  await page.getByLabel('Store my things').check();
  await page.getByRole('link', { name: 'Continue' }).click();
  await step(page, 'Pick Up Info');
  await next(page);
  await expect(page.locator('.errorMsg').first()).toContainText('You must enter a value');
  await page.locator('[name="person.name"]').fill(NAME);
  await page.locator('[name="person.cornell"]').selectOption('No');
  await fillPlace(page, 'pick', 9);
  await page.locator('[name="pick.email"]').fill(ME.email);
  await page.locator('[name="pick.boxes"]').selectOption('3');
  await page.locator('[name="pick.nonBoxed"]').selectOption('1');
  await next(page);
  await step(page, 'Storage Term');
  await page.getByLabel('Storage Term In Months').selectOption('4');
  await next(page);
  await expect(page.locator('#orderSummary')).toContainText('Estimated storage cost (charged at pickup)');
  await step(page, 'Supply');
  await page.getByLabel('How many: Large Box (Supplies)').fill('2');
  await typeDate(page, 'supply.date', 8);
  await page.locator('[name="supply.time"]').selectOption('9 AM - 11 AM');
  await next(page);
  await step(page, 'Packing');
  await next(page);
  await page.locator('[name="insurance"]').selectOption({ index: 1 });
  await expect(page.locator('#orderSummary')).toContainText('Extra insurance');
  await completeOrder(page);
  await expect(page.locator('.page-messages')).toContainText('You must accept the payment terms.');
  await payWithPretendCard(page);
  await completeOrder(page);
  await expect(page).toHaveURL(/BRSS_CompleteComplexOrder\?orderType=1/);
  await expect(page.getByText('Your storage order was received!')).toBeVisible();

  await page.getByRole('link', { name: 'My orders' }).first().click();
  await expect(page.locator('table.data-table tbody tr')).toHaveCount(2); // storage, and its supplies
});

test('a manager sees the booking and what was paid', async ({ page }) => {
  const { id, number } = await newestOrder('storage');
  const supplies = await newestOrder('supplies');
  await page.goto(`http://localhost:${PORT}/login`);
  await page.getByRole('button', { name: new RegExp(SEED.brssAdmin.replace(/\./g, '\\.')) }).click();
  await expect(page).toHaveURL(/\/console/, { timeout: 30_000 });
  await page.goto(`http://localhost:${PORT}${OFFICE}/orders/${id}`);
  const main = page.getByRole('main');
  await expect(main).toContainText(number);
  await expect(main).toContainText(NAME);
  await expect(main).toContainText('Placed online');
  await expect(main).toContainText('Risley');
  await page.goto(`http://localhost:${PORT}${OFFICE}/orders/${supplies.id}`);
  await expect(main).toContainText('$27.00'); // 2 boxes and delivery ($25), plus 8% tax
});

test('books shipping, supplies and packing with the saved card', async ({ page }) => {
  await logIn(page);
  await page.goto('/BRSS_CreateComplexOrder');
  await page.getByLabel('Ship my things').check();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.locator('[name="person.name"]').fill(NAME);
  await page.locator('[name="person.cornell"]').selectOption('No');
  await fillPlace(page, 'pick', 12);
  await page.locator('[name="pick.email"]').fill(ME.email);
  await next(page);
  await step(page, 'Ship');
  await page.locator('[name="ship.address1"]').fill('1 Sample Street');
  await page.locator('[name="ship.state"]').selectOption('New York');
  await page.locator('[name="ship.city"]').fill('New York');
  await page.locator('[name="ship.zip"]').fill('10011');
  await page.locator('[name="ship.phone"]').fill(ME.phone);
  await next(page);
  await next(page);
  await next(page);
  await page.getByLabel('Pay with').selectOption({ index: 1 });
  await expect(page.getByLabel('Name on Card')).toBeHidden();
  await page.locator('[name="payment.terms"]').check();
  await completeOrder(page);
  await expect(page.getByText('Your shipping order was received!')).toBeVisible();

  await page.goto('/BRSS_CreateSupplyOrder');
  await completeOrder(page);
  await expect(page.locator('.page-messages')).toContainText('You must select at least 1 product.');
  await page.getByLabel('How many: Tape (Supplies)').fill('1');
  await next(page);
  await expect(page.locator('.page-messages')).toContainText('$20 minimum');
  await page.getByLabel('How many: Tape (Supplies)').fill('3');
  await next(page);
  await fillPlace(page, 'visit', 10);
  await next(page);
  await page.getByLabel('Pay with').selectOption({ index: 1 });
  await page.locator('[name="payment.terms"]').check();
  await completeOrder(page);
  await expect(page.getByText('Payment for the supply order was completed.').first()).toBeVisible();

  await page.goto('/BRSS_CreatePackingOrder');
  await fillPlace(page, 'visit', 11);
  await next(page);
  await page.getByLabel('Estimated Number of Hours').fill('3');
  await next(page);
  await page.getByLabel('Pay with').selectOption({ index: 1 });
  await page.locator('[name="payment.terms"]').check();
  await completeOrder(page);
  await expect(page.getByText('Card authorization for the packing order was completed.').first()).toBeVisible();
});

test('a date clicked before the blocked days have arrived still opens the calendar', async ({ page }) => {
  const order = await newestOrder('storage');
  await logIn(page);
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await page.route('**/BRSS_Dates', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/BRSS_OrderDetails?id=${order.id}`);
  await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
  await page.locator('[name="visit.date"]').click();
  await expect(page.locator('#ui-datepicker-div')).toBeHidden();
  arrive();
  await expect(page.locator('#ui-datepicker-div .ui-datepicker-title')).toBeVisible();
});

test('moves a pickup for free, pays the late fee inside 48 hours, and cancels', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  const order = await newestOrder('storage');
  await logIn(page);
  await page.goto(`/BRSS_OrderDetails?id=${order.id}`);
  await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Pickup appointment' })).toBeVisible();
  await typeDate(page, 'visit.date', 14);
  await page.getByRole('link', { name: 'Save new time' }).click();
  await expect(page.getByText('Your appointment has been moved to').first()).toBeVisible();

  // Now it is tomorrow: the $25 fee plus 8% tax goes on the saved card first.
  await asOwner((sql) => sql`update brss_appointments set day = (now() at time zone 'America/New_York')::date + 1, time_window = '5 PM - 7 PM' where order_id = ${order.id}`);
  await page.goto(`/BRSS_OrderDetails?id=${order.id}`);
  await expect(page.getByRole('link', { name: 'Cancel Order' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
  await expect(page.getByText('moving it now costs')).toContainText('$27.00');
  await typeDate(page, 'visit.date', 15);
  await page.getByRole('link', { name: 'Pay the fee and reschedule' }).click();
  await expect(page.getByText('A $27.00 late fee was charged to your card.').first()).toBeVisible();

  await page.goto(`/BRSS_OrderDetails?id=${order.id}`);
  await expect(page.getByText('What you paid for').first()).toBeVisible();
  await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
  await page.getByRole('link', { name: 'Cancel this appointment instead' }).click();
  await expect(page.getByText('There is no charge for cancelling now.')).toBeVisible();
  await page.getByRole('link', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText('Your appointment has been cancelled.').first()).toBeVisible();
  await page.goto('/BRSS_OrdersDashboard?all=1');
  await expect(page.locator('tr', { hasText: order.number })).toContainText('Cancelled');
});

test('extends storage, then books the delivery of stored items', async ({ page }) => {
  // One of the made-up orders with items in storage is given to this customer.
  const id = await asOwner(async (sql) => {
    const [me] = await sql`select id from customers where email = ${ME.email}`;
    const [order] = await sql`select o.id from brss_orders o where o.environment = 'sandbox' and o.order_number = '90000009'`;
    await sql`update brss_orders set customer_id = ${me.id} where id = ${order.id}`;
    return order.id as string;
  });
  await logIn(page);
  await page.goto(`/BRSS_OrderDetails?id=${id}`);
  await page.getByRole('link', { name: 'Extend Storage' }).click();
  await page.getByLabel('Storage Term In Months').selectOption('4');
  await next(page);
  await expect(page.getByText('Total New Amount:')).toBeVisible();
  await page.getByLabel('Pay with').selectOption({ index: 1 });
  await page.locator('[name="payment.terms"]').check();
  await page.getByRole('link', { name: 'Complete changes' }).click();
  await expect(page.getByText('Payment for additional months was completed.').first()).toBeVisible();

  await page.getByRole('link', { name: 'Deliver Stored Items' }).click();
  await fillPlace(page, 'visit', 20);
  await page.getByRole('link', { name: 'Complete changes' }).click();
  await expect(page.getByText('"Schedule delivery of stored items" operation completed.').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Extend Storage' })).toHaveCount(0);
});

test('the customer’s own pages fit a phone too', async ({ page }) => {
  const orders = await asOwner((sql) => sql`select o.id, o.types, (select a.id from brss_appointments a where a.order_id = o.id and a.status in ('unconfirmed', 'confirmed') limit 1) as visit from brss_orders o join customers c on c.id = o.customer_id where c.email = ${ME.email}`);
  expect(orders.length).toBeGreaterThan(3);
  await logIn(page);
  await expect(page).toHaveURL(/BRSS_OrdersDashboard/);
  const visits = orders.filter((o) => o.visit).map((o) => `/BRSS_EditAppointment?id=${o.visit}`);
  expect(visits.length).toBeGreaterThan(0);
  const paths = ['/BRSS_OrdersDashboard?all=1', '/BRSS_CreateComplexOrder', '/BRSS_CreateSupplyOrder', '/BRSS_CreatePackingOrder', '/BRSS_UserSettings', ...orders.map((o) => `/BRSS_OrderDetails?id=${o.id}`), ...visits];
  for (const path of paths) {
    expect((await page.goto(path))?.status(), path).toBe(200);
    await expectToFitPhones(page, path);
  }
});

test('sees only their own orders', async ({ page }) => {
  const other = await asOwner(async (sql) => (await sql`select o.id, a.id as visit from brss_orders o join brss_appointments a on a.order_id = o.id where o.environment = 'sandbox' and o.order_number = '90000001'`)[0]);
  await logIn(page);
  await page.goto(`/BRSS_OrderDetails?id=${other.id}`);
  await expect(page.getByText('Order not found')).toBeVisible();
  await page.goto(`/BRSS_EditAppointment?id=${other.visit}`);
  await expect(page.getByText('Appointment not found.')).toBeVisible();
});

test('changes their details and sets a new password from the emailed link', async ({ page }) => {
  await logIn(page);
  await page.goto('/BRSS_UserSettings');
  await page.getByLabel('Phone').fill('(607) 555-0177');
  await page.getByRole('link', { name: 'Save' }).click();
  await expect(page.getByText('Your details have been successfully updated.').first()).toBeVisible();
  await page.goto('/logout');
  await page.goto('/BRSS_ForgotPassword');
  await page.getByLabel('Username').fill(ME.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
  await expect.poll(() => latestEmail(ME.email, 'Website: password link').catch(() => '')).toContain('ChangePassword');
  const link = /(\/ChangePassword\?token=[\w-]+)/.exec(await latestEmail(ME.email, 'Website: password link'))![1];
  await page.goto(link);
  await page.getByLabel('New password', { exact: true }).fill('another-pass-99');
  await page.getByLabel('Verify new password').fill('another-pass-99');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page).toHaveURL(/BRSS_OrdersDashboard/);
  await page.goto(link);
  await expect(page.getByText('This link has been used or has expired.')).toBeVisible();
  await page.goto('/logout');
  await logIn(page);
  await expect(page.getByRole('alert')).toContainText('Your login attempt has failed.');
  await logIn(page, 'another-pass-99');
  await expect(page).toHaveURL(/BRSS_OrdersDashboard/);
});

test('questions and campus move requests reach the managers', async ({ page }) => {
  await page.goto('/BRSS_ContactUs');
  await page.getByLabel('Email').first().fill('visitor@example.com');
  await page.getByLabel('Your name').fill('Vee Visitor');
  await page.getByLabel('Subject').fill('Do you store kayaks?');
  await page.getByLabel('Message').fill('It is 10 feet long.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Thank you, we will be in touch soon')).toBeVisible();

  await page.goto('/BRSS_Services');
  const form = page.locator('#cmrPanel');
  await form.getByLabel('Move date').fill(new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10));
  await form.locator('[name="windowStart"]').selectOption('09:00');
  await form.locator('[name="windowEnd"]').selectOption('12:00');
  for (const side of ['from', 'to']) {
    await form.locator(`[name="${side}Region"]`).selectOption('North Campus');
    await form.locator(`[name="${side}Building"]`).selectOption(side === 'from' ? 'Risley' : 'Balch');
    await form.locator(`[name="${side}Room"]`).fill('101');
  }
  await form.getByLabel('Boxes', { exact: true }).check();
  await form.getByLabel('Your name').fill('Vee Visitor');
  await form.getByLabel('Email').fill('visitor@example.com');
  await form.getByLabel('Phone').fill('(607) 555-0123');
  await form.getByRole('button', { name: 'Request my move' }).click();
  await expect(page.getByText('Thanks, Vee! We got your request')).toBeVisible();

  await page.goto(`http://localhost:${PORT}/login`);
  await page.getByRole('button', { name: new RegExp(SEED.brssAdmin.replace(/\./g, '\\.')) }).click();
  await expect(page).toHaveURL(/\/console/, { timeout: 30_000 });
  await page.goto(`http://localhost:${PORT}${OFFICE}/messages`);
  await page.getByTestId('message-row').filter({ hasText: 'Do you store kayaks?' }).getByRole('link').first().click();
  await expect(page.getByRole('main')).toContainText('It is 10 feet long.');
  await page.goto(`http://localhost:${PORT}${OFFICE}/moves`);
  await expect(page.getByTestId('move-row').filter({ hasText: 'Vee Visitor' })).toContainText('Balch, room 101');
});
