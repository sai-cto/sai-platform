/**
 * Signing in to the resident portal: an emailed six-digit code, or email and password.
 *
 * Whatever is wrong (no such person, a lease that ended, a wrong code, a disabled account), the
 * answer is the same sentence, so the page never tells a stranger who lives here. Functions return
 * a result instead of throwing: a throw would roll back the count of failed attempts.
 */
import { and, desc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { logPortalSignIn } from '@/core/accounts/account-portal';
import { takeLock } from '@/core/db/lock';
import { afterCommit, withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { sendNotification } from '@/core/notifications/notifications';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { sarePeople } from '../schema';
import { residentForEmail, type Account, type Resident } from './access';
import { hashCode, hashPassword, hashToken, newCode, newToken, passwordMatches, sameHash } from './crypto';
import { portalAccountEntity, portalCodeEntity, portalSessionEntity } from './entities';
import { residentMailOptions } from './mail';
import { sarePortalAccounts, sarePortalCodes, sarePortalSessions } from './schema';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const CODE_MINUTES = 10;
const CODE_TRIES = 5;
/**
 * How many codes one address can be sent. Earlier ones keep working until they run out, and a wrong
 * guess counts against all of them, so a stranger asking for codes does not lock the resident out, and
 * the day's limit keeps the guesses few.
 */
const CODES = 5;
const CODES_MINUTES = 15;
const CODES_PER_DAY = 30;
const PASSWORD_TRIES = 8;
const LOCK_MINUTES = 15;
export const SESSION_DAYS = 30;
const IDLE_DAYS = 7;
/** Last use is written down at most this often (each write is an activity log entry). */
const TOUCH_MS = 12 * 60 * MINUTE;
export const PASSWORD_MIN = 10;

const BAD_CODE = 'That code is not right, or it has expired. Check it, or ask for a new one.';
const BAD_PASSWORD = 'That email and password don’t match. Try again, or use an emailed code.';

const emailInput = z.email().max(200);

/** Lower case, trimmed; null when it is not an email address. */
export function cleanEmail(raw: string): string | null {
  const parsed = emailInput.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

export type SignedIn = { ok: true; token: string; expiresAt: Date } | { ok: false; message: string };

/** Emails a code if this address belongs to someone on a lease. The caller answers the same either way. */
export async function requestCode(ctx: BusinessContext, rawEmail: string, now = new Date()): Promise<void> {
  const email = cleanEmail(rawEmail);
  if (!email) return;
  await withScope(ctx, P.portalWrite, async (s) => {
    await takeLock(s, `portal-sign-in:${email}`);
    const found = await residentForEmail(s, email);
    if (!found) return;
    const account = await accountByEmail(s, email);
    if (account?.disabledAt) return;
    const sentSince = (ms: number) => s.db.$count(sarePortalCodes, and(s.where(sarePortalCodes, 'include'), eq(sarePortalCodes.email, email), gt(sarePortalCodes.createdAt, new Date(now.getTime() - ms))));
    if ((await sentSince(CODES_MINUTES * MINUTE)) >= CODES || (await sentSince(DAY)) >= CODES_PER_DAY) return;
    const code = newCode();
    await createRecord(s, portalCodeEntity, { email, codeHash: hashCode(email, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * MINUTE) });
    afterCommit(s, () => emailCode(ctx, email, found.person.firstName, code));
  });
}

async function emailCode(ctx: BusinessContext, email: string, firstName: string, code: string): Promise<void> {
  await withScope(ctx, 'notifications.write', (s) =>
    sendNotification(
      s,
      {
        recipient: email,
        subject: `${code} is your sign-in code`,
        body: `Hi ${firstName || 'there'},\n\nYour code for the Student Agencies resident portal is ${code}. It works once, for ${CODE_MINUTES} minutes.\n\nIf you didn’t ask for it, you can ignore this email. Nobody from our office will ever ask you for this code.\n\nStudent Agencies Real Estate`,
        subjectType: portalCodeEntity.key,
      },
      { ...residentMailOptions(), storedBody: 'A sign-in code for the resident portal (not kept here).', storedSubject: 'Resident portal sign-in code' },
    ),
  );
}

async function accountByEmail(s: Scope, email: string): Promise<Account | null> {
  const [row] = await s.db.select().from(sarePortalAccounts).where(and(s.where(sarePortalAccounts), eq(sarePortalAccounts.email, email))).limit(1);
  return row ?? null;
}

export async function signInWithCode(ctx: BusinessContext, rawEmail: string, rawCode: string, device: string | null, now = new Date()): Promise<SignedIn> {
  const email = cleanEmail(rawEmail);
  const code = rawCode.replace(/\D/g, '');
  if (!email || code.length !== 6) return { ok: false, message: BAD_CODE };
  return withScope(ctx, P.portalWrite, async (s) => {
    await takeLock(s, `portal-sign-in:${email}`);
    const live = await s.db.select().from(sarePortalCodes).where(and(s.where(sarePortalCodes), eq(sarePortalCodes.email, email), isNull(sarePortalCodes.usedAt), gt(sarePortalCodes.expiresAt, now), lt(sarePortalCodes.attempts, CODE_TRIES)));
    if (!live.length) return { ok: false, message: BAD_CODE };
    const hash = hashCode(email, code);
    if (!live.some((row) => sameHash(row.codeHash, hash))) {
      for (const row of live) await updateRecord(s, portalCodeEntity, row.id, { attempts: row.attempts + 1 });
      await logPortalSignIn(s, { action: 'login_failed', accountId: null, summary: 'Resident portal: wrong sign-in code' });
      return { ok: false, message: BAD_CODE };
    }
    for (const row of live) await updateRecord(s, portalCodeEntity, row.id, { usedAt: now });
    const found = await residentForEmail(s, email);
    if (!found) return { ok: false, message: BAD_CODE };
    const account = (await accountByEmail(s, email)) ?? (await createRecord(s, portalAccountEntity, { email }));
    if (account.disabledAt) return { ok: false, message: BAD_CODE };
    return startSession(s, account, device, 'with an emailed code', now);
  });
}

export async function signInWithPassword(ctx: BusinessContext, rawEmail: string, password: string, device: string | null, now = new Date()): Promise<SignedIn> {
  const email = cleanEmail(rawEmail);
  const account = email ? await withScope(ctx, P.portalRead, (s) => accountByEmail(s, email)) : null;
  // Checked outside the transaction: the check is slow on purpose.
  const matches = password.length <= 200 && (await passwordMatches(password, account?.passwordHash));
  if (!email || !account) return { ok: false, message: BAD_PASSWORD };
  return withScope(ctx, P.portalWrite, async (s) => {
    await takeLock(s, `portal-sign-in:${email}`);
    const fresh = await accountByEmail(s, email);
    if (!fresh || fresh.disabledAt || (fresh.lockedUntil && fresh.lockedUntil > now) || fresh.passwordHash !== account.passwordHash) return { ok: false, message: BAD_PASSWORD };
    if (!matches) {
      const failed = fresh.failedAttempts + 1;
      const lock = failed >= PASSWORD_TRIES;
      await updateRecord(s, portalAccountEntity, fresh.id, { failedAttempts: lock ? 0 : failed, lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * MINUTE) : fresh.lockedUntil });
      await logPortalSignIn(s, { action: 'login_failed', accountId: fresh.id, summary: 'Resident portal: wrong password' });
      return { ok: false, message: BAD_PASSWORD };
    }
    if (!(await residentForEmail(s, email))) return { ok: false, message: BAD_PASSWORD };
    return startSession(s, fresh, device, 'with a password', now);
  });
}

const OPEN_LINK_MINUTES = 2;

/**
 * A manager in test mode opening the portal as one of its made-up residents: a link that works once,
 * for two minutes. Never on live data, so nobody at the office can look through a real resident's portal.
 */
export function createOpenLink(ctx: BusinessContext, personId: string, now = new Date()): Promise<string> {
  if (ctx.environment !== 'sandbox') throw new ValidationError('Only in test mode.');
  return withScope(ctx, P.portalWrite, async (s) => {
    const [person] = isUuid(personId) ? await s.db.select({ email: sarePeople.email }).from(sarePeople).where(and(s.where(sarePeople), eq(sarePeople.id, personId))) : [];
    const email = cleanEmail(person?.email ?? '');
    if (!email || !(await residentForEmail(s, email)) || (await accountByEmail(s, email))?.disabledAt) throw new ValidationError('This person can’t sign in to the portal.');
    const token = newToken();
    await createRecord(s, portalCodeEntity, { email, codeHash: hashToken(token), expiresAt: new Date(now.getTime() + OPEN_LINK_MINUTES * MINUTE) });
    return token;
  });
}

export async function signInWithOpenLink(ctx: BusinessContext, token: string, device: string | null, now = new Date()): Promise<SignedIn> {
  const gone = { ok: false as const, message: 'That link has been used or has expired.' };
  if (ctx.environment !== 'sandbox' || token.length > 100) return gone;
  return withScope(ctx, P.portalWrite, async (s) => {
    const codeHash = hashToken(token);
    await takeLock(s, `portal-open-link:${codeHash}`);
    const [link] = await s.db.select().from(sarePortalCodes).where(and(s.where(sarePortalCodes), eq(sarePortalCodes.codeHash, codeHash), isNull(sarePortalCodes.usedAt), gt(sarePortalCodes.expiresAt, now)));
    if (!link) return gone;
    await updateRecord(s, portalCodeEntity, link.id, { usedAt: now });
    if (!(await residentForEmail(s, link.email))) return gone;
    const account = (await accountByEmail(s, link.email)) ?? (await createRecord(s, portalAccountEntity, { email: link.email }));
    return account.disabledAt ? gone : startSession(s, account, device, 'from the console', now);
  });
}

/** Signs in without a code or password. Only for the demo page (config.ts demoSignInOn) and tests. */
export async function signInForDemo(ctx: BusinessContext, rawEmail: string, device: string | null): Promise<SignedIn> {
  if (ctx.environment !== 'sandbox') throw new ValidationError('Only on test data.');
  const email = cleanEmail(rawEmail);
  if (!email) return { ok: false, message: BAD_PASSWORD };
  return withScope(ctx, P.portalWrite, async (s) => {
    if (!(await residentForEmail(s, email))) return { ok: false, message: BAD_PASSWORD };
    const account = (await accountByEmail(s, email)) ?? (await createRecord(s, portalAccountEntity, { email }));
    return account.disabledAt ? { ok: false, message: BAD_PASSWORD } : startSession(s, account, device, 'from the demo page', new Date());
  });
}

async function startSession(s: Scope, account: Account, device: string | null, how: string, now: Date): Promise<SignedIn> {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY);
  await createRecord(s, portalSessionEntity, { accountId: account.id, tokenHash: hashToken(token), expiresAt, lastSeenAt: now, device });
  await updateRecord(s, portalAccountEntity, account.id, { lastSignInAt: now, failedAttempts: 0, lockedUntil: null });
  await logPortalSignIn(s, { action: 'login', accountId: account.id, summary: `${account.email} signed in to the resident portal ${how}` });
  return { ok: true, token, expiresAt };
}

/** The account a cookie belongs to, or null when the session is over, idle too long or signed out. */
export async function accountForToken(ctx: BusinessContext, token: string | undefined, now = new Date()): Promise<{ account: Account; sessionId: string } | null> {
  if (!token || token.length > 100) return null;
  return withScope(ctx, P.portalWrite, async (s) => {
    const [row] = await s.db
      .select({ account: sarePortalAccounts, session: sarePortalSessions })
      .from(sarePortalSessions)
      .innerJoin(sarePortalAccounts, eq(sarePortalAccounts.id, sarePortalSessions.accountId))
      .where(and(s.where(sarePortalSessions), eq(sarePortalSessions.tokenHash, hashToken(token)), isNull(sarePortalSessions.revokedAt), gt(sarePortalSessions.expiresAt, now), gt(sarePortalSessions.lastSeenAt, new Date(now.getTime() - IDLE_DAYS * DAY)), isNull(sarePortalAccounts.archivedAt), isNull(sarePortalAccounts.disabledAt)))
      .limit(1);
    if (!row) return null;
    if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_MS) await updateRecord(s, portalSessionEntity, row.session.id, { lastSeenAt: now });
    return { account: row.account, sessionId: row.session.id };
  });
}

