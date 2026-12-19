/**
 * Customers' accounts on the website: sign-up with an emailed code, log-in, password reset, and the
 * User Settings page. The person is an ordinary BRSS customer of the console (customers +
 * brss_customer_profiles), so the office sees them at once; the login is kept beside them.
 *
 * People the console already knew (imported from Salesforce, or added by the office) have no
 * password here: Salesforce never gives passwords out. They choose one through "Forgot your
 * password?": the link goes to the email address on their record, which proves it is them.
 *
 * Functions that must remember a failed try return a result instead of throwing: a throw would roll
 * the count back.
 */
import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { customers } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { customerEntity } from '@/core/records/core-entities';
import { createRecord, updateRecord } from '@/core/records/records';
import { asSiteCustomer, customerSiteContext, logSiteSignIn } from '@/core/sites/customer-site';
import type { BusinessContext } from '@/core/tenancy/context';
import { AFFILIATIONS, COLLEGES, REFERRERS } from '../constants';
import { customerProfileEntity, siteAccountEntity, siteCodeEntity, siteSessionEntity } from '../entities';
import { P } from '../permissions';
import { brssCustomerProfiles, brssOrders, brssSiteAccounts, brssSiteCodes, brssSiteSessions, type SiteCodePurpose } from '../schema';
import { blankToNull, oneOf, optionalOneOf } from '../services/common';
import { sendPrivateEmail } from '../services/outbox';
import { siteEnvironment, sitePage } from './config';
import { hashCode, hashPassword, hashToken, newCode, newToken, passwordMatches, sameHash } from './crypto';

export type SiteAccount = typeof brssSiteAccounts.$inferSelect;
type Customer = typeof customers.$inferSelect;
type Profile = typeof brssCustomerProfiles.$inferSelect;

/** Who is logged in. `ctx` carries their name; every query must be narrowed to `customer.id`. */
export type SiteCustomer = { ctx: BusinessContext; account: SiteAccount; customer: Customer; profile: Profile | null; name: string };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CODE_MINUTES = 30;
const CODE_TRIES = 5;
const CODES_PER_HOUR = 6;
const RESET_HOURS = 24;
const PASSWORD_TRIES = 10;
const LOCK_MINUTES = 15;
const SESSION_DAYS = 30;
const IDLE_HOURS = 24;
/** Last use is written down at most this often (each write is an activity log entry). */
const TOUCH_MS = HOUR;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

export const GENDERS = ['Male', 'Female', 'Other', 'Prefer Not to Say'] as const;

export const LOGIN_FAILED = 'Your login attempt has failed. Make sure the username and password are correct.';
export const EMAIL_USED = 'That email is already in use. Enter another one.';
export const BAD_CODE = 'Confirmation code is incorrect.';
export const CODE_SENT = 'We sent a confirmation code to your email address. Please check your email, copy the code and paste it in the form.';
const CODE_NOT_SENT = 'Unable to send a confirmation code. Please try again in a few minutes, or call us.';
export const EMAIL_NOT_NEW = 'This email is used by you now. You don’t need to confirm it again.';
const TOO_MANY_CODES = 'Too many codes were requested for this email. Please try again in an hour, or call us.';

export function siteContext(): Promise<BusinessContext> {
  return customerSiteContext('brss', siteEnvironment(), 'Website visitor');
}

/** Lower case, trimmed; null when it is not an email address. */
export function cleanEmail(value: string | null | undefined): string | null {
  const email = (value ?? '').trim().toLowerCase();
  return email.length <= 200 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}

function checkedEmail(value: string | null | undefined): string {
  const email = cleanEmail(value);
  if (!email) throw new ValidationError('Email: Invalid Email Address');
  return email;
}

