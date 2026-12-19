/**
 * Appointments (visits): booking, moving, cancelling, the status steps, blocked dates.
 * Every rule is checked here on the server: blocked dates, minimum notice, delivery after
 * pickup (storage orders), late-change fees inside 48 hours, and the lock on finished visits.
 */
import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { nextRecordNumber } from '@/core/records/numbering';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { ALL_BUILDINGS, APPOINTMENT_STATUSES, APPOINTMENT_TYPES, REGIONS, TIME_WINDOWS, isStreetAddressRegion } from '../constants';
import { appointmentEntity, blockedDateEntity, orderEntity, truckEntity } from '../entities';
import { P } from '../permissions';
import { blockedDateError, bookedOnlineNote, campusCategory, deliveryAfterPickupError, isClosedStatus, lateChangeFor, minNoticeError, storageExpiration } from '../rules';
import { brssAppointments, brssBlockedDates, brssOrders, brssTrucks, type AppointmentStatus, type AppointmentType } from '../schema';
import { feeCents, loadCatalog } from './catalog';
import { PAGE_SIZE, blankToNull, isManager, isUuid, likePattern, oneOf, optionalDay, optionalInt, optionalNumber, optionalOneOf, today } from './common';
import { addLine, findOrder, recalcOrder, type Order } from './orders';
import { deliver, templates } from './outbox';
import { loadSettings } from './settings';

export type Appointment = typeof brssAppointments.$inferSelect;

export async function findAppointment(s: Scope, id: string): Promise<Appointment> {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.id, id))).limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

async function loadBlocked(s: Scope, day: string) {
  return s.db.select().from(brssBlockedDates).where(and(s.where(brssBlockedDates), lte(brssBlockedDates.startDate, day), gte(brssBlockedDates.endDate, day)));
}

// ---- lists -----------------------------------------------------------------------------------

export type AppointmentFilters = { q?: string; from?: string; to?: string; status?: string; type?: string; building?: string; page?: number; limit?: number; tests?: boolean };

export async function queryAppointments(s: Scope, f: AppointmentFilters) {
  const conditions: (SQL | undefined)[] = [s.where(brssAppointments)];
  if (f.from) conditions.push(gte(brssAppointments.day, f.from));
  if (f.to) conditions.push(lte(brssAppointments.day, f.to));
  if (f.status === 'open') conditions.push(inArray(brssAppointments.status, ['unconfirmed', 'confirmed', 'truck_en_route']));
  else if (f.status && (APPOINTMENT_STATUSES as string[]).includes(f.status)) conditions.push(eq(brssAppointments.status, f.status as AppointmentStatus));
  if (f.type && (APPOINTMENT_TYPES as string[]).includes(f.type)) conditions.push(eq(brssAppointments.type, f.type as AppointmentType));
  if (f.building) conditions.push(eq(brssAppointments.building, f.building));
  if (!f.tests) conditions.push(or(sql`${brssOrders.isTest} is null`, eq(brssOrders.isTest, false)));
  const term = f.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    conditions.push(or(ilike(brssAppointments.appointmentNumber, pattern), ilike(brssAppointments.building, pattern), ilike(brssAppointments.contactName, pattern), ilike(brssOrders.orderNumber, pattern), ilike(sql`${customers.firstName} || ' ' || ${customers.lastName}`, pattern)));
  }
  const where = and(...conditions);
  const limit = f.limit ?? PAGE_SIZE;
  const base = () =>
    s.db
      .select({ appointment: brssAppointments, orderNumber: brssOrders.orderNumber, orderLocation: brssOrders.orderLocation, warehouseNotes: brssOrders.warehouseNotes, orderTypes: brssOrders.types, firstName: customers.firstName, lastName: customers.lastName, phone: customers.phone })
      .from(brssAppointments)
      .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
      .leftJoin(customers, eq(customers.id, brssAppointments.customerId));
  const rows = await base()
    .where(where)
    .orderBy(f.from ? asc(brssAppointments.day) : desc(brssAppointments.day), asc(sql`array_position(${sql.raw(`array[${TIME_WINDOWS.map((w) => `'${w}'`).join(',')}]`)}, ${brssAppointments.timeWindow})`), asc(brssAppointments.appointmentNumber))
    .limit(limit)
    .offset(((f.page ?? 1) - 1) * limit);
  const [count] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssAppointments).leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId)).leftJoin(customers, eq(customers.id, brssAppointments.customerId)).where(where);
  return { rows, total: count?.n ?? 0 };
}

