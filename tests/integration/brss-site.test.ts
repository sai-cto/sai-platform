/**
 * The customer website against the real database, through its own front door (handleSite), as a
 * browser would use it: pages are fetched, the forms' hidden fields are sent back, cookies are kept.
 * Pretend cards only, and nothing is emailed. What is checked:
 *   - accounts: the emailed code, passwords, log-in and its lock, sessions, reset links
 *   - customers brought over from Salesforce (live data) get in through "Forgot your password?"
 *   - bookings: the same rules and prices; a refused card leaves nothing behind; a double click and a
 *     lost answer charge once
 *   - late fees are charged before anything changes; extending, delivering, shipping, giving up items
 *   - nobody reaches somebody else's order, whatever they send
 *   - live data: no card is charged and no customer is emailed until the owner's switches are on
 * Fake people only (example.com).
 */
import Stripe from 'stripe';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError } from '@/core/errors';
import { withScope } from '@/core/db/scope';
import { createRecord, updateRecord } from '@/core/records/records';
import { customerEntity } from '@/core/records/core-entities';
import type { BusinessContext, Environment } from '@/core/tenancy/context';
import { appointmentEntity, articleEntity, blockedDateEntity, orderArticleEntity, orderEntity, orderItemEntity, savedCardEntity } from '@/modules/brss/entities';
import { setStripeForTests } from '@/modules/brss/payments/stripe';
import { P } from '@/modules/brss/permissions';
import { addDays } from '@/modules/brss/rules';
import { brssAppointments, brssMessages, brssMoveRequests, brssOrderItems, brssOrders, brssOutbox, brssPayments, brssSiteAccounts, brssSiteCheckouts, brssSiteCodes, brssSiteSessions } from '@/modules/brss/schema';
import { today } from '@/modules/brss/services/common';
import { fakeMailChannel, setMailChannelForTests } from '@/modules/brss/services/email/channel';
import { createOrder, listOrders } from '@/modules/brss/services/orders';
import { getCustomer } from '@/modules/brss/services/customers';
import { getVisit, visitsOn } from '@/modules/brss/services/crew';
import { myComingVisits, setAppointmentCrew } from '@/modules/brss/services/crew-assignments';
import { catchUpCardAttempts } from '@/modules/brss/services/payments';
import { saveSettings } from '@/modules/brss/services/settings';
import { customerForToken, logIn, requestPasswordReset, requestSignUpCode, siteContext } from '@/modules/brss/site/accounts';
import { settleOpenCheckouts } from '@/modules/brss/site/checkout';
import { handleSite, safeStart } from '@/modules/brss/site/handle';
import { usDay } from '@/modules/brss/site/html';
import { USERS, ctxFor } from './helpers';

const ORIGIN = 'http://site.test';
const ENV = ['CUSTOMER_SITE_URL', 'BRSS_SITE_ENVIRONMENT', 'BRSS_SITE_ANALYTICS', 'BRSS_CARD_PROCESSOR', 'BRSS_STRIPE_SECRET_KEY', 'BRSS_STRIPE_PUBLISHABLE_KEY', 'BRSS_MAIL_CUSTOMERS', 'BRSS_MAIL_TEST_TO', 'BRSS_MAIL_FROM'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let mail = fakeMailChannel();

beforeAll(() => {
  process.env.CUSTOMER_SITE_URL = ORIGIN;
});
beforeEach(() => {
  delete process.env.BRSS_SITE_ENVIRONMENT;
  delete process.env.BRSS_SITE_ANALYTICS;
  delete process.env.BRSS_STRIPE_SECRET_KEY;
  delete process.env.BRSS_STRIPE_PUBLISHABLE_KEY;
  delete process.env.BRSS_MAIL_CUSTOMERS;
  process.env.BRSS_CARD_PROCESSOR = 'simulator';
  process.env.BRSS_MAIL_FROM = 'brss@example.com';
  process.env.BRSS_MAIL_TEST_TO = 'brss.test.inbox@example.com';
  mail = fakeMailChannel();
  setMailChannelForTests(mail);
});
afterAll(() => {
  setMailChannelForTests(undefined);
  setStripeForTests(undefined);
  for (const key of ENV)
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
});

const admin = (environment: Environment = 'sandbox') => ctxFor(USERS.brssAdmin, 'brss', environment);
/** A crew member a manager has let into test mode, where the website's orders land in these tests. */
async function crew(): Promise<BusinessContext> {
  const live = await ctxFor(USERS.brssStaff, 'brss', 'live');
  return { ...live, environment: 'sandbox', permissions: new Set([...live.permissions, 'business.sandbox.use']) };
}
let counter = 0;
const tag = () => `${Date.now().toString(36)}w${(counter += 1)}`;
const unescape = (text: string) => text.replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const words = (html: string) => unescape(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');

type Answered = { html?: string; parts?: Record<string, string>; redirect?: string; card?: { ref: string; kind: string }; key?: string };

/** One browser: its cookie, its address, and the form it has open. */
class Visitor {
  cookie = '';
  ip = `10.0.${Math.floor(Math.random() * 250)}.${(counter += 1) % 250}`;
  form: Record<string, string> = {};
  at = '/';

  private take(html: string) {
    for (const name of ['draft', 'key']) {
      const found = new RegExp(`name="${name}" value="([^"]*)"`).exec(html);
      if (found) this.form[name] = unescape(found[1]);
    }
  }
  private async send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('x-forwarded-for', this.ip);
    if (this.cookie) headers.set('cookie', this.cookie);
    const url = new URL(path, ORIGIN);
    const response = await handleSite(new Request(url, { ...init, headers }), url.pathname.split('/').filter(Boolean));
    const set = response.headers.get('set-cookie');
    if (set) this.cookie = set.includes('Max-Age=0') ? '' : set.split(';')[0];
    return response;
  }
  async get(path: string): Promise<{ status: number; html: string; text: string; location: string | null; headers: Headers }> {
    const response = await this.send(path, {});
    const html = await response.text();
    this.form = {};
    this.at = path;
    this.take(html);
    return { status: response.status, html, text: words(html), location: response.headers.get('location'), headers: response.headers };
  }
  async post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
    return this.send(path, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', ...headers } });
  }
  /** Presses a button of the open customer page: what it says now, and where it goes. */
  async press(action: string, fields: Record<string, string> = {}): Promise<{ answer: Answered; text: string }> {
    const response = await this.post(this.at, { ...this.form, action, ...fields }, { 'x-site-form': '1' });
    expect(response.headers.get('content-type')).toBe('application/json');
    const answer = (await response.json()) as Answered;
    this.take(answer.html ?? '');
    if (answer.key) this.form.key = answer.key;
    return { answer, text: words([answer.html ?? '', ...Object.values(answer.parts ?? {})].join(' ')) };
  }
  /** "Complete Order" with a new card: the card goes to the processor first, then the form comes back. */
  async pay(fields: Record<string, string>): Promise<{ answer: Answered; text: string }> {
    const first = await this.press('complete', fields);
    return first.answer.card ? this.press('place', { ...fields, setup: first.answer.card.ref }) : first;
  }
}

const PASSWORD = 'storage-2027';
const person = { firstName: 'Web', lastName: 'Sample', gender: 'Other', phone: '(607) 555-0110', college: 'CALS', affiliation: 'Grad', classYear: 'N/A' };

async function emailedCode(email: string): Promise<string> {
  const ctx = await admin();
  const [row] = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.toAddress, email), eq(brssOutbox.template, 'Website: confirmation code'))).orderBy(desc(brssOutbox.createdAt)).limit(1));
  return /\n(\d{8})\n/.exec(row.body)![1];
}