/** Salesforce's password rules for these accounts. */
function checkNewPassword(password: string, again: string, username: string): void {
  if (password !== again) throw new ValidationError('The passwords do not match.');
  if (password.length < PASSWORD_MIN) throw new ValidationError(`Your password must be at least ${PASSWORD_MIN} characters long.`);
  if (password.length > PASSWORD_MAX) throw new ValidationError('That password is too long.');
  if (!/[a-z]/i.test(password) || !/\d/.test(password)) throw new ValidationError('Your password must have a mix of letters and numbers.');
  if (password.toLowerCase() === username) throw new ValidationError('Your password cannot be the same as your username.');
}

// ---- finding people --------------------------------------------------------------------------

async function accountByUsername(s: Scope, username: string): Promise<SiteAccount | null> {
  const [row] = await s.db.select().from(brssSiteAccounts).where(and(s.where(brssSiteAccounts), eq(brssSiteAccounts.username, username))).limit(1);
  return row ?? null;
}

async function accountOfCustomer(s: Scope, customerId: string): Promise<SiteAccount | null> {
  const [row] = await s.db.select().from(brssSiteAccounts).where(and(s.where(brssSiteAccounts), eq(brssSiteAccounts.customerId, customerId))).limit(1);
  return row ?? null;
}

/** The customer with this email. When two records share it (a handful do), the one used last. */
async function customerByEmail(s: Scope, email: string): Promise<Customer | null> {
  const [row] = await s.db
    .select({ customer: customers })
    .from(customers)
    .where(and(s.where(customers), eq(sql`lower(trim(${customers.email}))`, email)))
    .orderBy(desc(sql`(select max(${brssOrders.orderDate}) from ${brssOrders} where ${brssOrders.customerId} = ${customers.id})`).append(sql` nulls last`), desc(customers.createdAt))
    .limit(1);
  return row?.customer ?? null;
}

/** Who a typed username means: the login with that name, or the customer with that email. */
async function findPerson(s: Scope, login: string): Promise<{ account: SiteAccount | null; customer: Customer } | null> {
  const account = await accountByUsername(s, login);
  if (account) {
    const [customer] = await s.db.select().from(customers).where(and(s.where(customers), eq(customers.id, account.customerId))).limit(1);
    return customer ? { account, customer } : null;
  }
  const customer = await customerByEmail(s, login);
  return customer ? { account: await accountOfCustomer(s, customer.id), customer } : null;
}

async function emailTaken(s: Scope, email: string, exceptCustomerId?: string): Promise<boolean> {
  const account = await accountByUsername(s, email);
  if (account && account.customerId !== exceptCustomerId) return true;
  return (await s.db.$count(customers, and(s.where(customers), eq(sql`lower(trim(${customers.email}))`, email), exceptCustomerId ? ne(customers.id, exceptCustomerId) : undefined))) > 0;
}

// ---- emailed codes ---------------------------------------------------------------------------

async function tooManyCodes(s: Scope, email: string, now: Date): Promise<boolean> {
  return (await s.db.$count(brssSiteCodes, and(s.where(brssSiteCodes, 'include'), eq(brssSiteCodes.email, email), gt(brssSiteCodes.createdAt, new Date(now.getTime() - HOUR))))) >= CODES_PER_HOUR;
}

/** Returns the code itself only on test data where no email can go: the page shows it, so the site can be tried out. */
async function emailCode(ctx: BusinessContext, purpose: 'sign_up' | 'change_email', email: string, firstName: string | null, customerId: string | null, now: Date): Promise<string | null> {
  const code = newCode();
  await withScope(ctx, P.customersManage, async (s) => {
    await takeLock(s, `brss-site-code:${email}`);
    if (await tooManyCodes(s, email, now)) throw new ValidationError(TOO_MANY_CODES);
    await createRecord(s, siteCodeEntity, { purpose, email, customerId, codeHash: hashCode(purpose, email, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * MINUTE) });
  });
  const status = await sendPrivateEmail(ctx, P.customersManage, {
    to: email,
    template: 'Website: confirmation code',
    subject: 'BRSS Cornell: Confirmation code',
    body: `Hi ${firstName || 'there'},\n\nThis is the confirmation code that you requested. Use it to confirm your email:\n\n${code}\n\nIt works for ${CODE_MINUTES} minutes.`,
    storedBody: 'A confirmation code for the website (not kept here).',
  });
  if (status === 'sent') return null;
  if (status === 'held' && ctx.environment === 'sandbox') return code;
  throw new ValidationError(CODE_NOT_SENT);
}