export function listAppointments(ctx: BusinessContext, f: AppointmentFilters) {
  return withScope(ctx, P.ordersRead, (s) => queryAppointments(s, f));
}

export function getAppointmentDetail(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const appointment = await findAppointment(s, id);
    const order = appointment.orderId ? await findOrder(s, appointment.orderId) : null;
    const trucks = await s.db.select().from(brssTrucks).where(s.where(brssTrucks)).orderBy(asc(brssTrucks.name));
    const settings = await loadSettings(s);
    const catalog = await loadCatalog(s);
    return { appointment, order, trucks, settings, fees: { reschedule: feeCents(catalog, 'late_reschedule'), cancel: feeCents(catalog, 'late_cancel'), noShow: feeCents(catalog, 'no_show') } };
  });
}

/** One week (Mon–Sun) of visits for the calendar, with blocked dates. */
export function calendarWeek(ctx: BusinessContext, monday: string, sunday: string, f: { type?: string; region?: string; cancelled?: boolean }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const conditions: (SQL | undefined)[] = [s.where(brssAppointments), gte(brssAppointments.day, monday), lte(brssAppointments.day, sunday)];
    if (!f.cancelled) conditions.push(ne(brssAppointments.status, 'cancelled'));
    if (f.type && (APPOINTMENT_TYPES as string[]).includes(f.type)) conditions.push(eq(brssAppointments.type, f.type as AppointmentType));
    if (f.region) conditions.push(eq(brssAppointments.region, f.region));
    const rows = await s.db
      .select({ id: brssAppointments.id, day: brssAppointments.day, timeWindow: brssAppointments.timeWindow, type: brssAppointments.type, status: brssAppointments.status, building: brssAppointments.building, region: brssAppointments.region, contactName: brssAppointments.contactName, estimatedBoxes: brssAppointments.estimatedBoxes, estimatedNonBoxed: brssAppointments.estimatedNonBoxed, orderNumber: brssOrders.orderNumber, firstName: customers.firstName, lastName: customers.lastName })
      .from(brssAppointments)
      .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
      .leftJoin(customers, eq(customers.id, brssAppointments.customerId))
      .where(and(...conditions, or(sql`${brssOrders.isTest} is null`, eq(brssOrders.isTest, false))))
      .orderBy(asc(brssAppointments.day), asc(brssAppointments.building))
      .limit(2000);
    const blocked = await s.db.select().from(brssBlockedDates).where(and(s.where(brssBlockedDates), lte(brssBlockedDates.startDate, sunday), gte(brssBlockedDates.endDate, monday)));
    return { rows, blocked };
  });
}

// ---- booking ---------------------------------------------------------------------------------

export type AppointmentInput = {
  type: string;
  day?: string;
  timeWindow?: string;
  region?: string;
  building?: string;
  room?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  zip?: string;
  elevator?: boolean;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  netId?: string;
  classYear?: string;
  estimatedBoxes?: string;
  estimatedNonBoxed?: string;
  packingEstimateHours?: string;
  notes?: string;
  truckId?: string;
  /** A manager books anyway on a blocked date or inside the minimum notice. */
  override?: boolean;
  /** "Booked online: N boxes, M non-boxed items." in front of the notes. */
  bookedOnline?: boolean;
};

function placeFields(raw: AppointmentInput) {
  const region = optionalOneOf(raw.region, REGIONS, 'a region');
  const building = blankToNull(raw.building, 80);
  if (building && !ALL_BUILDINGS.includes(building)) throw new ValidationError('Choose a building from the list.');
  const address1 = blankToNull(raw.address1, 200);
  if (region && isStreetAddressRegion(region) && !address1) throw new ValidationError('This region needs a street address.');
  return { region, building, room: blankToNull(raw.room, 20), address1, address2: blankToNull(raw.address2, 200), city: blankToNull(raw.city, 80), state: blankToNull(raw.state, 40), zip: blankToNull(raw.zip, 10) };
}