async function signedUp(email = `brss.web.${tag()}@example.com`): Promise<{ v: Visitor; email: string; customerId: string }> {
  const v = new Visitor();
  await v.get('/BRSS_SelfRegistration');
  await v.press('code', { email });
  const { answer, text } = await v.press('register', { ...person, email, code: await emailedCode(email), password: PASSWORD, confirmPassword: PASSWORD });
  expect(answer.redirect, text).toBe('/BRSS_OrdersDashboard?welcome=1');
  const [row] = await withScope(await admin(), P.ordersRead, (s) => s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(customers.email, email))));
  return { v, email, customerId: row.id };
}

const ordersOf = async (customerId: string) => withScope(await admin(), P.ordersRead, (s) => s.db.select().from(brssOrders).where(and(s.where(brssOrders, 'include'), eq(brssOrders.customerId, customerId))).orderBy(desc(brssOrders.createdAt)));
const visitsOf = async (orderId: string) => withScope(await admin(), P.ordersRead, (s) => s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, orderId))));
const linesOf = async (orderId: string) => withScope(await admin(), P.ordersRead, (s) => s.db.select().from(brssOrderItems).where(and(s.where(brssOrderItems), eq(brssOrderItems.orderId, orderId))));
const paymentsOf = async (orderId: string) => withScope(await admin(), P.ordersRead, (s) => s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.orderId, orderId))));
const emailsTo = async (email: string) => withScope(await admin(), P.ordersRead, (s) => s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.toAddress, email))));

async function saveCard(customerId: string, methodRef: string, provider: 'simulator' | 'stripe' = 'simulator') {
  return withScope(await admin(), P.paymentsWrite, (s) => createRecord(s, savedCardEntity, { customerId, provider, methodRef: `${methodRef}_${tag()}`, brand: 'Visa', last4: methodRef.includes('decline') ? '0002' : '4242', expMonth: 12, expYear: 2031 }));
}

const place = (group: string, day: string, window = '9 AM - 11 AM') => ({ [`${group}.region`]: 'North Campus', [`${group}.building`]: 'Risley', [`${group}.room`]: '12', [`${group}.phone`]: '(607) 555-0110', [`${group}.date`]: usDay(day), [`${group}.time`]: window });
const newCard = { 'payment.card': 'NEW_CARD_ID', 'payment.name': 'Web Sample', 'payment.country': 'United States', 'payment.state': 'NY', 'payment.terms': '1' };
const payWith = (id: string) => ({ 'payment.card': id, 'payment.terms': '1' });

async function largeBoxId(): Promise<string> {
  const v = await signedUp();
  const { html } = await v.v.get('/BRSS_CreateSupplyOrder');
  const row = html.split('<tr>').find((part) => part.includes('Large Box (Supplies)'))!;
  return /name="supplies\.([0-9a-f-]+)"/.exec(row)![1];
}

/** Fills the storage form up to the payment step. */
async function toPayment(v: Visitor, o: { day?: string; boxes?: number; boxId?: string; email: string }) {
  await v.get('/BRSS_CreateComplexOrder');
  await v.press('start', { choice: 'store' });
  const day = o.day ?? addDays(today(), 9);
  const pick = await v.press('next', { 'person.name': 'Web Sample', 'person.cornell': 'No', ...place('pick', day), 'pick.email': o.email, 'pick.boxes': '2', 'pick.nonBoxed': '1' });
  const term = await v.press('next', { term: '4' });
  await v.press('next', o.boxes && o.boxId ? { [`supplies.${o.boxId}`]: String(o.boxes), 'supply.date': usDay(addDays(today(), 8)), 'supply.time': '9 AM - 11 AM' } : {});
  await v.press('next', {});
  return { pick, term };
}

/** A storage order with two items in the warehouse, its first term paid. */
async function storedOrder(customerId: string, o: { started?: number; unpaid?: boolean } = {}) {
  const ctx = await admin();
  const order = await createOrder(ctx, { customerId, types: ['storage'], storageTermMonths: '4' });
  return withScope(ctx, P.ordersWrite, async (s) => {
    const items = [
      { type: 'standard_box' as const, billableWeight: 40, weightLbs: 40, description: 'Books' },
      { type: 'standard_box' as const, billableWeight: 50, weightLbs: 50, description: 'Clothes' },
    ];
    for (const item of items) {
      const article = await createRecord(s, articleEntity, { articleNumber: `A-${tag()}`, customerId, status: 'stored', ...item });
      await createRecord(s, orderArticleEntity, { orderId: order.id, articleId: article.id });
      const cents = item.billableWeight * 130;
      await createRecord(s, orderItemEntity, { orderId: order.id, articleId: article.id, description: `${article.articleNumber}: first term`, unitPriceCents: cents, totalCents: cents, status: o.unpaid ? 'new' : 'paid', kind: 'storage', automatic: true });
    }
    const day = addDays(today(), o.started ?? -30);
    await createRecord(s, appointmentEntity, { appointmentNumber: `AP-${tag()}`, orderId: order.id, customerId, type: 'pickup', status: 'completed', day, timeWindow: '9 AM - 11 AM' });
    return updateRecord(s, orderEntity, order.id, { status: 'activated', storageEffectiveDate: day, storageExpirationDate: addDays(day, 120) });
  });
}

// ---- the front door ------------------------------------------------------------------------------------