/** Uses up the code if it is right. A wrong one counts against every code still good for this email. */
async function useCode(s: Scope, purpose: SiteCodePurpose, email: string, typed: string, customerId: string | null, now: Date): Promise<boolean> {
  await takeLock(s, `brss-site-code:${email}`);
  const open = await s.db
    .select()
    .from(brssSiteCodes)
    .where(and(s.where(brssSiteCodes), eq(brssSiteCodes.purpose, purpose), eq(brssSiteCodes.email, email), customerId ? eq(brssSiteCodes.customerId, customerId) : isNull(brssSiteCodes.customerId), isNull(brssSiteCodes.usedAt), gt(brssSiteCodes.expiresAt, now), sql`${brssSiteCodes.attempts} < ${CODE_TRIES}`));
  const hash = hashCode(purpose, email, typed.replace(/\s/g, ''));
  const right = open.some((row) => sameHash(row.codeHash, hash));
  for (const row of open) await updateRecord(s, siteCodeEntity, row.id, right ? { usedAt: now } : { attempts: row.attempts + 1 });
  return right;
}

// ---- sign-up ---------------------------------------------------------------------------------

export type CodeSent = { email: string; testCode: string | null };

/** Step 1 of "Create your account": the address is checked and a code emailed to it. */
export async function requestSignUpCode(ctx: BusinessContext, rawEmail: string, now = new Date()): Promise<CodeSent> {
  const email = checkedEmail(rawEmail);
  if (await withScope(ctx, P.customersManage, (s) => emailTaken(s, email))) throw new ValidationError(EMAIL_USED);
  return { email, testCode: await emailCode(ctx, 'sign_up', email, null, null, now) };
}

export type PersonalDetails = { firstName: string; lastName: string; gender: string; phone: string; college: string; affiliation: string; classYear: string; smsMarketing: boolean };
export type SignUpForm = PersonalDetails & { email: string; code: string; password: string; confirmPassword: string; major: string; referrer: string };

const REQUIRED = (label: string) => `${label}: You must enter a value`;

export function classYears(now = new Date()): string[] {
  const year = now.getFullYear();
  return [...Array.from({ length: 7 }, (_, i) => String(year + i)), 'N/A'];
}

const DETAILS = [['firstName', 'First Name'], ['lastName', 'Last Name'], ['gender', 'Gender'], ['phone', 'Phone'], ['college', 'College'], ['affiliation', 'Cornell Affiliation'], ['classYear', 'Class Year']] as const;

/** Everything that is missing is said at once, one line each. */
function needAll(missing: string[]): void {
  if (missing.length > 0) throw new ValidationError(missing.map(REQUIRED).join('\n'));
}
const missingDetails = (form: PersonalDetails): string[] => DETAILS.filter(([name]) => !form[name].trim()).map(([, label]) => label);

function checkedDetails(form: PersonalDetails, keepClassYear: string | null = null) {
  needAll(missingDetails(form));
  const need = (value: string, label: string, max: number) => {
    const text = blankToNull(value, max);
    if (!text) throw new ValidationError(REQUIRED(label));
    return text;
  };
  const classYear = need(form.classYear, 'Class Year', 10);
  if (classYear !== keepClassYear && !/^(20[1-5]\d|N\/A)$/.test(classYear)) throw new ValidationError('Class Year: choose a year from the list.');
  return {
    person: { firstName: need(form.firstName, 'First Name', 80), lastName: need(form.lastName, 'Last Name', 80), phone: need(form.phone, 'Phone', 40) },
    profile: {
      gender: oneOf(need(form.gender, 'Gender', 40), GENDERS, 'a gender'),
      college: oneOf(need(form.college, 'College', 80), COLLEGES, 'a college'),
      affiliation: oneOf(need(form.affiliation, 'Cornell Affiliation', 40), AFFILIATIONS, 'an affiliation'),
      classYear,
    },
  };
}