/** The date rules for a visit on this day. Managers can override the first two, never the third. */
export async function checkDateRules(s: Scope, input: { order: Order | null; id: string | null; type: AppointmentType; status: AppointmentStatus; day: string | null; timeWindow: string | null; building: string | null; override: boolean }): Promise<void> {
  if (!input.day) return;
  const settings = await loadSettings(s);
  const canOverride = input.override && isManager(s.ctx);
  if (!canOverride) {
    if (settings.enforceMinNotice) {
      const error = minNoticeError({ day: input.day, today: today(), minNoticeDays: settings.minNoticeDays });
      if (error) throw new ValidationError(`${error}${isManager(s.ctx) ? ' Tick "Book anyway" to override.' : ''}`);
    }
    if (settings.enforceBlockedDates) {
      const error = blockedDateError({ day: input.day, window: input.timeWindow, building: input.building, blocked: await loadBlocked(s, input.day) });
      if (error) throw new ValidationError(`${error}${isManager(s.ctx) ? ' Tick "Book anyway" to override.' : ''}`);
    }
  }
  if (input.order) {
    const others = await s.db.select({ id: brssAppointments.id, type: brssAppointments.type, status: brssAppointments.status, day: brssAppointments.day }).from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, input.order.id)));
    const error = deliveryAfterPickupError({ orderTypes: input.order.types, visit: { id: input.id, type: input.type, status: input.status, day: input.day }, others });
    if (error) throw new ValidationError(error);
  }
}

/** `quiet`: no email yet (a website order still waiting for its card). */
export async function createAppointmentInScope(s: Scope, order: Order, raw: AppointmentInput, options: { quiet?: boolean } = {}): Promise<Appointment> {
  if (order.status === 'cancelled' || order.status === 'closed') throw new ValidationError(`Order ${order.orderNumber} is ${order.status}: reopen it to book a visit.`);
  const type = oneOf(raw.type, APPOINTMENT_TYPES, 'the kind of visit');
  const day = optionalDay(raw.day, 'The date');
  if (!day) throw new ValidationError('Choose the date.');
  const timeWindow = oneOf(raw.timeWindow, TIME_WINDOWS, 'a time window');
  const place = placeFields(raw);
  await checkDateRules(s, { order, id: null, type, status: 'unconfirmed', day, timeWindow, building: place.building, override: !!raw.override });
  const [customer] = order.customerId ? await s.db.select().from(customers).where(and(s.where(customers, 'include'), eq(customers.id, order.customerId))).limit(1) : [];
  const boxes = optionalInt(raw.estimatedBoxes, 'Boxes');
  const nonBoxed = optionalInt(raw.estimatedNonBoxed, 'Non-boxed items');
  const notes = blankToNull(raw.notes, 255);
  const [number] = await nextRecordNumber(s, appointmentEntity, brssAppointments.appointmentNumber, 'AP');
  const appointment = await createRecord(s, appointmentEntity, {
    appointmentNumber: number,
    orderId: order.id,
    customerId: order.customerId,
    type,
    status: 'unconfirmed',
    day,
    timeWindow,
    ...place,
    elevator: !!raw.elevator,
    contactName: blankToNull(raw.contactName, 120) ?? (customer ? `${customer.firstName} ${customer.lastName}`.trim() : null),
    contactEmail: blankToNull(raw.contactEmail, 200) ?? customer?.email ?? null,
    contactPhone: blankToNull(raw.contactPhone, 40) ?? customer?.phone ?? null,
    netId: blankToNull(raw.netId, 40)?.toLowerCase() ?? order.netId,
    classYear: blankToNull(raw.classYear, 10),
    estimatedBoxes: boxes,
    estimatedNonBoxed: nonBoxed,
    packingEstimateHours: optionalNumber(raw.packingEstimateHours, 'Packing estimate'),
    notes: raw.bookedOnline ? bookedOnlineNote(boxes ?? 0, nonBoxed ?? 0, notes) : notes,
    truckId: isUuid(raw.truckId) ? raw.truckId : null,
  });
  // The first visit decides On-Campus or Off-Campus (a Counter order stays Counter).
  if (!order.campusCategory) {
    const category = campusCategory(place.building, place.region);
    if (category) await updateRecord(s, orderEntity, order.id, { campusCategory: category });
  }
  if (!options.quiet) await announceAppointment(s, appointment, order.orderNumber);
  return appointment;
}