export async function signOut(ctx: BusinessContext, token: string | undefined): Promise<void> {
  if (!token) return;
  await withScope(ctx, P.portalWrite, async (s) => {
    const [row] = await s.db.select().from(sarePortalSessions).where(and(s.where(sarePortalSessions), eq(sarePortalSessions.tokenHash, hashToken(token)), isNull(sarePortalSessions.revokedAt)));
    if (!row) return;
    await updateRecord(s, portalSessionEntity, row.id, { revokedAt: new Date() });
    await logPortalSignIn(s, { action: 'logout', accountId: row.accountId, summary: 'Signed out of the resident portal' });
  });
}

/** Ends an account's sessions, all of them or all but the one in use. Returns how many. */
export async function endSessions(s: Scope, accountId: string, exceptId?: string): Promise<number> {
  const rows = await s.db.select({ id: sarePortalSessions.id }).from(sarePortalSessions).where(and(s.where(sarePortalSessions), eq(sarePortalSessions.accountId, accountId), isNull(sarePortalSessions.revokedAt), exceptId ? ne(sarePortalSessions.id, exceptId) : undefined));
  for (const row of rows) await updateRecord(s, portalSessionEntity, row.id, { revokedAt: new Date() });
  return rows.length;
}

export function signOutElsewhere(r: Resident, sessionId: string): Promise<number> {
  return withScope(r.ctx, P.portalWrite, (s) => endSessions(s, r.account.id, sessionId));
}