describe('BRSS website: the front door', () => {
  it('only takes forms from its own pages, of a sane size, and never stores pages', async () => {
    const v = new Visitor();
    const home = await v.get('/');
    expect(home.status).toBe(200);
    expect(home.headers.get('cache-control')).toBe('private, no-store');
    expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await v.post('/BRSS_Login', { username: 'a@example.com', password: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await v.post('/BRSS_Login', { username: 'a@example.com', password: 'x' }, { origin: 'null' })).status).toBe(403);
    expect((await v.post('/BRSS_ContactUs', { message: 'x'.repeat(300_000) })).status).toBe(400);
    expect((await v.get('/brss_faq')).text).toContain('FAQ');
    for (const path of ['/constructor', '/__proto__', '/toString', '/BRSS_Home/extra']) expect((await v.get(path)).status).toBe(404);
  });

  it('only ever sends people back to its own pages after logging in', () => {
    expect(safeStart('/BRSS_OrderDetails?id=5')).toBe('/BRSS_OrderDetails?id=5');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)', '/logout', '/BRSS_Login', '', null]) expect(safeStart(bad)).toBe('/BRSS_OrdersDashboard');
  });

  it('stays out of search engines and Google Analytics until it is live and they are switched on', async () => {
    const v = new Visitor();
    process.env.BRSS_SITE_ANALYTICS = 'on';
    const test = await v.get('/BRSS_Home');
    expect(test.html).toContain('noindex');
    expect(test.html).not.toContain('googletagmanager.com/gtag');
    expect((await v.get('/robots.txt')).html).toContain('Disallow: /\n');
    process.env.BRSS_SITE_ENVIRONMENT = 'live';
    const live = await v.get('/BRSS_Home');
    expect(live.html).not.toContain('noindex');
    expect(live.html).toContain('googletagmanager.com/gtag');
    expect((await v.get('/robots.txt')).html).toContain('Allow: /');
    // A password link's secret is in its address: that page is never reported.
    expect((await v.get('/ChangePassword?token=abc')).html).not.toContain('googletagmanager.com/gtag');
  });
});

// ---- accounts ---------------------------------------------------------------------------------------------

describe('BRSS website: accounts', () => {
  it('signs up with the emailed code: checked, limited, and good once', async () => {
    const v = new Visitor();
    const email = `brss.web.${tag()}@example.com`;
    await v.get('/BRSS_SelfRegistration');
    expect((await v.press('code', { email: 'not-an-email' })).text).toContain('Invalid Email Address');
    await v.press('code', { email: email.toUpperCase() });
    const code = await emailedCode(email);
    const form = { ...person, email, code, password: PASSWORD, confirmPassword: PASSWORD };
    expect((await v.press('register', { ...form, password: 'short1', confirmPassword: 'short1' })).text).toContain('at least 8 characters');
    expect((await v.press('register', { ...form, confirmPassword: 'different-1' })).text).toContain('do not match');
    const missing = (await v.press('register', { ...form, firstName: ' ', college: '' })).text;
    for (const field of ['First Name', 'College']) expect(missing).toContain(`${field}: You must enter a value`); // all at once
    // Five wrong codes and the right one no longer works.
    for (let i = 0; i < 5; i += 1) expect((await v.press('register', { ...form, code: '11111111' })).text).toContain('Confirmation code is incorrect.');
    expect((await v.press('register', form)).text).toContain('Confirmation code is incorrect.');
    await v.press('code', { email });
    const done = await v.press('register', { ...form, code: await emailedCode(email) });
    expect(done.answer.redirect).toBe('/BRSS_OrdersDashboard?welcome=1');
    expect(v.cookie).toMatch(/^brss=/);

    // The office has the customer at once; the password is only ever a hash, and nobody can sign up twice.
    const ctx = await admin();
    const [account] = await withScope(ctx, P.customersManage, (s) => s.db.select().from(brssSiteAccounts).where(and(s.where(brssSiteAccounts), eq(brssSiteAccounts.username, email))));
    expect(account.passwordHash).toMatch(/^scrypt\$/);
    const again = new Visitor();
    await again.get('/BRSS_SelfRegistration');
    expect((await again.press('code', { email })).text).toContain('That email is already in use.');
  });

  it('sends at most six codes an hour to one address', async () => {
    const ctx = await siteContext();
    const email = `brss.web.${tag()}@example.com`;
    for (let i = 0; i < 6; i += 1) await requestSignUpCode(ctx, email);
    await expect(requestSignUpCode(ctx, email)).rejects.toThrow(/Too many codes/);
  });

  it('locks a login after ten wrong passwords, and gives nothing away about who has one', async () => {
    const { email } = await signedUp();
    const ctx = await siteContext();
    const wrong = await logIn(ctx, email, 'wrong-1');
    expect(wrong).toEqual(await logIn(ctx, `nobody.${tag()}@example.com`, 'wrong-1'));
    for (let i = 0; i < 9; i += 1) await logIn(ctx, email, 'wrong-1');
    expect(await logIn(ctx, email, PASSWORD)).toMatchObject({ ok: false });
    expect(await logIn(ctx, email, PASSWORD, new Date(Date.now() + 16 * 60_000))).toMatchObject({ ok: true });
  });

  it('ends a session on logging out, after a day unused, and when the password changes', async () => {
    const { v, email } = await signedUp();
    const ctx = await siteContext();
    const token = v.cookie.split('=')[1];
    const [row] = await withScope(ctx, P.customersManage, (s) => s.db.select().from(brssSiteSessions).where(s.where(brssSiteSessions)).orderBy(desc(brssSiteSessions.createdAt)).limit(1));
    expect(row.tokenHash).not.toContain(token);
    expect(await customerForToken(ctx, token)).not.toBeNull();
    expect(await customerForToken(ctx, token, new Date(Date.now() + 25 * 3_600_000))).toBeNull();

    const other = await logIn(ctx, email, PASSWORD);
    await requestPasswordReset(ctx, email);
    const link = /token=([\w-]+)/.exec(mail.sent.at(-1)!.text)![1];
    const fresh = new Visitor();
    expect((await fresh.get(`/ChangePassword?token=${link}`)).text).toContain('Set a new password');
    const weak = await fresh.post('/ChangePassword', { token: link, password: 'onlyletters', confirmPassword: 'onlyletters' });
    expect(await weak.text()).toContain('mix of letters and numbers');
    const changed = await fresh.post('/ChangePassword', { token: link, password: 'new-pass-77', confirmPassword: 'new-pass-77' });
    expect(changed.headers.get('location')).toBe('/BRSS_OrdersDashboard');
    expect(await customerForToken(ctx, token)).toBeNull();
    expect(await customerForToken(ctx, other.ok ? other.token : '')).toBeNull();
    expect((await fresh.get(`/ChangePassword?token=${link}`)).text).toContain('This link has been used or has expired.');
    expect((await fresh.get('/logout')).location).toBe('/BRSS_Home');
    expect((await fresh.get('/BRSS_OrdersDashboard')).location).toBe('/BRSS_Login?startURL=%2FBRSS_OrdersDashboard');
  });

  it('says the same whether or not the username exists when a password is forgotten', async () => {
    const v = new Visitor();
    const nobody = `nobody.${tag()}@example.com`;
    const answer = words(await (await v.post('/BRSS_ForgotPassword', { username: nobody })).text());
    expect(answer).toContain(`If ${nobody} matches an account`);
    expect(mail.sent).toHaveLength(0);
  });

  it('changes details, and the email only with a code sent to the new address', async () => {
    const { v, email, customerId } = await signedUp();
    await v.get('/BRSS_UserSettings');
    expect((await v.press('save', { ...person, phone: '(607) 555-0199', smsMarketing: '1' })).text).toContain('Your details have been successfully updated.');
    const next = `brss.web.${tag()}@example.com`;
    await v.press('code', { email: next });
    expect((await v.press('changeEmail', { email: next, code: '00000000' })).text).toContain('Confirmation code is incorrect.');
    expect((await v.press('changeEmail', { email: next, code: await emailedCode(next) })).text).toContain('Your email has been successfully updated.');
    const [customer] = await withScope(await admin(), P.ordersRead, (s) => s.db.select().from(customers).where(and(s.where(customers), eq(customers.id, customerId))));
    expect(customer).toMatchObject({ email: next, phone: '(607) 555-0199' });
    expect((await emailsTo(email)).map((e) => e.template)).toContain('Website: email changed');
    // The username stays what they signed up with, as on the old site.
    expect(await logIn(await siteContext(), email, PASSWORD)).toMatchObject({ ok: true });
  });

  it('writes what people typed as text, never as markup', async () => {
    const { v } = await signedUp();
    await v.get('/BRSS_UserSettings');
    await v.press('save', { ...person, firstName: '<img src=x onerror=alert(1)>' });
    const { html } = await v.get('/BRSS_OrdersDashboard?welcome=1');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

// ---- people brought over from Salesforce, on live data --------------------------------------------------------

describe('BRSS website: on live data', () => {
  it('lets an existing customer in through “Forgot your password?”, to their own orders only', async () => {
    process.env.BRSS_SITE_ENVIRONMENT = 'live';
    const ctx = await admin('live');
    const email = `Old.Customer.${tag()}@example.com`;
    // As the import leaves them: a customer with their orders and no login.
    const customer = await withScope(ctx, P.customersManage, (s) => createRecord(s, customerEntity, { kind: 'person', firstName: 'Old', lastName: 'Customer', email }));
    const order = await createOrder(ctx, { customerId: customer.id, types: ['storage'], storageTermMonths: '4' });
    const v = new Visitor();
    expect((await v.post('/BRSS_Login', { username: email, password: PASSWORD })).status).toBe(401);
    await v.post('/BRSS_ForgotPassword', { username: email });
    // While customers are not emailed (the switch is off), it went to the test inbox, not to them.
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe('brss.test.inbox@example.com');
    // With real customers the link itself is not kept in the console.
    const [kept] = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.template, 'Website: password link'))).orderBy(desc(brssOutbox.createdAt)).limit(1));
    expect(kept.body).not.toContain('token=');
    const token = /token=([\w-]+)/.exec(mail.sent[0].text)![1];
    expect((await v.post('/ChangePassword', { token, password: PASSWORD, confirmPassword: PASSWORD })).headers.get('location')).toBe('/BRSS_OrdersDashboard');
    expect((await v.get('/BRSS_OrdersDashboard')).text).toContain(order.orderNumber);
    await v.get('/logout');
    expect((await v.post('/BRSS_Login', { username: email.toLowerCase(), password: PASSWORD, startURL: '/BRSS_UserSettings' })).headers.get('location')).toBe('/BRSS_UserSettings');
    // Test data knows nothing of them.
    process.env.BRSS_SITE_ENVIRONMENT = '';
    expect((await v.get('/BRSS_OrdersDashboard')).status).toBe(303);
  });

  it('takes no card and places no order until live payments are switched on', async () => {
    process.env.BRSS_SITE_ENVIRONMENT = 'live';
    const ctx = await admin('live');
    const email = `brss.live.${tag()}@example.com`;
    const customer = await withScope(ctx, P.customersManage, (s) => createRecord(s, customerEntity, { kind: 'person', firstName: 'Live', lastName: 'Booker', email }));
    const v = new Visitor();
    await v.post('/BRSS_ForgotPassword', { username: email });
    await v.post('/ChangePassword', { token: /token=([\w-]+)/.exec(mail.sent[0].text)![1], password: PASSWORD, confirmPassword: PASSWORD });
    await toPayment(v, { email });
    const refused = await v.press('complete', newCard);
    expect(refused.answer.card).toBeUndefined();
    expect(refused.text).toContain('Card payments are not available on this website yet.');
    const rows = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssOrders).where(and(s.where(brssOrders, 'include'), eq(brssOrders.customerId, customer.id))));
    expect(rows).toHaveLength(0);
  });
});

