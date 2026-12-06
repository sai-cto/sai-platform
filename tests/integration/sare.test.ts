/**
 * SA Real Estate services against the real database and the seeded demo building (fake data, the
 * same test mode has): six apartments and a shop in the middle of a lease year, with next year
 * partly leased. Five apartments are let (three on notice, two not), one is vacant, the shop is
 * vacant; three of the apartments on notice have a lease for next year, one still out for signing.
 */
import { describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { applicationEntity } from '@/modules/sare/entities';
import { P } from '@/modules/sare/permissions';
import { dashboardSummary, nextYearOf, occupancyOf } from '@/modules/sare/services/dashboard';
import { getLeaseDetail, getPerson, getUnitDetail, listLeases, listPeople, pageOf } from '@/modules/sare/services/leases';
import { listApplications, listShowings, setApplicationStatus } from '@/modules/sare/services/leasing';
import { createWorkOrder, getWorkOrder, listVendors, listWorkOrders, updateWorkOrder } from '@/modules/sare/services/maintenance';
import { leaseLedger, loadDelinquency } from '@/modules/sare/services/money';
import { loadPortfolio, today } from '@/modules/sare/services/portfolio';
import { addDeduction, removeDeduction, turnoverBoard } from '@/modules/sare/services/turnover';
import { USERS, ctxFor } from './helpers';

const admin = () => ctxFor(USERS.sareAdmin, 'sare');
const staff = () => ctxFor(USERS.sareStaff, 'sare');
const DEMO_RENTS = [189500, 195000, 249500, 359000, 365000];
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

async function portfolio() {
  return withScope(await admin(), P.propertiesRead, (s) => loadPortfolio(s));
}
const unitNamed = async (name: string) => (await portfolio()).units.find((u) => u.unit.name === name)!;

describe('sare: the portfolio today and next lease year', () => {
  it('counts occupancy and the rent roll from the leases people live under now', async () => {
    const { units } = await portfolio();
    const all = occupancyOf(units);
    expect(all.units).toBe(7);
    expect(all.occupied).toBe(5);
    expect(all.vacant).toBe(2);
    expect(all.rentCents).toBe(sum(DEMO_RENTS));
  });

  it('a vacant unit has no active lease and collects no rent', async () => {
    const vacant = await unitNamed('A302');
    expect(vacant.active).toBeNull();
    expect(vacant.activeName).toBeNull();
  });

  it('sorts each apartment into where it stands for next year', async () => {
    const { units } = await portfolio();
    const year = nextYearOf(units.filter((u) => u.property.kind === 'residential'));
    expect(year.units).toBe(6);
    expect(year.signed.map((u) => u.unit.name).sort()).toEqual(['A101', 'A102', 'A201']);
    expect(year.outForSigning).toBe(1);
    expect(year.staying).toEqual([]);
    expect(year.undecided.map((u) => u.unit.name).sort()).toEqual(['A202', 'A301']);
    expect(year.vacant.map((u) => u.unit.name)).toEqual(['A302']);
    expect(year.openOnNotice).toEqual([]);
    expect(year.leased).toBe(3);
  });

  it('the dashboard summary agrees with the portfolio and hides money when asked', async () => {
    const ctx = await admin();
    const withMoney = await withScope(ctx, P.propertiesRead, (s) => dashboardSummary(s, { withMoney: true, withLeasing: true }));
    expect(withMoney.all.occupied).toBe(5);
    expect(withMoney.residential.units).toBe(6);
    expect(withMoney.commercial.units).toBe(1);
    expect(withMoney.moveIns).toBe(3);
    expect(withMoney.delinquency).not.toBeNull();
    const without = await withScope(ctx, P.propertiesRead, (s) => dashboardSummary(s, { withMoney: false, withLeasing: false }));
    expect(without.delinquency).toBeNull();
    expect(without.applicationsOpen).toBe(0);
  });
});

describe('sare: leases and people', () => {
  it('a unit page shows the lease now, the lease next year and the residents with their co-signer', async () => {
    const { unit } = await unitNamed('A202');
    const detail = await withScope(await admin(), P.propertiesRead, (s) => getUnitDetail(s, unit.id));
    const active = detail.leases.find((l) => l.status === 'current')!;
    const parties = detail.parties.get(active.id)!;
    expect(parties.map((p) => p.role)).toEqual(['resident', 'resident', 'cosigner']);
    expect(parties[0].isPrimary).toBe(true);
    const cosigner = parties.find((p) => p.role === 'cosigner')!;
    expect(cosigner.cosignsForId).toBe(parties[0].personId);
  });

  it('lists leases by standing and finds them by unit or resident name', async () => {
    const ctx = await admin();
    const list = (filter: { status?: string; q?: string }) => withScope(ctx, P.propertiesRead, (s) => listLeases(s, { ...filter, page: 1 }));
    expect((await list({})).total).toBe(5);
    expect((await list({ status: 'notice' })).total).toBe(3);
    expect((await list({ status: 'future' })).total).toBe(3);
    expect((await list({ status: 'past' })).total).toBe(1);
    expect((await list({ status: 'all', q: 'A202' })).rows.every((r) => r.unitName === 'A202')).toBe(true);
    expect((await list({ q: 'nobody-by-this-name' })).total).toBe(0);
  });

  it('finds a person and the leases they are on', async () => {
    const ctx = await admin();
    const { rows, total } = await withScope(ctx, P.propertiesRead, (s) => listPeople(s, { role: 'cosigner', page: 1 }));
    expect(total).toBeGreaterThanOrEqual(1);
    const person = await withScope(ctx, P.propertiesRead, (s) => getPerson(s, rows[0].person.id));
    expect(person.leases[0].role).toBe('cosigner');
  });

  it('answers "not found" for a lease, unit or person that does not exist', async () => {
    const ctx = await admin();
    const missing = '00000000-0000-4000-8000-000000000000';
    await expect(withScope(ctx, P.propertiesRead, (s) => getLeaseDetail(s, missing))).rejects.toBeInstanceOf(NotFoundError);
    await expect(withScope(ctx, P.propertiesRead, (s) => getUnitDetail(s, missing))).rejects.toBeInstanceOf(NotFoundError);
    await expect(withScope(ctx, P.propertiesRead, (s) => getPerson(s, missing))).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('sare: ids and page numbers from the URL', () => {
  it('treats anything that is not an id as "not found", not as a server error', async () => {
    const ctx = await admin();
    await expect(withScope(ctx, P.propertiesRead, (s) => getLeaseDetail(s, 'not-an-id'))).rejects.toBeInstanceOf(NotFoundError);
    await expect(withScope(ctx, P.propertiesRead, (s) => getUnitDetail(s, "1' or '1'='1"))).rejects.toBeInstanceOf(NotFoundError);
    await expect(withScope(ctx, P.maintenanceRead, (s) => getWorkOrder(s, ''))).rejects.toBeInstanceOf(NotFoundError);
    expect(() => removeDeduction(ctx, 'nope')).toThrow(NotFoundError);
  });

  it('reads a page number, and falls back to page 1 for nonsense or a huge number', () => {
    expect(pageOf('3')).toBe(3);
    expect(pageOf(undefined)).toBe(1);
    expect(pageOf('0')).toBe(1);
    expect(pageOf('-2')).toBe(1);
    expect(pageOf('abc')).toBe(1);
    expect(pageOf('1e21')).toBe(1);
  });
});

describe('sare: money (view only)', () => {
  it('one resident owes this month: delinquency shows that lease and nothing else', async () => {
    const result = await withScope(await admin(), P.moneyRead, (s) => loadDelinquency(s));
    expect(result.totals.residents.owedCents).toBe(195000);
    expect(result.totals.residents.count).toBe(1);
    expect(result.totals.residents.aging.current).toBe(195000);
    expect(result.totals.former.owedCents).toBe(0);
    expect(result.rows[0].unitName).toBe('A102');
    expect(result.stillCurrentInAppFolio.count).toBe(0);
  });

  it('a lease ledger keeps a running balance of charges less payments', async () => {
    const behind = await unitNamed('A102');
    const ledger = await withScope(await admin(), P.moneyRead, (s) => leaseLedger(s, behind.active!.id));
    expect(ledger.chargedCents).toBe(2 * 195000);
    expect(ledger.paidCents).toBe(195000);
    expect(ledger.owedTodayCents).toBe(195000);
    expect(ledger.lines.at(-1)!.balanceCents).toBe(195000);
    expect(ledger.lines.every((line) => line.day <= today())).toBe(true);
  });

  it('Real Estate Staff cannot see money', async () => {
    const ctx = await staff();
    await expect(withScope(ctx, P.moneyRead, (s) => loadDelinquency(s))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('sare: maintenance', () => {
  it('shows open work orders first and counts them', async () => {
    const list = await withScope(await admin(), P.maintenanceRead, (s) => listWorkOrders(s, { page: 1 }));
    expect(list.rows.every((r) => !['completed', 'canceled'].includes(r.order.status))).toBe(true);
    expect(list.rows[0].order.priority).toBe('urgent');
    expect(list.openCount).toBe(list.total);
    expect(list.allCount).toBeGreaterThan(list.openCount);
  });

  it('staff can open a work order; it gets the next number and starts as New', async () => {
    const ctx = await staff();
    const { unit } = await unitNamed('A301');
    const first = await createWorkOrder(ctx, { unitId: unit.id, description: 'Test: window does not close.', priority: 'normal', type: 'resident' });
    const second = await createWorkOrder(ctx, { unitId: unit.id, description: 'Test: closet door off its track.', priority: 'low', type: 'internal' });
    expect(first.status).toBe('new');
    expect(Number(second.number)).toBe(Number(first.number) + 1);
    expect(first.propertyId).toBe(unit.propertyId);
  });

  it('refuses a work order with no unit or no description', async () => {
    const ctx = await admin();
    const { unit } = await unitNamed('A301');
    await expect(async () => createWorkOrder(ctx, { unitId: '', description: 'Something', priority: 'normal', type: 'resident' })).rejects.toThrow('Choose a unit');
    await expect(async () => createWorkOrder(ctx, { unitId: unit.id, description: ' ', priority: 'normal', type: 'resident' })).rejects.toThrow('Say what needs doing');
    await expect(createWorkOrder(ctx, { unitId: '00000000-0000-4000-8000-000000000000', description: 'Something', priority: 'normal', type: 'resident' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('completing a work order stamps today; reopening clears it', async () => {
    const ctx = await admin();
    const { unit } = await unitNamed('A301');
    const order = await createWorkOrder(ctx, { unitId: unit.id, description: 'Test: light out.', priority: 'normal', type: 'resident' });
    const blank = { assignee: '', vendorId: '', scheduledOn: '', statusNotes: '' };
    const done = await updateWorkOrder(ctx, order.id, { ...blank, status: 'completed', assignee: 'Test Staff' });
    expect(done.completedOn).toBe(today());
    expect(done.assignee).toBe('Test Staff');
    const reopened = await updateWorkOrder(ctx, order.id, { ...blank, status: 'waiting' });
    expect(reopened.completedOn).toBeNull();
  });

  it('scheduling needs a date, and a vendor must be one on the list', async () => {
    const ctx = await admin();
    const { unit } = await unitNamed('A301');
    const order = await createWorkOrder(ctx, { unitId: unit.id, description: 'Test: tap drips.', priority: 'normal', type: 'resident' });
    const blank = { assignee: '', vendorId: '', scheduledOn: '', statusNotes: '' };
    await expect(updateWorkOrder(ctx, order.id, { ...blank, status: 'scheduled' })).rejects.toThrow('Give the date');
    await expect(async () => updateWorkOrder(ctx, order.id, { ...blank, status: 'scheduled', scheduledOn: '2026-02-30' })).rejects.toThrow('must be a real date');
    await expect(updateWorkOrder(ctx, order.id, { ...blank, status: 'assigned', vendorId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow('Choose a vendor');
    const [vendor] = await withScope(ctx, P.maintenanceRead, (s) => listVendors(s));
    const scheduled = await updateWorkOrder(ctx, order.id, { ...blank, status: 'scheduled', scheduledOn: today(), vendorId: vendor.id });
    expect(scheduled.vendorId).toBe(vendor.id);
    expect((await withScope(ctx, P.maintenanceRead, (s) => getWorkOrder(s, order.id))).order.scheduledOn).toBe(today());
  });
});

describe('sare: leasing', () => {
  it('lists applications in progress, with the co-signer naming the student', async () => {
    const ctx = await admin();
    const list = await withScope(ctx, P.leasingRead, (s) => listApplications(s, { page: 1 }));
    expect(list.total).toBeGreaterThanOrEqual(1);
    const all = await withScope(ctx, P.leasingRead, (s) => listApplications(s, { status: 'all', group: '1', page: 1 }));
    expect(all.rows.some((r) => r.application.cosignerFor === 'Example Applicant One')).toBe(true);
  });

  it('a manager can decide an application; staff cannot see leasing by default', async () => {
    const ctx = await admin();
    const { rows } = await withScope(ctx, P.leasingRead, (s) => listApplications(s, { status: 'all', page: 1 }));
    const updated = await setApplicationStatus(ctx, rows[0].application.id, 'approved');
    expect(updated.status).toBe('approved');
    await setApplicationStatus(ctx, rows[0].application.id, 'decision_pending');
    await expect(async () => setApplicationStatus(ctx, rows[0].application.id, 'converted')).rejects.toThrow('Choose a status');
    await expect(setApplicationStatus(ctx, '00000000-0000-4000-8000-000000000000', 'approved')).rejects.toBeInstanceOf(NotFoundError);
    const staffCtx = await staff();
    await expect(withScope(staffCtx, P.leasingRead, (s) => listApplications(s, { page: 1 }))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('an application that has become a lease can no longer be decided', async () => {
    const ctx = await admin();
    const { rows } = await withScope(ctx, P.leasingRead, (s) => listApplications(s, { status: 'all', page: 1 }));
    const id = rows[0].application.id;
    await withScope(ctx, P.leasingWrite, (s) => updateRecord(s, applicationEntity, id, { status: 'converted' }));
    await expect(setApplicationStatus(ctx, id, 'denied')).rejects.toThrow('already become a lease');
    await withScope(ctx, P.leasingWrite, (s) => updateRecord(s, applicationEntity, id, { status: 'decision_pending' }));
  });

  it('the dashboard counts applications in progress the same way the Leasing page does', async () => {
    const ctx = await admin();
    const list = await withScope(ctx, P.leasingRead, (s) => listApplications(s, { page: 1 }));
    const summary = await withScope(ctx, P.propertiesRead, (s) => dashboardSummary(s, { withMoney: false, withLeasing: true }));
    expect(summary.applicationsOpen).toBe(list.openCount);
  });

  it('splits showings into those ahead and those past', async () => {
    const ctx = await admin();
    const ahead = await withScope(ctx, P.leasingRead, (s) => listShowings(s, { page: 1 }));
    const past = await withScope(ctx, P.leasingRead, (s) => listShowings(s, { when: 'past', page: 1 }));
    expect(ahead.rows.every((r) => r.showing.at! >= new Date(Date.now() - 60_000))).toBe(true);
    expect(past.rows.every((r) => r.showing.at! < new Date())).toBe(true);
    expect(ahead.aheadCount).toBe(ahead.total);
  });
});

describe('sare: turnover and deposits', () => {
  it('the board lists the apartments whose lease ends before next year, and the future leases', async () => {
    const board = await withScope(await admin(), P.propertiesRead, (s) => turnoverBoard(s));
    expect(board.moveOuts.map((m) => m.state.unit.name).sort()).toEqual(['A101', 'A102', 'A201', 'A202', 'A301']);
    expect(board.moveOuts.filter((m) => m.reRented)).toHaveLength(3);
    expect(board.moveIns).toHaveLength(3);
    expect(board.depositsHeldCents).toBe(sum(DEMO_RENTS));
  });

  it('the dashboard counts the same move-outs and move-ins as the board', async () => {
    const ctx = await admin();
    const board = await withScope(ctx, P.propertiesRead, (s) => turnoverBoard(s));
    const summary = await withScope(ctx, P.propertiesRead, (s) => dashboardSummary(s, { withMoney: false, withLeasing: false }));
    expect(summary.moveOuts).toBe(board.moveOuts.length);
    expect(summary.moveIns).toBe(board.moveIns.length);
  });

  it('records a deduction, refuses one above the deposit, and removes one', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A201')).active!;
    const deduction = await addDeduction(ctx, lease.id, { description: 'Test: cleaning', amount: '150.00' });
    expect(deduction.amountCents).toBe(15000);
    await expect(addDeduction(ctx, lease.id, { description: 'Test: too much', amount: '99999' })).rejects.toThrow('above the deposit held');
    await expect(async () => addDeduction(ctx, lease.id, { description: 'Test', amount: 'abc' })).rejects.toThrow('Enter the amount in dollars');
    await expect(async () => addDeduction(ctx, lease.id, { description: 'Test', amount: '0' })).rejects.toThrow('more than zero');
    const detail = await withScope(ctx, P.propertiesRead, (s) => getLeaseDetail(s, lease.id));
    expect(detail.deductions.map((d) => d.id)).toContain(deduction.id);
    await removeDeduction(ctx, deduction.id);
    const after = await withScope(ctx, P.propertiesRead, (s) => getLeaseDetail(s, lease.id));
    expect(after.deductions.map((d) => d.id)).not.toContain(deduction.id);
  });

  it('Real Estate Staff cannot record a deposit deduction', async () => {
    const lease = (await unitNamed('A201')).active!;
    await expect(addDeduction(await staff(), lease.id, { description: 'Test', amount: '10' })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