/** "We received your request": sent when a visit is booked (or, on the website, once it is paid). */
export async function announceAppointment(s: Scope, appointment: Appointment, orderNumber: string): Promise<void> {
  await deliver(s, { channel: 'email', to: appointment.contactEmail, orderId: appointment.orderId, appointmentId: appointment.id, ...templates.appointmentBooked(appointment, orderNumber) });
}

export function createAppointment(ctx: BusinessContext, orderId: string, raw: AppointmentInput) {
  return withScope(ctx, P.appointmentsManage, async (s) => createAppointmentInScope(s, await findOrder(s, orderId), raw));
}

/** Edits the place, contact, estimates, notes and truck (not the date: use reschedule). */
export function updateAppointment(ctx: BusinessContext, id: string, raw: AppointmentInput) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const before = await findAppointment(s, id);
    const type = oneOf(raw.type, APPOINTMENT_TYPES, 'the kind of visit');
    const order = before.orderId ? await findOrder(s, before.orderId) : null;
    if (type !== before.type) await checkDateRules(s, { order, id, type, status: before.status, day: before.day, timeWindow: before.timeWindow, building: before.building, override: true });
    return updateRecord(s, appointmentEntity, id, {
      type,
      ...placeFields(raw),
      elevator: !!raw.elevator,
      contactName: blankToNull(raw.contactName, 120),
      contactEmail: blankToNull(raw.contactEmail, 200),
      contactPhone: blankToNull(raw.contactPhone, 40),
      estimatedBoxes: optionalInt(raw.estimatedBoxes, 'Boxes'),
      estimatedNonBoxed: optionalInt(raw.estimatedNonBoxed, 'Non-boxed items'),
      packingEstimateHours: optionalNumber(raw.packingEstimateHours, 'Packing estimate'),
      notes: blankToNull(raw.notes, 255),
      truckId: isUuid(raw.truckId) ? raw.truckId : null,
    });
  });
}

// ---- status steps ----------------------------------------------------------------------------

/**
 * What happens to the order when a visit is completed: a completed PICKUP on a storage order
 * starts the storage (effective date = the visit's date, set once, never overwritten).
 */
export async function afterCompleted(s: Scope, appointment: Appointment): Promise<void> {
  if (!appointment.orderId || appointment.type !== 'pickup') return;
  const order = await findOrder(s, appointment.orderId);
  if (!order.types.includes('storage') || order.storageEffectiveDate) return;
  const effective = appointment.day ?? today();
  await updateRecord(s, orderEntity, order.id, { storageEffectiveDate: effective, storageExpirationDate: storageExpiration(effective, order.storageTermMonths) });
}

/** Unconfirmed → Confirmed → Truck En Route → Completed (managers may also step back). */
export function setAppointmentStatus(ctx: BusinessContext, id: string, rawStatus: string) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const status = oneOf(rawStatus, APPOINTMENT_STATUSES, 'a status');
    const before = await findAppointment(s, id);
    if (before.status === status) return before;
    if (status === 'cancelled' || status === 'no_show') throw new ValidationError('Use Cancel or No-show: they apply the fee rules.');
    const order = before.orderId ? await findOrder(s, before.orderId) : null;
    // Un-cancelling brings the visit back under the date rules.
    if (before.status === 'cancelled') await checkDateRules(s, { order, id, type: before.type, status, day: before.day, timeWindow: before.timeWindow, building: before.building, override: true });
    const closed = isClosedStatus(status);
    const after = await updateRecord(s, appointmentEntity, id, { status, lockedAt: closed ? (before.lockedAt ?? new Date()) : null, completedAt: status === 'completed' ? (before.completedAt ?? new Date()) : null });
    if (status === 'completed') await afterCompleted(s, after);
    if (status === 'confirmed' && order) await deliver(s, { channel: 'email', to: after.contactEmail, orderId: order.id, appointmentId: id, ...templates.appointmentConfirmed(after, order.orderNumber) });
    return after;
  });
}