/** Marketing texts are opt-in only: the date, the page and the phone are kept when the answer changes. */
function smsConsent(before: boolean, after: boolean, source: string, phone: string) {
  if (before === after) return {};
  return { smsMarketingOptIn: after, smsConsentAt: new Date(), smsConsentSource: `${source}: ${after ? 'opted in' : 'opted out'}`, smsConsentPhone: after ? phone : null };
}

/** Step 2: the code, a password and the details. The customer exists in the console from here on. */
export async function signUp(ctx: BusinessContext, form: SignUpForm, now = new Date()): Promise<{ ok: true; token: string; expiresAt: Date } | { ok: false; message: string }> {
  const email = checkedEmail(form.email);
  const right = await withScope(ctx, P.customersManage, async (s) => {
    // Everything else is checked first, so a typing mistake does not use the code up.
    needAll([...(form.code.trim() ? [] : ['Confirmation Code']), ...(form.password.trim() ? [] : ['Password']), ...missingDetails(form)]);
    const { person, profile } = checkedDetails(form);
    checkNewPassword(form.password.trim(), form.confirmPassword.trim(), email);
    const major = blankToNull(form.major, 80);
    const referrer = optionalOneOf(form.referrer, REFERRERS, 'how you found us');
    if (!(await useCode(s, 'sign_up', email, form.code, null, now))) return null;
    if (await emailTaken(s, email)) throw new ValidationError(EMAIL_USED);
    return { person, profile, major, referrer };
  });
  if (!right) return { ok: false, message: BAD_CODE };
  // Slow on purpose, so outside the transaction.
  const passwordHash = await hashPassword(form.password.trim());
  const name = `${right.person.firstName} ${right.person.lastName}`;
  const named = asSiteCustomer(ctx, name);
  const signedIn = await withScope(named, P.customersManage, async (s) => {
    await takeLock(s, `brss-site-account:${email}`);
    if (await emailTaken(s, email)) throw new ValidationError(EMAIL_USED);
    const customer = await createRecord(s, customerEntity, { kind: 'person', ...right.person, email });
    await createRecord(s, customerProfileEntity, {
      customerId: customer.id,
      netId: /^([a-z]{2,3}\d+)@cornell\.edu$/.exec(email)?.[1] ?? null,
      ...right.profile,
      major: right.major,
      referrer: right.referrer,
      ...smsConsent(false, form.smsMarketing, 'Sign-up page', right.person.phone),
    });
    const account = await createRecord(s, siteAccountEntity, { customerId: customer.id, username: email, passwordHash });
    return startSession(s, account, now);
  });
  await sendPrivateEmail(named, P.customersManage, {
    to: email,
    template: 'Website: welcome',
    subject: 'Welcome to Big Red Shipping & Storage',
    body: `Hi ${right.person.firstName},\n\nThank you for choosing Big Red Shipping & Storage! With over 30 years of experience, we are proud to be serving the Cornell community and the greater Ithaca area with professionalism, reliability, and convenience! To make an appointment, go to ${sitePage('/')} and use your new username: ${email}.`,
    storedBody: `Welcome to Big Red Shipping & Storage. Username: ${email}.`,
  });
  return { ok: true, ...signedIn };
}

// ---- log-in and sessions -----------------------------------------------------------------------

async function startSession(s: Scope, account: SiteAccount, now: Date): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY);
  await createRecord(s, siteSessionEntity, { accountId: account.id, tokenHash: hashToken(token), expiresAt, lastSeenAt: now });
  await updateRecord(s, siteAccountEntity, account.id, { lastSignInAt: now, failedAttempts: 0, lockedUntil: null });
  await logSiteSignIn(s, { action: 'login', accountId: account.id, summary: `${account.username} logged in to the website` });
  return { token, expiresAt };
}