export function listSessions(r: Resident, now = new Date()) {
  return withScope(r.ctx, P.portalRead, (s) =>
    s.db
      .select({ id: sarePortalSessions.id, device: sarePortalSessions.device, lastSeenAt: sarePortalSessions.lastSeenAt, createdAt: sarePortalSessions.createdAt })
      .from(sarePortalSessions)
      .where(and(s.where(sarePortalSessions), eq(sarePortalSessions.accountId, r.account.id), isNull(sarePortalSessions.revokedAt), gt(sarePortalSessions.expiresAt, now), gt(sarePortalSessions.lastSeenAt, sql`now() - make_interval(days => ${IDLE_DAYS}::int)`)))
      .orderBy(desc(sarePortalSessions.lastSeenAt)),
  );
}

const passwordRule = z.string().min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`).max(200, 'That password is too long.');

/** Sets or changes the password. Everyone else signed in to the account is signed out. */
export async function setPassword(r: Resident, sessionId: string, input: { current: string; next: string; again: string }): Promise<void> {
  const parsed = passwordRule.safeParse(input.next);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  if (input.next !== input.again) throw new ValidationError('The two new passwords are not the same.');
  if (input.next.toLowerCase().includes(r.account.email.split('@')[0])) throw new ValidationError('Choose a password that doesn’t contain your email.');
  if (r.account.passwordHash && !(await passwordMatches(input.current, r.account.passwordHash))) throw new ValidationError('Your current password is not right.');
  const passwordHash = await hashPassword(input.next);
  await withScope(r.ctx, P.portalWrite, async (s) => {
    await updateRecord(s, portalAccountEntity, r.account.id, { passwordHash, failedAttempts: 0, lockedUntil: null });
    await endSessions(s, r.account.id, sessionId);
    afterCommit(s, () => emailPasswordChanged(r));
  });
}

async function emailPasswordChanged(r: Resident): Promise<void> {
  await withScope(r.ctx, 'notifications.write', (s) =>
    sendNotification(s, {
      recipient: r.account.email,
      subject: 'Your resident portal password was changed',
      body: `Hi ${r.person.firstName || 'there'},\n\nThe password for your Student Agencies resident portal was just changed, and other devices were signed out.\n\nIf this wasn’t you, sign in with an emailed code, set a new password, and tell our office.\n\nStudent Agencies Real Estate`,
      subjectType: portalAccountEntity.key,
      subjectId: r.account.id,
    }),
  );
}