/**
 * The fee line a late change adds, unpaid. Where "Charge late fees to the saved card" is on, the
 * action charges it afterwards (services/payments.ts chargeLinesToSavedCard), as Salesforce did.
 */
async function addLateFee(s: Scope, order: Order, appointment: Appointment, kind: 'late_reschedule' | 'late_cancel' | 'no_show', fee: number): Promise<string | null> {
  if (fee <= 0) return null;
  const catalog = await loadCatalog(s);
  const product = catalog.byRole[kind];
  const line = await addLine(s, order.id, { productId: product?.id ?? null, description: `${product?.name ?? 'Fee'}: ${appointment.appointmentNumber} on ${appointment.day ?? 'no date'}`, unitPriceCents: fee, kind, automatic: true, appointmentId: appointment.id, serviceDate: today() });
  await recalcOrder(s, order.id);
  return line.id;
}

/**
 * Moves a visit. Inside 48 hours of the start it is a late change: the $25 fee (plus tax) is
 * added to the order unless a manager waives it. The status goes back to Unconfirmed.
 */
export function rescheduleAppointment(ctx: BusinessContext, id: string, raw: { day?: string; timeWindow?: string; waiveFee?: boolean; override?: boolean }, now: Date = new Date()) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const before = await findAppointment(s, id);
    if (isClosedStatus(before.status)) throw new ValidationError(`This visit is closed (${before.status.replace('_', ' ')}). Book a new visit instead.`);
    const day = optionalDay(raw.day, 'The new date');
    if (!day) throw new ValidationError('Choose the new date.');
    const timeWindow = oneOf(raw.timeWindow, TIME_WINDOWS, 'a time window');
    if (day === before.day && timeWindow === before.timeWindow) throw new ValidationError('That is the date and time it already has.');
    const order = before.orderId ? await findOrder(s, before.orderId) : null;
    await checkDateRules(s, { order, id, type: before.type, status: 'unconfirmed', day, timeWindow, building: before.building, override: !!raw.override });
    const settings = await loadSettings(s);
    const catalog = await loadCatalog(s);
    const late = lateChangeFor({ now, day: before.day, window: before.timeWindow, lateHours: settings.lateChangeHours, feeCents: feeCents(catalog, 'late_reschedule') });
    const fee = raw.waiveFee ? 0 : late.feeCents;
    const after = await updateRecord(s, appointmentEntity, id, { day, timeWindow, status: 'unconfirmed' });
    let feeLineId: string | null = null;
    if (order) {
      feeLineId = await addLateFee(s, order, before, 'late_reschedule', fee);
      await deliver(s, { channel: 'email', to: after.contactEmail, orderId: order.id, appointmentId: id, ...templates.appointmentMoved(after, order.orderNumber, fee) });
    }
    return { appointment: after, late: late.late, feeCents: fee, feeLineId, orderId: order?.id ?? null };
  });
}

/**
 * Cancels a visit. Inside 48 hours: the $65 late-cancellation fee (plus tax) unless waived.
 * If it was the order's only live visit and nothing was completed, the open order is cancelled too.
 */
export function cancelAppointment(ctx: BusinessContext, id: string, raw: { waiveFee?: boolean }, now: Date = new Date()) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const before = await findAppointment(s, id);
    if (isClosedStatus(before.status)) throw new ValidationError(`This visit is already ${before.status.replace('_', ' ')}.`);
    const settings = await loadSettings(s);
    const catalog = await loadCatalog(s);
    const late = lateChangeFor({ now, day: before.day, window: before.timeWindow, lateHours: settings.lateChangeHours, feeCents: feeCents(catalog, 'late_cancel') });
    const fee = raw.waiveFee ? 0 : late.feeCents;
    const after = await updateRecord(s, appointmentEntity, id, { status: 'cancelled', lockedAt: new Date() });
    let orderCancelled = false;
    let feeLineId: string | null = null;
    if (before.orderId) {
      const order = await findOrder(s, before.orderId);
      feeLineId = await addLateFee(s, order, before, 'late_cancel', fee);
      const others = await s.db.select({ status: brssAppointments.status }).from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, order.id), ne(brssAppointments.id, id)));
      const anyLive = others.some((o) => !isClosedStatus(o.status));
      const anyCompleted = others.some((o) => o.status === 'completed');
      if (!anyLive && !anyCompleted && order.status === 'open' && fee === 0) {
        await updateRecord(s, orderEntity, order.id, { status: 'cancelled' });
        orderCancelled = true;
      }
      await deliver(s, { channel: 'email', to: after.contactEmail, orderId: order.id, appointmentId: id, ...templates.appointmentCancelled(after, order.orderNumber, fee) });
    }
    return { appointment: after, late: late.late, feeCents: fee, orderCancelled, feeLineId, orderId: before.orderId };
  });
}