export async function logIn(ctx: BusinessContext, rawUsername: string, password: string, now = new Date()): Promise<{ ok: true; token: string; expiresAt: Date } | { ok: false; message: string }> {
  const failed = { ok: false as const, message: LOGIN_FAILED };
  const username = cleanEmail(rawUsername);
  const found = username ? await withScope(ctx, P.customersManage, (s) => findPerson(s, username)) : null;
  // The same work whoever it is, so the answer's timing does not tell who has an account.
  const matches = password.length <= PASSWORD_MAX && (await passwordMatches(password, found?.account?.passwordHash));
  if (!found?.account) return failed;
  const { id } = found.account;
  return withScope(ctx, P.customersManage, async (s) => {
    await takeLock(s, `brss-site-login:${id}`);
    const [fresh] = await s.db.select().from(brssSiteAccounts).where(and(s.where(brssSiteAccounts), eq(brssSiteAccounts.id, id))).limit(1);
    if (!fresh || fresh.passwordHash !== found.account!.passwordHash || (fresh.lockedUntil && fresh.lockedUntil > now)) return failed;
    if (matches) return { ok: true as const, ...(await startSession(s, fresh, now)) };
    const tries = fresh.failedAttempts + 1;
    const lock = tries >= PASSWORD_TRIES;
    await updateRecord(s, siteAccountEntity, fresh.id, { failedAttempts: lock ? 0 : tries, lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * MINUTE) : fresh.lockedUntil });
    await logSiteSignIn(s, { action: 'login_failed', accountId: fresh.id, summary: 'Website: wrong password' });
    return failed;
  });
}

/** Who a cookie belongs to; null when the session is over, unused too long or logged out. */
export async function customerForToken(ctx: BusinessContext, token: string | undefined, now = new Date()): Promise<SiteCustomer | null> {
  if (!token || token.length > 100) return null;
  return withScope(ctx, P.customersManage, async (s) => {
    const [row] = await s.db
      .select({ account: brssSiteAccounts, session: brssSiteSessions, customer: customers })
      .from(brssSiteSessions)
      .innerJoin(brssSiteAccounts, eq(brssSiteAccounts.id, brssSiteSessions.accountId))
      .innerJoin(customers, eq(customers.id, brssSiteAccounts.customerId))
      .where(and(s.where(brssSiteSessions), eq(brssSiteSessions.tokenHash, hashToken(token)), isNull(brssSiteSessions.revokedAt), gt(brssSiteSessions.expiresAt, now), gt(brssSiteSessions.lastSeenAt, new Date(now.getTime() - IDLE_HOURS * HOUR)), isNull(brssSiteAccounts.archivedAt), isNull(customers.archivedAt)))
      .limit(1);
    if (!row) return null;
    if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_MS) await updateRecord(s, siteSessionEntity, row.session.id, { lastSeenAt: now });
    const [profile] = await s.db.select().from(brssCustomerProfiles).where(and(s.where(brssCustomerProfiles), eq(brssCustomerProfiles.customerId, row.customer.id))).limit(1);
    const name = `${row.customer.firstName ?? ''} ${row.customer.lastName ?? ''}`.trim();
    return { ctx: asSiteCustomer(ctx, name || row.account.username), account: row.account, customer: row.customer, profile: profile ?? null, name };
  });
}

export async function logOut(ctx: BusinessContext, token: string | undefined): Promise<void> {
  if (!token || token.length > 100) return;
  await withScope(ctx, P.customersManage, async (s) => {
    const [row] = await s.db.select().from(brssSiteSessions).where(and(s.where(brssSiteSessions), eq(brssSiteSessions.tokenHash, hashToken(token)), isNull(brssSiteSessions.revokedAt))).limit(1);
    if (!row) return;
    await updateRecord(s, siteSessionEntity, row.id, { revokedAt: new Date() });
    await logSiteSignIn(s, { action: 'logout', accountId: row.accountId, summary: 'Logged out of the website' });
  });
}