// ---- booking ---------------------------------------------------------------------------------------------------

describe('BRSS website: booking', () => {
  it('books storage and supplies: same prices, paid, and in the console with their visits', async () => {
    const boxId = await largeBoxId();
    const { v, email, customerId } = await signedUp();
    const steps = await toPayment(v, { email, boxes: 3, boxId });
    expect(steps.term.text).toContain('Estimated storage cost (charged at pickup)');
    const done = await v.pay({ ...newCard, insurance: '100' });
    expect(done.answer.redirect, done.text).toBe('/BRSS_CompleteComplexOrder?orderType=1');

    const orders = await ordersOf(customerId);
    const storage = orders.find((o) => o.types.includes('storage'))!;
    const supplies = orders.find((o) => o.types.includes('supplies'))!;
    expect(orders).toHaveLength(2);
    expect(storage).toMatchObject({ placedOnline: true, awaitingPayment: false, isTest: false, storageTermMonths: 4, insuranceExtraCoverCents: 10_000, unpaidItems: 0 });
    // 3 boxes at $5, $15 delivery, 8% tax.
    expect(supplies).toMatchObject({ subtotalCents: 3000, taxCents: 240, totalCents: 3240, paidCents: 3240 });
    expect(await visitsOf(storage.id)).toMatchObject([{ type: 'pickup', building: 'Risley', estimatedBoxes: 2, estimatedNonBoxed: 1, status: 'unconfirmed', notes: expect.stringContaining('Booked online: 2 boxes') }]);
    expect(await visitsOf(supplies.id)).toMatchObject([{ type: 'supplies', building: 'Risley' }]);
    expect((await listOrders(await admin(), { q: email })).rows.map((r) => r.order.id).sort()).toEqual([storage.id, supplies.id].sort());
    expect((await emailsTo(email)).map((e) => e.template)).toEqual(expect.arrayContaining(['Website: welcome', 'Order received', 'Appointment booked']));
  });

  it('checks every rule on the server, whatever the browser sends', async () => {
    const { v, email, customerId } = await signedUp();
    const blocked = addDays(today(), 26);
    await withScope(await admin(), P.appointmentsManage, (s) => createRecord(s, blockedDateEntity, { startDate: blocked, endDate: blocked, allDay: true, reason: 'Private reason' }));
    for (const [day, says] of [
      [today(), 'Please pick'],
      [blocked, 'not available'],
    ] as const) {
      const { pick } = await toPayment(v, { email, day });
      expect(pick.text).toContain(says);
      expect(pick.text).not.toContain('Private reason');
    }
    // A hand-made draft that claims every step is done is checked again before anything is saved.
    const draft = JSON.parse(v.form.draft) as { wizard: object };
    v.form.draft = JSON.stringify({ ...draft, wizard: { active: 'Payment', done: ['PickUpInfo', 'StorageOptions', 'SupplyOptions', 'PackingOptions'] } });
    const forced = await v.press('complete', newCard);
    expect(forced.text).toContain('Please complete the following steps');
    expect(await ordersOf(customerId)).toHaveLength(0);
    const dates = JSON.parse((await v.get('/BRSS_Dates')).html) as { start: string }[];
    expect(dates.some((d) => d.start === blocked)).toBe(true);
    expect(JSON.stringify(dates)).not.toContain('Private reason');
  });

  it('holds Ithaca College pickups to their own days, but not the supplies before them', async () => {
    const { v, email } = await signedUp();
    const boxId = await largeBoxId();
    await v.get('/BRSS_CreateComplexOrder');
    await v.press('start', { choice: 'store' });
    const ithaca = (day: string) => v.press('next', { 'person.name': 'Web Sample', 'person.cornell': 'No', ...place('pick', day), 'pick.region': 'Ithaca College', 'pick.building': '', 'pick.address1': '1 Sample Circle', 'pick.city': 'Ithaca', 'pick.zip': '14850', 'pick.email': email });
    expect((await ithaca(addDays(today(), 9))).text).toContain('Ithaca College pickups are on May 9, 10 and 11, 2027 only.');
    expect((await ithaca('2027-05-10')).text).toContain('Storage Term In Months');
    await v.press('next', { term: '4' });
    const supplies = await v.press('next', { [`supplies.${boxId}`]: '2', 'supply.date': usDay(addDays(today(), 9)), 'supply.time': '9 AM - 11 AM' });
    expect(supplies.text).toContain('* Supplies Delivery: 1');
    expect(supplies.text).toContain('Packing Service');
  });

  it('a refused card leaves nothing behind, and the next card books it', async () => {
    const boxId = await largeBoxId();
    const { v, email, customerId } = await signedUp();
    const bad = await saveCard(customerId, 'sim_pm_decline');
    await toPayment(v, { email, boxes: 2, boxId });
    const refused = await v.press('complete', payWith(bad.id));
    expect(refused.text).toContain('Card authorization for the shipping/storage order failed (Your card was declined.)');
    let orders = await ordersOf(customerId);
    expect(orders.every((o) => o.archivedAt !== null && o.status === 'cancelled')).toBe(true);
    for (const o of orders) expect(await visitsOf(o.id)).toHaveLength(0);
    expect((await emailsTo(email)).map((e) => e.template)).not.toContain('Order received');
    expect((await v.get('/BRSS_OrdersDashboard?all=1')).html).not.toContain('/BRSS_OrderDetails?id=');

    await toPayment(v, { email, boxes: 2, boxId });
    expect((await v.pay(newCard)).answer.redirect).toContain('BRSS_CompleteComplexOrder');
    orders = (await ordersOf(customerId)).filter((o) => o.archivedAt === null);
    expect(orders).toHaveLength(2);
  });

  it('a double click books and charges once', async () => {
    const boxId = await largeBoxId();
    const { v, email, customerId } = await signedUp();
    const card = await saveCard(customerId, 'sim_pm_good');
    await toPayment(v, { email, boxes: 2, boxId });
    const fields = { ...v.form };
    const [a, b] = await Promise.all([v.press('complete', { ...fields, ...payWith(card.id) }), v.press('complete', { ...fields, ...payWith(card.id) })]);
    expect([a, b].some((r) => r.answer.redirect?.includes('BRSS_CompleteComplexOrder'))).toBe(true);
    await v.press('complete', { ...fields, ...payWith(card.id) });
    const orders = (await ordersOf(customerId)).filter((o) => o.archivedAt === null);
    expect(orders).toHaveLength(2);
    expect(await paymentsOf(orders.find((o) => o.types.includes('supplies'))!.id)).toHaveLength(1);
  });

  it('never charges another customer’s saved card', async () => {
    const boxId = await largeBoxId();
    const [one, two] = [await signedUp(), await signedUp()];
    const card = await saveCard(one.customerId, 'sim_pm_good');
    await toPayment(two.v, { email: two.email, boxes: 2, boxId });
    expect((await two.v.press('complete', payWith(card.id))).text).toContain('The saved card you picked could not be found.');
    expect(await ordersOf(two.customerId)).toHaveLength(0);
  });

  it('supply orders have the $20 minimum and keep the delivery fee', async () => {
    const boxId = await largeBoxId();
    const { v, customerId } = await signedUp();
    const card = await saveCard(customerId, 'sim_pm_good');
    await v.get('/BRSS_CreateSupplyOrder');
    expect((await v.press('next', {})).text).toContain('You must select at least 1 product.');
    await v.press('next', { [`supplies.${boxId}`]: '1' });
    await v.press('next', place('visit', addDays(today(), 9)));
    const done = await v.press('complete', payWith(card.id));
    expect(done.text).toContain('Payment for the supply order was completed.');
    expect((await ordersOf(customerId))[0]).toMatchObject({ types: ['supplies'], subtotalCents: 2000, totalCents: 2160, paidCents: 2160, placedOnline: true });
  });
});