/** No-show (crew or manager): the visit is closed and the $65 fee (plus tax) goes on the order, unpaid. */
export async function markNoShowInScope(s: Scope, appointment: Appointment, waiveFee = false): Promise<{ feeCents: number; feeLineId: string | null; orderId: string | null }> {
  if (isClosedStatus(appointment.status)) throw new ValidationError(`This visit is closed (${appointment.status.replace('_', ' ')}). To change anything on it, contact a manager.`);
  if (appointment.type === 'supplies') throw new ValidationError('A supplies drop-off cannot be a no-show.');
  const catalog = await loadCatalog(s);
  const fee = waiveFee && isManager(s.ctx) ? 0 : feeCents(catalog, 'no_show');
  const after = await updateRecord(s, appointmentEntity, appointment.id, { status: 'no_show', lockedAt: new Date() });
  let feeLineId: string | null = null;
  if (appointment.orderId) {
    const order = await findOrder(s, appointment.orderId);
    feeLineId = await addLateFee(s, order, appointment, 'no_show', fee);
    await deliver(s, { channel: 'email', to: after.contactEmail, orderId: order.id, appointmentId: appointment.id, ...templates.noShow(after, order.orderNumber, fee) });
  }
  return { feeCents: fee, feeLineId, orderId: appointment.orderId };
}

export function markNoShow(ctx: BusinessContext, id: string, waiveFee: boolean) {
  return withScope(ctx, P.appointmentsManage, async (s) => markNoShowInScope(s, await findAppointment(s, id), waiveFee));
}

// ---- blocked dates and trucks ----------------------------------------------------------------

export function listBlockedDates(ctx: BusinessContext, from: string) {
  return withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssBlockedDates).where(and(s.where(brssBlockedDates), gte(brssBlockedDates.endDate, from))).orderBy(asc(brssBlockedDates.startDate)).limit(500));
}

export function addBlockedDate(ctx: BusinessContext, raw: { startDate?: string; endDate?: string; windows?: string[]; buildings?: string[]; reason?: string }) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const startDate = optionalDay(raw.startDate, 'The first day');
    if (!startDate) throw new ValidationError('Choose the day to block.');
    const endDate = optionalDay(raw.endDate, 'The last day') ?? startDate;
    if (endDate < startDate) throw new ValidationError('The last day cannot be before the first.');
    const windows = (raw.windows ?? []).filter((w) => (TIME_WINDOWS as readonly string[]).includes(w));
    const buildings = (raw.buildings ?? []).filter((b) => ALL_BUILDINGS.includes(b));
    const allDay = windows.length === 0 || windows.length === TIME_WINDOWS.length;
    return createRecord(s, blockedDateEntity, { startDate, endDate, allDay, windows: allDay ? [] : windows, buildings, reason: blankToNull(raw.reason, 200) });
  });
}

export function removeBlockedDate(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.appointmentsManage, (s) => archiveRecord(s, blockedDateEntity, id));
}

export function listTrucks(ctx: BusinessContext) {
  return withScope(ctx, P.crewUse, (s) => s.db.select().from(brssTrucks).where(s.where(brssTrucks)).orderBy(asc(brssTrucks.name)));
}

export function saveTruck(ctx: BusinessContext, id: string | null, raw: { name?: string; crew?: string; isActive?: boolean }) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const name = blankToNull(raw.name, 80);
    if (!name) throw new ValidationError('Enter the truck name.');
    const values = { name, crew: blankToNull(raw.crew, 200), isActive: raw.isActive !== false };
    return id ? updateRecord(s, truckEntity, id, values) : createRecord(s, truckEntity, values);
  });
}