async function endSessions(s: Scope, accountId: string): Promise<void> {
  const rows = await s.db.select({ id: brssSiteSessions.id }).from(brssSiteSessions).where(and(s.where(brssSiteSessions), eq(brssSiteSessions.accountId, accountId), isNull(brssSiteSessions.revokedAt)));
  for (const row of rows) await updateRecord(s, siteSessionEntity, row.id, { revokedAt: new Date() });
}

// ---- forgotten password --------------------------------------------------------------------------

/**
 * "Reset your password": emails a link to the address on the customer's record. Says nothing about
 * whether there is one: the page answers the same either way.
 */
export async function requestPasswordReset(ctx: BusinessContext, rawUsername: string, now = new Date()): Promise<void> {
  const username = cleanEmail(rawUsername);
  if (!username) return;
  const token = newToken();
  const person = await withScope(ctx, P.customersManage, async (s) => {
    await takeLock(s, `brss-site-code:${username}`);
    const found = await findPerson(s, username);
    const email = cleanEmail(found?.customer.email);
    if (!found || !email || (await tooManyCodes(s, email, now))) return null;
    await createRecord(s, siteCodeEntity, { purpose: 'reset', email, customerId: found.customer.id, codeHash: hashToken(token), expiresAt: new Date(now.getTime() + RESET_HOURS * HOUR) });
    return { email, firstName: found.customer.firstName, username: found.account?.username ?? email };
  });
  if (!person) return;
  await sendPrivateEmail(ctx, P.customersManage, {
    to: person.email,
    template: 'Website: password link',
    subject: 'Your new Big Red Shipping & Storage password',
    body: `Hi ${person.firstName || 'there'},\n\nTo set a new password for Big Red Shipping & Storage, go to:\n\n${sitePage(`/ChangePassword?token=${token}`)}\n\nYour username is ${person.username}. The link works once, for ${RESET_HOURS} hours. If you didn’t ask for it, you can ignore this email.`,
    storedBody: 'A link to set a new website password (not kept here).',
  });
}

async function openResetLink(s: Scope, token: string, now: Date) {
  if (!token || token.length > 100) return null;
  const [row] = await s.db.select().from(brssSiteCodes).where(and(s.where(brssSiteCodes), eq(brssSiteCodes.purpose, 'reset'), eq(brssSiteCodes.codeHash, hashToken(token)), isNull(brssSiteCodes.usedAt), gt(brssSiteCodes.expiresAt, now))).limit(1);
  return row?.customerId ? { ...row, customerId: row.customerId } : null;
}

export function resetLinkWorks(ctx: BusinessContext, token: string, now = new Date()): Promise<boolean> {
  return withScope(ctx, P.customersManage, async (s) => (await openResetLink(s, token, now)) !== null);
}

export const LINK_OVER = 'This link has been used or has expired. Please ask for a new one.';

