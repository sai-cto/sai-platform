/** Reading packages, and putting one right by hand. */
import { and, desc, eq, ilike, inArray, isNotNull, isNull, lt, ne, gte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { customers } from '@/core/db/schema/tenant';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, getRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { readDorm, readRoom } from '../../_shared/campus/dorms';
import type { NoteRow } from '../../_shared/kit/kit';
import { PAGE_SIZE, check, emailField, noteField, requireId, requireIds, requireUnchanged, requiredDay, dayField, textField } from '../../_shared/kit/services';
import { addDays, localDay } from '../../_shared/shop/days';
import { containsPattern, plural } from '../../_shared/shop/text';
import { readPackage, type Package, type Read } from '../board';
import { noteEntity, packageEntity } from '../entities';
import { P } from '../permissions';
import { CARRIERS, SIZES, STALE_DAYS, extraOwed, trackingKey, type PackageSize } from '../rules';
import { brmAttempts, brmNotes, brmOrders, brmPackages } from '../schema';
import { loadSettings, pricesOf } from '../settings';

const t = brmPackages;
export const todayIn = (s: Scope, now: Date = new Date()): string => localDay(now, s.ctx.business.timeZone);
/** One change to the packages at a time, so two phones cannot record the same package twice. */
export const lockPackages = (s: Scope) => takeLock(s, 'brm.packages');
export const readIn = (s: Scope, rows: Package[], today: string = todayIn(s)): Read[] => rows.map((p) => readPackage(p, today, s.ctx.business.timeZone));

/** Everything not finished yet: coming, in the mailroom, or out. */
export async function activePackages(s: Scope): Promise<Read[]> {
  return readIn(s, await s.db.select().from(t).where(and(s.where(t), inArray(t.status, ['expected', 'here', 'out']))).orderBy(desc(t.orderedAt), t.ordinal));
}

export async function getPackage(s: Scope, id: string): Promise<Read> {
  requireId(id, 'package');
  return readIn(s, [await getRecord(s, packageEntity, id)])[0];
}

export async function packagesByIds(s: Scope, ids: string[]): Promise<Package[]> {
  const rows = ids.length ? await s.db.select().from(t).where(and(s.where(t), inArray(t.id, ids))) : [];
  if (rows.length !== ids.length) throw new NotFoundError('One of these packages was not found. Refresh the page and try again.');
  return rows;
}

// ---- the list --------------------------------------------------------------------------------------

export const FILTERS = [
  { key: 'active', label: 'Not delivered' },
  { key: 'here', label: 'In the mailroom' },
  { key: 'out', label: 'Out for delivery' },
  { key: 'expected', label: 'On the way' },
  { key: 'held', label: 'No order found' },
  { key: 'old', label: 'Old, nothing recorded' },
  { key: 'owed', label: 'Extra owed' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'closed', label: 'Sent back or cancelled' },
  { key: 'all', label: 'All' },
] as const;
export type FilterKey = (typeof FILTERS)[number]['key'];
export const filterKey = (text: string | undefined): FilterKey => FILTERS.find((f) => f.key === text)?.key ?? 'active';

function filterWhere(filter: FilterKey, now: Date): SQL | undefined {
  // The same "stale" as board.ts, close enough for a list: 14 days before now.
  const staleBefore = new Date(now.getTime() - STALE_DAYS * 86_400_000);
  const waiting = and(eq(t.status, 'expected'), eq(t.canceledInShopify, false));
  switch (filter) {
    case 'active': return or(inArray(t.status, ['here', 'out']), and(waiting, gte(t.orderedAt, staleBefore)));
    case 'here': return eq(t.status, 'here');
    case 'out': return eq(t.status, 'out');
    case 'expected': return and(waiting, gte(t.orderedAt, staleBefore));
    case 'held': return and(eq(t.status, 'here'), isNull(t.orderId));
    case 'old': return and(waiting, lt(t.orderedAt, staleBefore));
    case 'owed': return eq(t.extraStatus, 'owed');
    case 'delivered': return eq(t.status, 'delivered');
    case 'closed': return or(inArray(t.status, ['returned', 'canceled']), and(eq(t.status, 'expected'), eq(t.canceledInShopify, true)));
    case 'all': return undefined;
  }
}

function searchWhere(query: string): SQL | undefined {
  const term = query.trim().replace(/^#/, '');
  if (!term) return undefined;
  const key = trackingKey(term);
  const digits = term.replace(/\D/g, '');
  // Word by word, so "donlon 555" finds Mary Donlon Hall 555.
  const about = sql`concat_ws(' ', ${t.orderNumber}, ${t.recipient}, ${t.email}, ${t.building}, ${t.room}, ${t.shelf})`;
  return or(
    and(...term.split(/\s+/).map((word) => sql`${about} ilike ${containsPattern(word)}`)),
    key && key.length >= 4 ? ilike(t.trackingKey, containsPattern(key)) : undefined,
    digits.length >= 4 ? sql`regexp_replace(coalesce(${t.phone}, ''), '\\D', '', 'g') like ${`%${digits}%`}` : undefined,
  );
}

export async function listPackages(s: Scope, options: { query?: string; filter?: FilterKey; page?: number; limit?: number }, now: Date = new Date()): Promise<{ rows: Read[]; total: number }> {
  const limit = options.limit ?? PAGE_SIZE;
  const where = and(s.where(t), filterWhere(options.filter ?? 'all', now), searchWhere(options.query ?? ''));
  const rows = await s.db.select().from(t).where(where).orderBy(sql`coalesce(${t.deliveredAt}, ${t.receivedAt}, ${t.orderedAt}, ${t.createdAt}) desc`, t.id).limit(limit).offset(((options.page ?? 1) - 1) * limit);
  const [{ n }] = await s.db.select({ n: sql<number>`count(*)::int` }).from(t).where(where);
  return { rows: readIn(s, rows), total: n };
}

export async function countFilters(s: Scope, now: Date = new Date()): Promise<Record<FilterKey, number>> {
  const columns = Object.fromEntries(FILTERS.map((f) => [f.key, sql<number>`(count(*) filter (where ${filterWhere(f.key, now) ?? sql`true`}))::int`])) as Record<FilterKey, SQL<number>>;
  const [row] = await s.db.select(columns).from(t).where(s.where(t));
  return row as Record<FilterKey, number>;
}

export const packagesOfCustomer = async (s: Scope, customerId: string): Promise<Read[]> => readIn(s, await s.db.select().from(t).where(and(s.where(t), eq(t.customerId, customerId))).orderBy(desc(t.orderedAt)).limit(200));
export const packagesOfOrder = async (s: Scope, orderId: string): Promise<Read[]> => readIn(s, await s.db.select().from(t).where(and(s.where(t), eq(t.orderId, orderId))).orderBy(t.ordinal));
export const attemptsOf = (s: Scope, packageId: string) => s.db.select().from(brmAttempts).where(and(s.where(brmAttempts), eq(brmAttempts.packageId, packageId))).orderBy(desc(brmAttempts.at)).limit(50);
export const riskOf = async (s: Scope, orderId: string | null) => (orderId ? ((await s.db.select({ risk: brmOrders.risk }).from(brmOrders).where(and(s.where(brmOrders, 'include'), eq(brmOrders.id, orderId))).limit(1))[0]?.risk ?? null) : null);

/** Finished packages whose delivery the app saw, for the on-time figure. */
export const deliveredSince = (s: Scope, from: Date | null) =>
  s.db.select({ deliveredAt: t.deliveredAt, receivedAt: t.receivedAt, dueOn: t.dueOn, building: t.building, tries: sql<number>`(select count(*)::int from ${brmAttempts} a where a.package_id = ${t}.id)` }).from(t).where(and(s.where(t), eq(t.status, 'delivered'), eq(t.recordedLater, false), isNotNull(t.deliveredAt), from ? gte(t.deliveredAt, from) : undefined));

// ---- putting things right --------------------------------------------------------------------------

const sizeField = z.union([z.literal(''), z.enum(SIZES.map((x) => x.key) as [PackageSize, ...PackageSize[]])]).transform((v) => (v || null) as PackageSize | null);
export const detailsSchema = z.object({
  recipient: textField('The name', 120),
  phone: textField('The phone number', 40),
  email: emailField,
  building: textField('The dorm', 120).transform((v) => readDorm(v) ?? v),
  room: textField('The room', 40).transform((v) => (v ? (readRoom(v) ?? v) : null)),
  carrier: textField('The carrier', 40).refine((v) => !v || CARRIERS.includes(v), 'Choose the carrier from the list.'),
  tracking: textField('The tracking number', 80),
  shelf: textField('The shelf', 40),
});

export async function updateDetails(ctx: BusinessContext, id: string, raw: Record<string, string>): Promise<void> {
  const details = check(detailsSchema, raw);
  await withScope(ctx, P.packagesWrite, async (s) => {
    const row = await getPackage(s, id);
    requireUnchanged(row, raw.seenAt);
    await updateRecord(s, packageEntity, id, { ...details, trackingKey: trackingKey(details.tracking), detailsEdited: true });
  });
}

const correctSchema = z.object({ status: z.enum(['expected', 'here', 'out', 'delivered', 'returned', 'canceled'], 'Choose where the package is.'), deliveredOn: dayField, dueOn: dayField, actualSize: sizeField, closedReason: textField('The reason', 300) });

/** For when something was recorded wrongly. What no longer fits the chosen state is cleared. */
export async function correctPackage(ctx: BusinessContext, id: string, raw: Record<string, string>): Promise<void> {
  const v = check(correctSchema, raw);
  await withScope(ctx, P.packagesCorrect, async (s) => {
    await lockPackages(s);
    const row = await getPackage(s, id);
    requireUnchanged(row, raw.seenAt);
    if (v.status === 'expected' && !row.orderId) throw new ValidationError('This package has no order, so it cannot be on its way. Send it back or cancel it instead.');
    if ((v.status === 'returned' || v.status === 'canceled') && !v.closedReason) throw new ValidationError('Say why.');
    if (v.deliveredOn && v.deliveredOn > todayIn(s)) throw new ValidationError('That day has not happened yet.');
    if (v.status === 'out' && row.status !== 'out') throw new ValidationError('Packages go out from the Route page.');
    const settings = await loadSettings(s.ctx);
    const actualSize = v.status === 'expected' ? null : v.actualSize;
    const extra = extraOwed(row.paidSize, actualSize, pricesOf(settings));
    const arrived = v.status === 'here' || v.status === 'out' || v.status === 'delivered' || v.status === 'returned';
    const sameDay = row.deliveredAt && v.deliveredOn === localDay(row.deliveredAt, s.ctx.business.timeZone);
    await updateRecord(s, packageEntity, id, {
      status: v.status,
      runId: v.status === 'delivered' || v.status === 'out' ? row.runId : null,
      receivedAt: arrived ? (row.receivedAt ?? (v.status === 'here' ? new Date() : null)) : null,
      receivedBy: arrived ? row.receivedBy : null,
      dueOn: v.status === 'here' ? (v.dueOn ?? row.dueOn ?? todayIn(s)) : arrived ? row.dueOn : null,
      actualSize,
      ...(actualSize === row.actualSize ? {} : { extraCents: extra, extraStatus: extra ? ('owed' as const) : null }),
      // Only the day is known when it is typed in afterwards: noon stands for "that day".
      deliveredAt: v.status !== 'delivered' ? null : sameDay ? row.deliveredAt : v.deliveredOn ? noon(v.deliveredOn) : null,
      deliveredBy: v.status === 'delivered' ? (row.deliveredBy ?? ctx.actor.name) : null,
      handover: v.status === 'delivered' ? row.handover : null,
      recordedLater: v.status === 'delivered' ? (sameDay ? row.recordedLater : true) : false,
      closedReason: v.status === 'returned' || v.status === 'canceled' ? v.closedReason : null,
    });
  });
}

/** Midday in Ithaca, whatever the season: the calendar day is right, the hour is not claimed. */
const noon = (day: string): Date => new Date(`${day}T17:00:00Z`);

/** Catching up on packages from before the app was in use, many at once. */
export async function recordEarlier(ctx: BusinessContext, rawIds: string[], what: 'delivered' | 'never_came', rawDay: string): Promise<string> {
  const ids = requireIds(rawIds, 'package');
  const day = check(dayField, rawDay);
  return withScope(ctx, P.packagesCorrect, async (s) => {
    await lockPackages(s);
    if (day && day > todayIn(s)) throw new ValidationError('That day has not happened yet.');
    const rows = await packagesByIds(s, ids);
    const done = rows.filter((p) => p.status !== 'expected');
    if (done.length) throw new ValidationError(`${plural(done.length, 'of these packages has', 'of these packages have')} already arrived. Untick ${done.length === 1 ? 'it' : 'them'} first.`);
    for (const p of rows) await updateRecord(s, packageEntity, p.id, what === 'delivered' ? { status: 'delivered', deliveredAt: day ? noon(day) : null, recordedLater: true } : { status: 'canceled', closedReason: 'It never came' });
    return `${plural(rows.length, 'package')} marked as ${what === 'delivered' ? 'delivered' : 'never arrived'}.`;
  });
}

export async function moveDueDay(ctx: BusinessContext, rawIds: string[], rawDay: string): Promise<string> {
  const ids = requireIds(rawIds, 'package');
  const day = check(requiredDay('Choose the day.'), rawDay);
  return withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    if (day < todayIn(s)) throw new ValidationError('That day has passed. Choose today or later.');
    const rows = await packagesByIds(s, ids);
    if (rows.some((p) => p.status !== 'here')) throw new ValidationError('Only packages in the mailroom can be moved to another day.');
    for (const p of rows) await updateRecord(s, packageEntity, p.id, { dueOn: day });
    return `${plural(rows.length, 'package')} moved.`;
  });
}