describe('BRSS website: when Stripe does not answer', () => {
  /** Just enough of Stripe: charges go through, and one answer can be lost on the way. */
  function slowStripe() {
    const state = { loseNext: false, declineNext: false, refunds: [] as number[], intents: [] as { id: string; status: string; amount_received: number; customer: string; metadata: Record<string, string>; payment_method: object }[] };
    const card = { id: 'pm_ok', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2031 } };
    const client = {
      customers: { create: async (p: { metadata: { brssCustomerId: string } }) => ({ id: `cus_${p.metadata.brssCustomerId}` }) },
      paymentIntents: {
        create: async (p: { amount: number; customer: string; metadata: Record<string, string> }) => {
          if (state.declineNext) {
            state.declineNext = false;
            throw new Stripe.errors.StripeCardError({ message: 'Your card was declined.', type: 'card_error' } as never);
          }
          const made = { id: `pi_${tag()}`, status: 'succeeded', amount_received: p.amount, customer: p.customer, metadata: p.metadata, payment_method: card };
          state.intents.push(made);
          if (state.loseNext) {
            state.loseNext = false;
            throw new Stripe.errors.StripeConnectionError({ message: 'connection reset', type: 'api_error' } as never);
          }
          return made;
        },
        list: (p: { customer: string }) => ({
          async *[Symbol.asyncIterator]() {
            for (const intent of state.intents.filter((i) => i.customer === p.customer)) yield intent;
          },
        }),
      },
      refunds: {
        create: async (p: { amount: number }) => {
          state.refunds.push(p.amount);
          return { id: `re_${tag()}`, status: 'succeeded' };
        },
      },
      paymentMethods: { detach: async () => undefined },
    };
    return { client: client as unknown as Stripe, state };
  }

  /** Storage with insurance, and supplies: two charges, the first of which gets no answer. */
  async function waitingBooking() {
    const boxId = await largeBoxId();
    const { v, email, customerId } = await signedUp();
    const stripe = slowStripe();
    setStripeForTests(stripe.client);
    process.env.BRSS_CARD_PROCESSOR = 'stripe';
    process.env.BRSS_STRIPE_SECRET_KEY = ['sk', 'test', 'fakefakefake'].join('_');
    process.env.BRSS_STRIPE_PUBLISHABLE_KEY = 'pk_test_fake';
    const card = await saveCard(customerId, 'pm_ok', 'stripe');
    await toPayment(v, { email, boxes: 2, boxId });
    stripe.state.loseNext = true;
    const waiting = await v.press('complete', { ...payWith(card.id), insurance: '100' });
    return { v, email, customerId, stripe, waiting };
  }
  async function sweep() {
    const ctx = await admin();
    const soon = new Date(Date.now() + 20 * 60_000);
    await catchUpCardAttempts(ctx, soon);
    await settleOpenCheckouts(ctx, soon);
  }

  it('tells the customer to wait, hides the order, and finishes it once the charge is found', async () => {
    const { v, email, customerId, stripe, waiting } = await waitingBooking();
    expect(waiting.text).toContain('Your bank has not answered yet.');
    const ctx = await admin();
    expect((await listOrders(ctx, { q: email })).rows).toHaveLength(0); // the office does not see it yet
    expect((await getCustomer(ctx, customerId)).orders).toHaveLength(0);
    expect((await v.get('/BRSS_OrdersDashboard')).html).not.toContain('/BRSS_OrderDetails?id=');

    await sweep();
    expect((await listOrders(ctx, { q: email })).rows).toHaveLength(2);
    expect(stripe.state.intents).toHaveLength(2); // each order charged once
    expect((await ordersOf(customerId)).every((o) => o.unpaidItems === 0)).toBe(true);
    expect((await emailsTo(email)).map((e) => e.template)).toContain('Order received');
  });

  it('gives the money back and says so when the rest is then refused', async () => {
    const { v, email, customerId, stripe } = await waitingBooking();
    stripe.state.declineNext = true;
    await sweep();
    expect(stripe.state.refunds).toEqual([stripe.state.intents[0].amount_received]);
    expect((await listOrders(await admin(), { q: email, tests: true })).rows.filter((r) => !r.order.awaitingPayment)).toHaveLength(0);
    expect((await v.get('/BRSS_OrdersDashboard?all=1')).html).not.toContain('/BRSS_OrderDetails?id=');
    expect((await ordersOf(customerId)).every((o) => o.status === 'cancelled')).toBe(true);
    const told = (await emailsTo(email)).find((e) => e.template === 'Website: payment not completed');
    expect(told?.body).toContain('What was charged has been refunded.');
  });
  it('keeps a visit whose order is not paid yet away from the crew, even if they are put on it', async () => {
    const { customerId, stripe } = await waitingBooking();
    const [order] = await ordersOf(customerId);
    expect(order.awaitingPayment).toBe(true);
    const [visit] = await visitsOf(order.id);
    const me = await crew();
    await setAppointmentCrew(await admin(), visit.id, [me.actor.id!]);
    expect((await myComingVisits(me)).map((r) => r.id)).not.toContain(visit.id);
    await withScope(await admin(), P.appointmentsManage, (s) => updateRecord(s, appointmentEntity, visit.id, { day: today() }));
    expect((await visitsOn(me)).rows.map((r) => r.appointment.id)).not.toContain(visit.id);
    await expect(getVisit(me, visit.id)).rejects.toThrow(NotFoundError);

    // Once the charge is found, it is an ordinary visit: the crew on it see it.
    await sweep();
    expect(stripe.state.intents.length).toBeGreaterThan(0);
    expect((await visitsOn(me)).rows.map((r) => r.appointment.id)).toContain(visit.id);
    expect((await getVisit(me, visit.id)).crew).toContain('Shay BRSS-Staff');
  });
});

