/**
 * BRSS crew app (Part 5), against the real database. What is checked:
 *   - a crew member sees and works on ONLY the visits a manager put them on, on the visit's day;
 *     every other visit is "not found" to every crew page and change, and taking someone off a
 *     visit takes their access away at once
 *   - managers put one or more of the business's people on a visit; nobody else can, and only
 *     the business's own active members can be chosen
 *   - the console's staff app is for managers only; crew have the field portal, and the console
 *     sends them there
 *   - after signing in, only a path on this site (/console or /field) is followed
 * Fake people only (example.com).
 */
import { describe, expect, it } from 'vitest';
import { safeReturnPath } from '@/core/auth/return-path';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { getModule } from '@/core/modules/registry';
import { cancelAppointment, createAppointment } from '@/modules/brss/services/appointments';
import { today } from '@/modules/brss/services/common';
import {
  addVisitItems,
  answerPacking,
  completeVisit,
  crewEnRoute,
  crewNoShow,
  getVisit,
  markDelivered,
  recordVisitPayment,
  setVisitLocations,
  visitCardOptions,
  visitsOn,
} from '@/modules/brss/services/crew';
import { MAX_CREW, crewChoices, myComingVisits, setAppointmentCrew } from '@/modules/brss/services/crew-assignments';
import { crewPreview } from '@/modules/brss/services/crew';
import { createOrder } from '@/modules/brss/services/orders';
import { returnUrl } from '@/modules/brss/services/payments';
import { addDays } from '@/modules/brss/rules';
import { fieldHomeFor } from '@/server/field-home';
import { USERS, ctxFor } from './helpers';

const admin = () => ctxFor(USERS.brssAdmin, 'brss');
const crew = () => ctxFor(USERS.brssStaff, 'brss');
const newHire = () => ctxFor(USERS.brssNewHire, 'brss');

let counter = 0;
const tag = () => `${Date.now().toString(36)}f${(counter += 1)}`;

async function booked(day: string) {
  const manager = await admin();
  const t = tag();
  const order = await createOrder(manager, { firstName: 'Crew', lastName: `Test${t}`, email: `brss.crew.${t}@example.com`, types: ['storage'], storageTermMonths: '4' });
  return createAppointment(manager, order.id, { type: 'pickup', day, timeWindow: '9 AM - 11 AM', region: 'North Campus', building: 'Risley', room: '7', override: true });
}