export async function settleExtra(ctx: BusinessContext, id: string, status: string): Promise<void> {
  const next = check(z.enum(['owed', 'paid', 'waived']), status);
  await withScope(ctx, P.moneyWrite, async (s) => {
    const row = await getPackage(s, id);
    if (!row.extraStatus) throw new ValidationError('Nothing extra is owed for this package.');
    await updateRecord(s, packageEntity, id, { extraStatus: next });
  });
}

export const owedPackages = async (s: Scope): Promise<Read[]> => readIn(s, await s.db.select().from(t).where(and(s.where(t), eq(t.extraStatus, 'owed'), ne(t.status, 'canceled'))).orderBy(desc(t.receivedAt)).limit(200));
export const tomorrow = (today: string): string => addDays(today, 1);

// ---- notes -----------------------------------------------------------------------------------------

export type NoteSubject = { packageId: string } | { customerId: string };

export function notesFor(s: Scope, subject: NoteSubject): Promise<NoteRow[]> {
  const on = 'packageId' in subject ? eq(brmNotes.packageId, subject.packageId) : eq(brmNotes.customerId, subject.customerId);
  return s.db.select().from(brmNotes).where(and(s.where(brmNotes), on)).orderBy(desc(brmNotes.createdAt)).limit(200);
}

export async function addNote(ctx: BusinessContext, subject: NoteSubject, raw: string): Promise<void> {
  const body = check(noteField, raw);
  await withScope(ctx, P.packagesWrite, async (s) => {
    if ('packageId' in subject) {
      const { id } = await getPackage(s, subject.packageId);
      await createRecord(s, noteEntity, { packageId: id, body, authorName: ctx.actor.name });
      return;
    }
    requireId(subject.customerId, 'customer');
    const [customer] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(customers.id, subject.customerId))).limit(1);
    if (!customer) throw new NotFoundError('That customer was not found.');
    await createRecord(s, noteEntity, { customerId: customer.id, body, authorName: ctx.actor.name });
  });
}