// ---- changing an order ---------------------------------------------------------------------------------------------

describe('BRSS website: moving and cancelling a visit', () => {
  async function booked(days: number) {
    const who = await signedUp();
    await toPayment(who.v, { email: who.email });
    await who.v.pay(newCard);
    const [order] = await ordersOf(who.customerId);
    const [visit] = await visitsOf(order.id);
    if (days !== 9) await withScope(await admin(), P.appointmentsManage, (s) => updateRecord(s, appointmentEntity, visit.id, { day: addDays(today(), days), timeWindow: '5 PM - 7 PM' }));
    const path = `/BRSS_EditAppointment?id=${visit.id}&returnPageCode=1`;
    const page = await who.v.get(path);
    return { ...who, order, visit, path, page };
  }
  const to = (days: number) => ({ 'visit.date': usDay(addDays(today(), days)), 'visit.time': '1 PM - 3 PM' });

  it('is free more than 48 hours ahead; an old page cannot change it twice', async () => {
    const b = await booked(9);
    expect((await b.v.press('complete', { 'visit.date': usDay(today()), 'visit.time': '1 PM - 3 PM' })).text).toContain('Please choose a date after today.');
    const old = { ...b.v.form };
    expect((await b.v.press('complete', to(12))).text).toContain('Your appointment has been moved to');
    const [visit] = await visitsOf(b.order.id);
    expect(visit).toMatchObject({ day: addDays(today(), 12), timeWindow: '1 PM - 3 PM', status: 'unconfirmed' });
    expect(await linesOf(b.order.id)).toHaveLength(0);
    b.v.form = { ...old, key: `other-${tag()}-0123456789` };
    expect((await b.v.press('complete', to(13))).text).toContain('This appointment was already changed.');
  });

  it('charges $25 plus tax first inside 48 hours; a refused card changes nothing', async () => {
    const b = await booked(1);
    expect(b.page.text).toContain('moving it now costs $27.00');
    const bad = await saveCard(b.customerId, 'sim_pm_decline');
    await b.v.get(b.path); // the newest saved card is the one that is tried
    const refused = await b.v.press('complete', to(12));
    expect(refused.text).toContain('Your card could not be charged (Your card was declined.). Nothing has been changed.');
    expect(refused.text).toContain('Card for the late fee');
    expect((await visitsOf(b.order.id))[0]).toMatchObject({ day: addDays(today(), 1) });
    expect(await linesOf(b.order.id)).toHaveLength(0);
    const paid = await b.v.pay({ ...newCard, ...to(12) });
    expect(paid.text).toContain('A $27.00 late fee was charged to your card.');
    expect(await linesOf(b.order.id)).toMatchObject([{ kind: 'late_reschedule', totalCents: 2500, status: 'paid', description: expect.stringMatching(/^Late reschedule: .+ -> .+/) }]);
    expect(await paymentsOf(b.order.id)).toMatchObject([{ amountCents: 2700, taxCents: 200 }]);
    expect(bad.last4).toBe('0002');
  });

  it('cancels: free early, $65 plus tax late, and the order goes with its only visit', async () => {
    const early = await booked(9);
    await early.v.press('startCancel');
    expect((await early.v.press('complete')).text).toContain('Your appointment has been cancelled.');
    expect((await ordersOf(early.customerId))[0]).toMatchObject({ status: 'cancelled', paidCents: 0 });

    const late = await booked(1);
    expect((await late.v.press('startCancel')).text).toContain('cancelling now costs $70.20');
    expect((await late.v.press('complete')).text).toContain('A $70.20 late fee was charged to your card.');
    expect((await ordersOf(late.customerId))[0]).toMatchObject({ status: 'cancelled', paidCents: 7020 });
    expect((await late.v.get(late.path)).text).toContain('This appointment can no longer be changed online.');
  });

  it('does not let a late visit be cancelled for free from the order page', async () => {
    const b = await booked(1);
    await b.v.get(`/BRSS_OrderDetails?id=${b.order.id}`);
    expect((await b.v.press('cancel')).text).toContain('This can no longer be done online');
    expect((await visitsOf(b.order.id))[0].status).toBe('unconfirmed');
  });
});