/** Sets the password from an emailed link and logs the customer in. Every other device is logged out. */
export async function setPasswordFromLink(ctx: BusinessContext, token: string, password: string, again: string, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const usernameOf = (s: Scope, customerId: string, email: string) => accountOfCustomer(s, customerId).then((a) => a?.username ?? email);
  await withScope(ctx, P.customersManage, async (s) => {
    const link = await openResetLink(s, token, now);
    if (!link) throw new ValidationError(LINK_OVER);
    checkNewPassword(password, again, await usernameOf(s, link.customerId, link.email));
  });
  const passwordHash = await hashPassword(password);
  const done = await withScope(ctx, P.customersManage, async (s) => {
    await takeLock(s, `brss-site-reset:${hashToken(token)}`);
    const link = await openResetLink(s, token, now);
    if (!link) throw new ValidationError(LINK_OVER);
    const [customer] = await s.db.select().from(customers).where(and(s.where(customers), eq(customers.id, link.customerId))).limit(1);
    if (!customer) throw new ValidationError(LINK_OVER);
    // Every open link of this customer is used up with it.
    const open = await s.db.select({ id: brssSiteCodes.id }).from(brssSiteCodes).where(and(s.where(brssSiteCodes), eq(brssSiteCodes.purpose, 'reset'), eq(brssSiteCodes.customerId, customer.id), isNull(brssSiteCodes.usedAt)));
    for (const row of open) await updateRecord(s, siteCodeEntity, row.id, { usedAt: now });
    await takeLock(s, `brss-site-account:${link.email}`);
    const existing = await accountOfCustomer(s, customer.id);
    if (!existing && (await accountByUsername(s, link.email))) throw new ValidationError(LINK_OVER);
    const account = existing ? await updateRecord(s, siteAccountEntity, existing.id, { passwordHash }) : await createRecord(s, siteAccountEntity, { customerId: customer.id, username: link.email, passwordHash });
    await endSessions(s, account.id);
    return { customer, email: link.email, session: await startSession(s, account, now) };
  });
  await sendPrivateEmail(ctx, P.customersManage, {
    to: done.email,
    template: 'Website: password changed',
    subject: 'Your new Big Red Shipping & Storage password',
    body: `Hi ${done.customer.firstName || 'there'},\n\nYour password for Big Red Shipping & Storage was just changed. Go to:\n\n${sitePage('/BRSS_Login')}\n\nIf this wasn’t you, please call us.`,
    storedBody: 'The website password was changed.',
  });
  return done.session;
}

// ---- User Settings -------------------------------------------------------------------------------

export async function updateDetails(me: SiteCustomer, form: PersonalDetails): Promise<void> {
  const { person, profile } = checkedDetails(form, me.profile?.classYear ?? null);
  await withScope(me.ctx, P.customersManage, async (s) => {
    await updateRecord(s, customerEntity, me.customer.id, person);
    const values = { ...profile, ...smsConsent(me.profile?.smsMarketingOptIn ?? false, form.smsMarketing, 'Account settings page', person.phone) };
    if (me.profile) await updateRecord(s, customerProfileEntity, me.profile.id, values);
    else await createRecord(s, customerProfileEntity, { customerId: me.customer.id, ...values });
  });
}

export async function requestEmailChange(me: SiteCustomer, rawEmail: string, now = new Date()): Promise<CodeSent> {
  const email = checkedEmail(rawEmail);
  if (email === cleanEmail(me.customer.email)) throw new ValidationError(EMAIL_NOT_NEW);
  if (await withScope(me.ctx, P.customersManage, (s) => emailTaken(s, email, me.customer.id))) throw new ValidationError(EMAIL_USED);
  return { email, testCode: await emailCode(me.ctx, 'change_email', email, me.customer.firstName, me.customer.id, now) };
}

/** The email on the customer's record changes; the username they log in with does not. */
export async function changeEmail(me: SiteCustomer, rawEmail: string, code: string, now = new Date()): Promise<boolean> {
  const email = checkedEmail(rawEmail);
  const changed = await withScope(me.ctx, P.customersManage, async (s) => {
    if (!(await useCode(s, 'change_email', email, code, me.customer.id, now))) return false;
    await takeLock(s, `brss-site-account:${email}`);
    if (await emailTaken(s, email, me.customer.id)) throw new ValidationError(EMAIL_USED);
    await updateRecord(s, customerEntity, me.customer.id, { email });
    return true;
  });
  const before = cleanEmail(me.customer.email);
  // The old address hears of it, in case it was not the customer who changed it.
  if (changed && before)
    await sendPrivateEmail(me.ctx, P.customersManage, {
      to: before,
      template: 'Website: email changed',
      subject: 'Your Big Red Shipping & Storage email was changed',
      body: `Hi ${me.customer.firstName || 'there'},\n\nThe email address on your Big Red Shipping & Storage account was just changed, so our emails now go to the new one.\n\nIf this wasn’t you, please call us at (607) 524-3130.`,
      storedBody: 'The email address on the account was changed.',
    });
  return changed;
}