describe('BRSS crew see only the visits they are on', () => {
  it('lists and opens only today’s visits they are on; every change to another visit is “not found”', async () => {
    const manager = await admin();
    const me = await crew();
    const mine = await booked(today());
    const notMine = await booked(today());
    const mineTomorrow = await booked(addDays(today(), 1));
    await setAppointmentCrew(manager, mine.id, [me.actor.id!]);
    await setAppointmentCrew(manager, mineTomorrow.id, [me.actor.id!]);

    const list = await visitsOn(me);
    expect(list.rows.some((r) => r.appointment.id === mine.id)).toBe(true);
    expect(list.rows.some((r) => r.appointment.id === notMine.id)).toBe(false);
    expect(list.rows.every((r) => r.appointment.crewUserIds.includes(me.actor.id!))).toBe(true);
    expect((await getVisit(me, mine.id)).crew).toContain('Shay BRSS-Staff');

    // A manager sees every visit of the day.
    const all = await visitsOn(manager);
    expect(all.rows.some((r) => r.appointment.id === notMine.id)).toBe(true);

    for (const id of [notMine.id, mineTomorrow.id]) {
      const refused: [string, () => Promise<unknown>][] = [
        ['open', () => getVisit(me, id)],
        ['en route', () => crewEnRoute(me, id)],
        ['add items', () => addVisitItems(me, id, { type: 'standard_box', weight: '20' })],
        ['packing answer', () => answerPacking(me, id, { answer: 'no' })],
        ['locations', () => setVisitLocations(me, id, { articleIds: [], warehouse: 'Mecklenburg' })],
        ['record payment', () => recordVisitPayment(me, id, { method: 'cash', key: `k-${tag()}` })],
        ['card options', () => visitCardOptions(me, id)],
        ['complete', () => completeVisit(me, id)],
        ['delivered', () => markDelivered(me, id)],
        ['no show', () => crewNoShow(me, id)],
      ];
      for (const [what, call] of refused) await expect(call(), what).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it('taking someone off a visit takes their access away at once', async () => {
    const manager = await admin();
    const me = await crew();
    const visit = await booked(today());
    await setAppointmentCrew(manager, visit.id, [me.actor.id!, manager.actor.id!]);
    expect((await getVisit(me, visit.id)).crew).toEqual(expect.arrayContaining(['Shay BRSS-Staff', 'Blake BRSS-Admin']));

    await setAppointmentCrew(manager, visit.id, [manager.actor.id!]);
    await expect(getVisit(me, visit.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await visitsOn(me)).rows.some((r) => r.appointment.id === visit.id)).toBe(false);
  });

  it('a staff member without the crew permission sees no visits and cannot be put on one', async () => {
    const manager = await admin();
    const hire = await newHire();
    const visit = await booked(today());
    expect((await crewChoices(manager)).some((c) => c.userId === hire.actor.id)).toBe(false);
    await expect(setAppointmentCrew(manager, visit.id, [hire.actor.id!])).rejects.toThrow(/cannot use the crew app/);
    await expect(getVisit(hire, visit.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(visitsOn(hire)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('crew see the visits they are on in the next two weeks (to plan), not others and not cancelled ones', async () => {
    const manager = await admin();
    const me = await crew();
    const soon = await booked(addDays(today(), 3));
    const cancelled = await booked(addDays(today(), 4));
    const someoneElse = await booked(addDays(today(), 5));
    const tooFar = await booked(addDays(today(), 30));
    for (const v of [soon, cancelled, tooFar]) await setAppointmentCrew(manager, v.id, [me.actor.id!]);
    await cancelAppointment(manager, cancelled.id, { waiveFee: true });
    const ids = (await myComingVisits(me)).map((v) => v.id);
    expect(ids).toContain(soon.id);
    expect(ids).not.toContain(cancelled.id);
    expect(ids).not.toContain(someoneElse.id);
    expect(ids).not.toContain(tooFar.id);
  });
});

describe('BRSS managers put people on visits', () => {
  it('one or more of the business’s own active people; nobody else', async () => {
    const manager = await admin();
    const visit = await booked(addDays(today(), 2));
    const choices = await crewChoices(manager);
    const names = choices.map((c) => c.name);
    expect(names).toContain('Shay BRSS-Staff');
    expect(names).toContain('Blake BRSS-Admin');
    const hhmcStaff = await ctxFor(USERS.hhmcStaff, 'hhmc');
    expect(choices.some((c) => c.userId === hhmcStaff.actor.id)).toBe(false);

    const me = await crew();
    // Repeats count once.
    expect(await setAppointmentCrew(manager, visit.id, [me.actor.id!, me.actor.id!, manager.actor.id!])).toBe(2);
    await expect(setAppointmentCrew(manager, visit.id, [hhmcStaff.actor.id!])).rejects.toThrow(/no longer a member/);
    await expect(setAppointmentCrew(manager, visit.id, ['not-an-id'])).rejects.toBeInstanceOf(ValidationError);
    await expect(setAppointmentCrew(manager, visit.id, Array.from({ length: MAX_CREW + 1 }, () => crypto.randomUUID()))).rejects.toThrow(/At most/);
  });

  it('crew cannot put anyone on a visit or see the list of people to choose from', async () => {
    const me = await crew();
    const visit = await booked(today());
    await expect(setAppointmentCrew(me, visit.id, [me.actor.id!])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(crewChoices(me)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getVisit(me, visit.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('BRSS crew have their own app; the console is for managers', () => {
  it('every staff-app page needs a manager permission; the field portal holds the crew pages', async () => {
    const me = await crew();
    const mod = getModule('brss')!;
    for (const route of mod.portals.staff.routes) expect(me.permissions.has(route.permission), route.path || 'home').toBe(false);
    const field = mod.portals.field!;
    expect(field.routes.map((r) => r.path).sort()).toEqual(['', 'as/:userId', 'card-return/:id', 'find-item', 'visits/:id']);
    // Every crew page is open to crew, except a manager's look at the app as one crew member.
    for (const route of field.routes)
      expect(me.permissions.has(route.permission), route.path || 'home').toBe(route.path !== 'as/:userId');
    expect((await admin()).permissions.has(field.routes.find((r) => r.path === 'as/:userId')!.permission)).toBe(true);
  });

  it('the console sends crew to their app, and nobody else', async () => {
    expect(await fieldHomeFor(await crew())).toBe('/field/brss');
    expect(await fieldHomeFor(await admin())).toBeNull();
    expect(await fieldHomeFor(await ctxFor(USERS.hhmcStaff, 'hhmc'))).toBeNull();
  });

  it('after a card page, crew come back to their app and the office to the console', async () => {
    expect(returnUrl(await crew(), 'abc')).toMatch(/\/field\/brss\/card-return\/abc\?/);
    expect(returnUrl(await admin(), 'abc')).toMatch(/\/console\/brss\/live\/app\/card-return\/abc\?/);
  });
});

describe('where to go after signing in', () => {
  it('follows only a path on this site under /console or /field', () => {
    expect(safeReturnPath('/field/brss')).toBe('/field/brss');
    expect(safeReturnPath('/field/brss/test')).toBe('/field/brss/test');
    expect(safeReturnPath('/console/hhmc')).toBe('/console/hhmc');
    for (const bad of ['https://evil.example/field/brss', '//evil.example', '/field/../admin', '/\\evil', '/elsewhere', '/field/brss?x=1', '', null, 42, `/field/${'a'.repeat(300)}`])
      expect(safeReturnPath(bad), String(bad)).toBe('/console');
  });
});

describe('BRSS managers see the crew app as one crew member', () => {
  it('shows exactly what that person sees: their visits today and coming up, nobody else’s', async () => {
    const manager = await admin();
    const me = await crew();
    const mine = await booked(today());
    const notMine = await booked(today());
    const coming = await booked(addDays(today(), 3));
    await setAppointmentCrew(manager, mine.id, [me.actor.id!]);
    await setAppointmentCrew(manager, coming.id, [me.actor.id!]);

    const view = await crewPreview(manager, me.actor.id!);
    expect(view.member.name).toBe('Shay BRSS-Staff');
    // The same lists the crew member gets themselves.
    expect(view.rows.map((r) => r.appointment.id).sort()).toEqual((await visitsOn(me)).rows.map((r) => r.appointment.id).sort());
    expect(view.coming.map((r) => r.id)).toEqual((await myComingVisits(me)).map((r) => r.id));
    expect(view.rows.map((r) => r.appointment.id)).toContain(mine.id);
    expect(view.rows.map((r) => r.appointment.id)).not.toContain(notMine.id);
    expect(view.coming.map((r) => r.id)).toContain(coming.id);
  });

  it('is for managers only, and only for this business’s crew', async () => {
    const me = await crew();
    const manager = await admin();
    // Crew cannot look at a coworker's app, or their own through this page.
    await expect(crewPreview(me, me.actor.id!)).rejects.toThrow(ForbiddenError);
    // Someone who cannot use the crew app, someone from another business, or nonsense: "not found".
    const newHire = (await ctxFor(USERS.brssNewHire, 'brss')).actor.id!;
    const hhmcStaff = (await ctxFor(USERS.hhmcStaff, 'hhmc')).actor.id!;
    for (const id of [newHire, hhmcStaff, '00000000-0000-4000-8000-000000000000', 'not-an-id']) {
      await expect(crewPreview(manager, id), id).rejects.toThrow(NotFoundError);
    }
    // People of another business cannot even open BRSS.
    await expect(ctxFor(USERS.hhmcAdmin, 'brss')).rejects.toThrow(NotFoundError);
  });
});