describe('BRSS website: stored items', () => {
  it('extends storage at the price of a new term, once the card is charged', async () => {
    const { v, customerId } = await signedUp();
    const order = await storedOrder(customerId);
    const bad = await saveCard(customerId, 'sim_pm_decline');
    const good = await saveCard(customerId, 'sim_pm_good');
    await v.get(`/BRSS_OrderDetails?id=${order.id}`);
    await v.press('open', { arg: 'extend' });
    const priced = await v.press('next', { term: '4' });
    // 90 lb at $1.30 a pound for one term, plus 8% tax.
    expect(priced.text).toContain('Total New Amount: $126.36');
    expect((await v.press('complete', payWith(bad.id))).text).toContain('Payment for additional months failed (Your card was declined.)');
    expect(await linesOf(order.id)).toHaveLength(2); // the first term's, as before
    expect((await ordersOf(customerId))[0]).toMatchObject({ storageTermMonths: 4 });
    const done = await v.press('complete', payWith(good.id));
    expect(done.text).toContain('Payment for additional months was completed.');
    const [after] = await ordersOf(customerId);
    expect(after).toMatchObject({ storageTermMonths: 8, paidCents: 12_636, unpaidItems: 0 });
    expect(after.storageExpirationDate! > order.storageExpirationDate!).toBe(true);
  });

  it('does not extend an order whose first term is still to be paid', async () => {
    const { v, customerId } = await signedUp();
    const order = await storedOrder(customerId, { unpaid: true });
    await v.get(`/BRSS_OrderDetails?id=${order.id}`);
    expect((await v.press('open', { arg: 'extend' })).text).toContain('The first storage term of this order has not been paid yet.');
    expect(await paymentsOf(order.id)).toHaveLength(0);
  });

  it('never charges a price other than the one on the page', async () => {
    const { v, customerId } = await signedUp();
    const order = await storedOrder(customerId);
    const card = await saveCard(customerId, 'sim_pm_good');
    await v.get(`/BRSS_OrderDetails?id=${order.id}`);
    await v.press('open', { arg: 'extend' });
    await v.press('next', { term: '4' });
    v.form.draft = v.form.draft.replace('"shownCents":"12636"', '"shownCents":"1"');
    expect((await v.press('complete', payWith(card.id))).text).toContain('The price has changed since this page was opened.');
    expect(await paymentsOf(order.id)).toHaveLength(0);
  });

  it('books a delivery after the pickup and before storage ends', async () => {
    const { v, customerId } = await signedUp();
    const order = await storedOrder(customerId);
    await v.get(`/BRSS_OrderDetails?id=${order.id}`);
    await v.press('open', { arg: 'deliver' });
    expect((await v.press('complete', place('visit', addDays(order.storageExpirationDate!, 1)))).text).toContain('or an earlier date');
    expect((await v.press('complete', place('visit', addDays(today(), 9)))).text).toContain('"Schedule delivery of stored items" operation completed.');
    const visits = await visitsOf(order.id);
    expect(visits.filter((a) => a.type === 'delivery')).toHaveLength(1);
    // Arranged now, so it cannot be asked for twice.
    expect((await v.press('open', { arg: 'deliver' })).answer.html).not.toContain('Complete changes');
  });

  it('ships stored boxes home at the zone’s rate', async () => {
    const { v, customerId } = await signedUp();
    const order = await storedOrder(customerId);
    const card = await saveCard(customerId, 'sim_pm_good');
    await v.get(`/BRSS_OrderDetails?id=${order.id}`);
    await v.press('open', { arg: 'ship' });
    const ship = { 'ship.address1': '1 Sample Street', 'ship.state': 'New York', 'ship.city': 'New York', 'ship.zip': '10011', 'ship.name': 'Web Sample', 'ship.phone': '(607) 555-0110', 'ship.date': usDay(addDays(today(), 10)) };
    expect((await v.press('next', { ...ship, 'ship.zip': '00501' })).text).toContain('We can’t work out the price of shipping to this zip code online.');
    const priced = await v.press('next', ship);
    expect(priced.text).toContain('Total New Amount:');
    expect((await v.press('complete', payWith(card.id))).text).toContain('Payment for shipping was completed.');
    const [after] = await ordersOf(customerId);
    expect(after).toMatchObject({ types: ['storage', 'ship_to_home'], shipHomeZip: '10011', shipHomeZone: 2, unpaidItems: 0 });
    expect(after.paidCents).toBeGreaterThan(0);
  });

  it('takes “I don’t need my items” from a week before storage ends', async () => {
    const { v, customerId } = await signedUp();
    const early = await storedOrder(customerId);
    await v.get(`/BRSS_OrderDetails?id=${early.id}`);
    expect((await v.press('discard')).text).toContain('This can no longer be done online');
    const ending = await storedOrder(customerId, { started: -115 });
    await v.get(`/BRSS_OrderDetails?id=${ending.id}`);
    expect((await v.press('discard')).text).toContain('our team will dispose of them');
    expect((await ordersOf(customerId)).find((o) => o.id === ending.id)?.itemsDiscardedOn).toBe(today());
  });
});

describe('BRSS website: other people’s orders', () => {
  it('cannot be seen or changed, whatever is sent', async () => {
    const owner = await signedUp();
    const order = await storedOrder(owner.customerId);
    await toPayment(owner.v, { email: owner.email });
    await owner.v.pay(newCard);
    const booked = (await ordersOf(owner.customerId)).find((o) => o.placedOnline)!;
    const [visit] = await visitsOf(booked.id);
    const stranger = await signedUp();
    expect((await stranger.v.get(`/BRSS_OrderDetails?id=${order.id}`)).text).toContain('Order not found');
    expect((await stranger.v.get(`/BRSS_EditAppointment?id=${visit.id}`)).text).toContain('Appointment not found.');
    for (const [path, action] of [
      [`/BRSS_OrderDetails?id=${booked.id}`, 'cancel'],
      [`/BRSS_OrderDetails?id=${order.id}`, 'discard'],
      [`/BRSS_EditAppointment?id=${visit.id}`, 'complete'],
    ]) {
      stranger.v.at = path;
      expect((await stranger.v.press(action)).answer.redirect).toBe('/BRSS_OrdersDashboard');
    }
    expect((await ordersOf(owner.customerId)).every((o) => o.status !== 'cancelled' && !o.itemsDiscardedOn)).toBe(true);
    // Without logging in there is only the log-in page.
    const nobody = new Visitor();
    nobody.at = `/BRSS_OrderDetails?id=${order.id}`;
    expect((await nobody.press('cancel')).answer.redirect).toContain('/BRSS_Login?startURL=');
  });
});

// ---- the public forms ------------------------------------------------------------------------------------------------------

describe('BRSS website: questions and campus moves', () => {
  const rows = async (email: string) => {
    const ctx = await admin();
    return withScope(ctx, P.ordersRead, async (s) => ({
      messages: await s.db.select().from(brssMessages).where(and(s.where(brssMessages), eq(brssMessages.email, email))),
      moves: await s.db.select().from(brssMoveRequests).where(and(s.where(brssMoveRequests), eq(brssMoveRequests.contactEmail, email))),
    }));
  };

  it('saves a question once, at most three an hour, and nothing from a robot', async () => {
    const v = new Visitor();
    const email = `brss.ask.${tag()}@example.com`;
    const ask = async (more: Record<string, string> = {}) => words(await (await v.post('/BRSS_ContactUs', { email, name: 'Ask Sample', subject: 'Hello', message: 'Do you store bikes?', website: '', ...more })).text());
    expect(await ask({ message: '' })).toContain('Message: You must enter a value');
    expect(await ask({ website: 'spam.example' })).toContain('Thank you, we will be in touch soon');
    expect((await rows(email)).messages).toHaveLength(0);
    await ask();
    expect(await ask()).toContain('Thank you, we will be in touch soon');
    expect((await rows(email)).messages).toHaveLength(1);
    await ask({ message: 'Second' });
    await ask({ message: 'Third' });
    expect(await ask({ message: 'Fourth' })).toContain('several messages from this email');
  });

  it('checks a move request and tells the managers and the customer', async () => {
    const v = new Visitor();
    const email = `brss.move.${tag()}@example.com`;
    const move = { moveDate: addDays(today(), 10), windowStart: '09:00', windowEnd: '12:00', fromRegion: 'North Campus', fromBuilding: 'Risley', fromRoom: '101', toRegion: 'Other Address', toRoom: '5 Sample Lane', itemBoxes: '1', itemOther: '1', otherItems: 'A harp', needsBoxes: 'Yes', boxesNeeded: '4', contactName: 'Move Sample', contactEmail: email, contactPhone: '(607) 555-0123', notes: 'Third floor', website: '' };
    const send = async (more: Record<string, string> = {}) => words(await (await v.post('/BRSS_Services', { ...move, ...more })).text());
    expect(await send({ windowEnd: '10:00' })).toContain('Your window must be at least 2 hours.');
    expect(await send({ fromBuilding: 'Balliol' })).toContain('Choose a building.');
    expect(await send({ boxesNeeded: '0' })).toContain('Enter how many boxes you need');
    expect(await send({ contactPhone: '123' })).toContain('Enter a valid phone number');
    expect((await rows(email)).moves).toHaveLength(0);
    expect(await send()).toContain('Thanks, Move! We got your request');
    const [saved_] = (await rows(email)).moves;
    expect(saved_).toMatchObject({ fromBuilding: 'Risley, room 101 (North Campus)', toBuilding: '5 Sample Lane (Other Address)', whatIsMoving: expect.stringContaining('other: A harp'), status: 'new' });
    const [copy] = await emailsTo(email);
    expect(copy).toMatchObject({ template: 'Campus move request received', body: expect.stringContaining(saved_.requestNumber) });
    for (const typed of ['Third floor', 'A harp', 'Hi Move', '5 Sample Lane']) expect(copy.body).not.toContain(typed); // a visitor's own words are not emailed on
  });
});

describe('BRSS website: what its records allow', () => {
  it('keeps codes and checkouts out of reach of the website’s own permissions ceiling', async () => {
    const ctx = await siteContext();
    expect(ctx.role).toBe('customer_link');
    expect(ctx.permissions.has(P.settingsManage)).toBe(false);
    await expect(saveSettings(ctx, { taxPercent: 0 })).rejects.toThrow();
    const open = await withScope(await admin(), P.ordersRead, (s) => s.db.$count(brssSiteCheckouts, and(s.where(brssSiteCheckouts), eq(brssSiteCheckouts.status, 'open'))));
    expect(open).toBe(0); // every checkout in this file was finished or undone
    const codes = await withScope(ctx, P.customersManage, (s) => s.db.select().from(brssSiteCodes).where(s.where(brssSiteCodes)));
    expect(codes.every((c) => /^[0-9a-f]{64}$/.test(c.codeHash))).toBe(true);
  });
});

describe('BRSS website orders in the crew app', () => {
  it('a visit booked on the website can be given a crew, and only that crew sees it', async () => {
    const { v, email, customerId } = await signedUp();
    await toPayment(v, { email });
    expect((await v.pay(newCard)).answer.redirect).toBe('/BRSS_CompleteComplexOrder?orderType=1');
    const [order] = await ordersOf(customerId);
    const [visit] = await visitsOf(order.id);
    expect(visit.crewUserIds).toEqual([]);

    const me = await crew();
    expect((await myComingVisits(me)).map((r) => r.id)).not.toContain(visit.id); // nobody on it yet
    await setAppointmentCrew(await admin(), visit.id, [me.actor.id!]);
    expect((await myComingVisits(me)).map((r) => r.id)).toContain(visit.id);

    // On the day, it is in their list and they can open it.
    await withScope(await admin(), P.appointmentsManage, (s) => updateRecord(s, appointmentEntity, visit.id, { day: today() }));
    expect((await visitsOn(me)).rows.find((r) => r.appointment.id === visit.id)?.crew).toEqual(['Shay BRSS-Staff']);
    expect((await getVisit(me, visit.id)).appointment.id).toBe(visit.id);

    // Taken off it, they no longer see it.
    await setAppointmentCrew(await admin(), visit.id, []);
    expect((await visitsOn(me)).rows.map((r) => r.appointment.id)).not.toContain(visit.id);
    await expect(getVisit(me, visit.id)).rejects.toThrow(NotFoundError);
  });
});
