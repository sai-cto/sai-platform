/** The life of a lease in the console: added, signed, moved in, on notice, renewed, ended, and who is on it. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope, type Scope } from '@/core/db/scope';
import { ForbiddenError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { leaseEntity } from '@/modules/sare/entities';
import { P } from '@/modules/sare/permissions';
import { addDays } from '@/modules/sare/rules';
import { sareLeases, sareLedgerEntries, type LeaseStatus } from '@/modules/sare/schema';
import { addPerson, makeRentHolder, removePerson } from '@/modules/sare/services/lease-people';
import { rollLeasesInScope } from '@/modules/sare/services/lease-rollover';
import { addLease, cancelLease, giveNotice, moveIn, moveOut, renewLease, updateTerms, withdrawNotice, type TermsInput } from '@/modules/sare/services/lease-tools';
import { partiesOf, type Party } from '@/modules/sare/services/leases';
import { today } from '@/modules/sare/services/portfolio';
import { USERS, asOwner, ctxFor } from './helpers';
import { cleanUp, household, office, portalSettings, resident, type Household } from './sare-portal-helpers';

const DAY = today();
const made: string[] = [];
const read = async <T>(fn: (s: Scope) => Promise<T>) => withScope(await office(), P.propertiesRead, fn);
const leaseOf = async (id: string) => (await read((s) => s.db.select().from(sareLeases).where(eq(sareLeases.id, id))))[0];
const people = async (id: string): Promise<Party[]> => (await read((s) => partiesOf(s, [id]))).get(id) ?? [];
const linesOf = (id: string) => read((s) => s.db.select().from(sareLedgerEntries).where(eq(sareLedgerEntries.leaseId, id)));

const terms = (changes: Partial<TermsInput> = {}): TermsInput => ({ startDate: addDays(DAY, 400), endDate: addDays(DAY, 764), rent: '1900', deposit: '1900', signing: 'none', notes: '', ...changes });
const someone = (key: string) => ({ firstName: 'New', lastName: `Resident ${key}`, email: `${key}.${Date.now()}@example.com`, phone: '' });
async function add(unitId: string, changes: Partial<TermsInput> = {}, person = someone('a')) {
  const lease = await addLease(await office(), { ...terms(changes), unitId, person });
  made.push(lease.id);
  return lease;
}
/** A lease people live under now, ending in 200 days. */
const living = (members: Parameters<typeof household>[0] = [{ role: 'resident' }], billed = false): Promise<Household> => household(members, { billed, endDate: addDays(DAY, 200) });
const onlyAfter = (home: Household, days = 1) => ({ startDate: addDays(DAY, 200 + days), endDate: addDays(DAY, 560) });

beforeAll(() => portalSettings());
afterAll(async () => {
  await asOwner(async (sql) => {
    await sql`update sare_people set archived_at = now() where id in (select person_id from sare_lease_parties where lease_id = any(${made}))`;
    await sql`update sare_lease_parties set archived_at = now() where lease_id = any(${made})`;
    await sql`update sare_leases set archived_at = now() where id = any(${made})`;
  });
  await cleanUp();
});

describe('sare lease tools: a new lease', () => {
  it('is future until it starts, with its resident holding the rent', async () => {
    const home = await living();
    const lease = await add(home.unitId);
    expect(lease).toMatchObject({ status: 'future', rentCents: 190000, depositCents: 190000, signing: null, afKey: null });
    expect((await people(lease.id)).map((p) => [p.role, p.isPrimary])).toEqual([['resident', true]]);
  });

  it('is current at once when it is signed and has started', async () => {
    const home = await household([{ role: 'resident' }], { billed: false, status: 'past', endDate: addDays(DAY, -40) });
    const lease = await add(home.unitId, { startDate: addDays(DAY, -10), endDate: '', signing: 'on_file' });
    expect(lease).toMatchObject({ status: 'current', moveIn: addDays(DAY, -10), endDate: null });
  });

  it('cannot share a day with another lease on the unit', async () => {
    const home = await living();
    await expect(add(home.unitId, { startDate: addDays(DAY, 200) })).rejects.toThrow('already has a lease');
    await add(home.unitId, { startDate: addDays(DAY, 201) });
  });

  it('uses the person we already know by that name and email, and refuses somebody else’s email', async () => {
    const home = await living();
    const other = await living();
    const known = (await people(other.leaseId))[0].person;
    const lease = await add(home.unitId, {}, { firstName: known.firstName.toUpperCase(), lastName: known.lastName, email: known.email!, phone: '' });
    expect((await people(lease.id))[0].personId).toBe(known.id);
    await expect(add(home.unitId, { startDate: addDays(DAY, 900), endDate: '' }, { ...someone('x'), email: known.email! })).rejects.toThrow('already uses that email');
  });

  it('is not entered twice for the same person', async () => {
    const home = await living();
    const person = someone('twice');
    await add(home.unitId, {}, person);
    await expect(add(home.unitId, {}, person)).rejects.toThrow('already has a lease on this unit');
  });

  it('refuses dates and money that make no sense', async () => {
    const home = await living();
    await expect(add(home.unitId, { endDate: addDays(DAY, 300) })).rejects.toThrow('end after it starts');
    await expect(add(home.unitId, { rent: 'lots' })).rejects.toThrow('monthly rent');
    await expect(add(home.unitId, { startDate: '2027-02-31' })).rejects.toThrow('Choose a date');
    await expect(add(home.unitId, { startDate: '2020-01-01', endDate: '2020-12-31' })).rejects.toThrow('already ended');
  });

  it('needs a manager who may see money', async () => {
    const home = await living();
    const ctx = await office();
    const blind = { ...ctx, permissions: new Set([...ctx.permissions].filter((p) => p !== P.moneyRead)) };
    await expect(addLease(blind, { ...terms(), unitId: home.unitId, person: someone('b') })).rejects.toThrow(ForbiddenError);
    await expect(giveNotice(blind, home.leaseId, { moveOut: addDays(DAY, 30), endsLease: true })).rejects.toThrow(ForbiddenError);
    await expect(addLease(await ctxFor(USERS.sareStaff, 'sare'), { ...terms(), unitId: home.unitId, person: someone('s') })).rejects.toThrow(ForbiddenError);
  });
});

describe('sare lease tools: notice, moving out and moving in', () => {
  it('keeps the lease and its rent running after a notice, and takes the notice back', async () => {
    const home = await living();
    const leaves = addDays(DAY, 30);
    expect(await giveNotice(await office(), home.leaseId, { moveOut: leaves, endsLease: false })).toEqual({ endDate: addDays(DAY, 200) });
    expect(await leaseOf(home.leaseId)).toMatchObject({ status: 'notice', moveOut: leaves });
    await withdrawNotice(await office(), home.leaseId);
    expect(await leaseOf(home.leaseId)).toMatchObject({ status: 'current', moveOut: null, endDate: addDays(DAY, 200) });
  });

  it('gives back the end the lease had before the notice: a date, or none', async () => {
    const [dated, monthly] = [await living(), await living()];
    await giveNotice(await office(), dated.leaseId, { moveOut: addDays(DAY, 30), endsLease: true });
    await giveNotice(await office(), dated.leaseId, { moveOut: addDays(DAY, 20), endsLease: true });
    expect(await withdrawNotice(await office(), dated.leaseId)).toEqual({ endDate: addDays(DAY, 200) });
    await asOwner((sql) => sql`update sare_leases set end_date = null where id = ${monthly.leaseId}`);
    await giveNotice(await office(), monthly.leaseId, { moveOut: addDays(DAY, 30), endsLease: false });
    expect(await withdrawNotice(await office(), monthly.leaseId)).toEqual({ endDate: null });
    expect(await leaseOf(monthly.leaseId)).toMatchObject({ status: 'current', endDate: null, endBeforeNotice: null });
  });

  it('can end the lease on the day they leave', async () => {
    const home = await living();
    await giveNotice(await office(), home.leaseId, { moveOut: addDays(DAY, 30), endsLease: true });
    expect((await leaseOf(home.leaseId)).endDate).toBe(addDays(DAY, 30));
    await expect(giveNotice(await office(), home.leaseId, { moveOut: addDays(DAY, 31), endsLease: false })).rejects.toThrow('The lease ends on');
  });

  it('closes the lease on move-out only when its rent stops too', async () => {
    const early = await living();
    expect((await moveOut(await office(), early.leaseId, { day: DAY, endsLease: false })).over).toBe(false);
    expect((await leaseOf(early.leaseId)).status).toBe('notice');
    const done = await living();
    expect((await moveOut(await office(), done.leaseId, { day: DAY, endsLease: true })).over).toBe(true);
    expect(await leaseOf(done.leaseId)).toMatchObject({ status: 'past', moveOut: DAY, endDate: DAY });
    await expect(moveOut(await office(), done.leaseId, { day: DAY, endsLease: true })).rejects.toThrow('has a move-out');
  });

  it('does not record a move that has not happened', async () => {
    const home = await living();
    await expect(moveOut(await office(), home.leaseId, { day: addDays(DAY, 1), endsLease: true })).rejects.toThrow('give notice');
    await expect(moveIn(await office(), home.leaseId, addDays(DAY, 1))).rejects.toThrow('on the day it happens');
  });

  it('moves in only on a signed lease, once the unit is empty', async () => {
    const home = await living();
    const lease = await add(home.unitId, onlyAfter(home));
    await expect(moveIn(await office(), lease.id, DAY)).rejects.toThrow('not signed yet');
    await updateTerms(await office(), lease.id, terms({ ...onlyAfter(home), signing: 'signed' }));
    await expect(moveIn(await office(), lease.id, DAY)).rejects.toThrow('already has a lease');
    await moveOut(await office(), home.leaseId, { day: addDays(DAY, -1), endsLease: true });
    await moveIn(await office(), lease.id, DAY);
    expect(await leaseOf(lease.id)).toMatchObject({ status: 'current', moveIn: DAY });
  });
});

describe('sare lease tools: changing and cancelling', () => {
  it('changes the rent and clears shares that no longer add up', async () => {
    const home = await living([{ role: 'resident', share: 90000 }, { role: 'resident', share: 90000 }]);
    const lease = await leaseOf(home.leaseId);
    const same = terms({ startDate: lease.startDate!, endDate: lease.endDate!, rent: '1800', signing: 'signed' });
    expect((await updateTerms(await office(), home.leaseId, same)).sharesCleared).toBe(false);
    expect((await updateTerms(await office(), home.leaseId, { ...same, rent: '2000' })).sharesCleared).toBe(true);
    expect((await people(home.leaseId)).map((p) => p.rentShareCents)).toEqual([null, null]);
  });

  it('opens a lease again when it was ended too early', async () => {
    const home = await living();
    const lease = await leaseOf(home.leaseId);
    await moveOut(await office(), home.leaseId, { day: DAY, endsLease: true });
    await updateTerms(await office(), home.leaseId, terms({ startDate: lease.startDate!, endDate: addDays(DAY, 100), signing: 'signed' }));
    expect(await leaseOf(home.leaseId)).toMatchObject({ status: 'current', moveOut: null });
  });

  it('leaves a lease AppFolio still runs to AppFolio', async () => {
    const home = await living();
    await asOwner((sql) => sql`update sare_leases set af_key = ${`lease:${home.leaseId}`} where id = ${home.leaseId}`);
    const ctx = await office();
    await expect(giveNotice(ctx, home.leaseId, { moveOut: addDays(DAY, 5), endsLease: false })).rejects.toThrow('AppFolio still runs');
    await expect(addPerson(ctx, home.leaseId, { ...someone('p'), role: 'resident', cosignsForId: '' })).rejects.toThrow('AppFolio still runs');
    // The next lease on the unit can be made here all the same.
    const next = await renewLease(ctx, home.leaseId, { ...terms(onlyAfter(home)), partyIds: (await people(home.leaseId)).map((p) => p.id) });
    made.push(next.id);
    expect(next.afKey).toBeNull();
  });

  it('cancels a future lease, but not one with charges or people living there', async () => {
    const home = await living();
    const lease = await add(home.unitId, onlyAfter(home));
    await cancelLease(await office(), lease.id);
    expect((await leaseOf(lease.id)).archivedAt).not.toBeNull();
    await expect(cancelLease(await office(), home.leaseId)).rejects.toThrow('has not started');
    const charged = await household([{ role: 'resident' }], { status: 'future' });
    await expect(cancelLease(await office(), charged.leaseId)).rejects.toThrow('charges or payments');
  });
});

describe('sare lease tools: renewing', () => {
  it('makes next year’s lease for the people who stay and leaves this year’s alone', async () => {
    const home = await living([{ role: 'resident' }, { role: 'resident' }, { role: 'cosigner', signsFor: 1 }]);
    const [first, second, parent] = await people(home.leaseId);
    const input = terms(onlyAfter(home));
    await expect(renewLease(await office(), home.leaseId, { ...input, partyIds: [first.id, parent.id] })).rejects.toThrow('co-signs for someone who is not staying');
    await expect(renewLease(await office(), home.leaseId, { ...input, partyIds: [parent.id] })).rejects.toThrow('at least one resident');
    const next = await renewLease(await office(), home.leaseId, { ...input, partyIds: [second.id, parent.id] });
    made.push(next.id);
    expect((await people(next.id)).map((p) => [p.personId, p.role, p.isPrimary, p.cosignsForId])).toEqual([[second.personId, 'resident', true, null], [parent.personId, 'cosigner', false, second.personId]]);
    expect(await leaseOf(home.leaseId)).toMatchObject({ status: 'current', endDate: addDays(DAY, 200) });
    await expect(renewLease(await office(), home.leaseId, { ...input, partyIds: [second.id, parent.id] })).rejects.toThrow('already has a lease on this unit');
  });

  it('starts after this one ends', async () => {
    const home = await living();
    await expect(renewLease(await office(), home.leaseId, { ...terms(onlyAfter(home, 0)), partyIds: [] })).rejects.toThrow('must start after');
  });
});

describe('sare lease tools: who is on a lease', () => {
  it('adds a roommate and a co-signer', async () => {
    const home = await living([{ role: 'resident', share: 180000 }]);
    const added = await addPerson(await office(), home.leaseId, { ...someone('mate'), role: 'resident', cosignsForId: '' });
    expect(added.sharesCleared).toBe(true);
    const mate = (await people(home.leaseId)).find((p) => !p.isPrimary)!;
    await addPerson(await office(), home.leaseId, { ...someone('parent'), role: 'cosigner', cosignsForId: mate.personId });
    expect((await people(home.leaseId)).map((p) => p.role)).toEqual(['resident', 'resident', 'cosigner']);
    await expect(addPerson(await office(), home.leaseId, { ...someone('q'), role: 'cosigner', cosignsForId: crypto.randomUUID() })).rejects.toThrow('Choose a resident');
    await expect(addPerson(await office(), home.leaseId, { firstName: mate.person.firstName, lastName: mate.person.lastName, email: mate.person.email!, phone: '', role: 'occupant', cosignsForId: '' })).rejects.toThrow('already on this lease');
  });

  it('takes a roommate off with their co-signer, ends their portal access, and keeps what is owed', async () => {
    const home = await living([{ role: 'resident' }, { role: 'resident' }, { role: 'cosigner', signsFor: 1 }], true);
    const [holder, mate] = await people(home.leaseId);
    await expect(removePerson(await office(), home.leaseId, holder.id)).rejects.toThrow('They hold the rent');
    await makeRentHolder(await office(), home.leaseId, mate.id);
    // The rent already charged was in the first holder's name; it stays owed on the lease.
    expect(await removePerson(await office(), home.leaseId, holder.id)).toEqual({ sharesCleared: false, cosigners: 0 });
    expect((await people(home.leaseId)).map((p) => p.role)).toEqual(['resident', 'cosigner']);
    expect((await linesOf(home.leaseId)).map((l) => [l.personId, l.amountCents, l.paidCents])).toEqual([[mate.personId, home.rentCents, 0]]);
    await expect(resident(holder.person.email!)).rejects.toThrow();
    await expect(removePerson(await office(), home.leaseId, (await people(home.leaseId))[0].id)).rejects.toThrow('at least one resident');
  });

  it('does not let someone go who still owes their own part', async () => {
    const home = await living([{ role: 'resident', share: 90000 }, { role: 'resident', share: 90000 }], true);
    const mate = (await people(home.leaseId)).find((p) => !p.isPrimary)!;
    await expect(removePerson(await office(), home.leaseId, mate.id)).rejects.toThrow('still owe $900.00');
  });
});

describe('sare lease tools: the daily run', () => {
  const set = async (id: string, patch: { status?: LeaseStatus; startDate?: string; endDate?: string | null }) => withScope(await office(), P.recordsWrite, (s) => updateRecord(s, leaseEntity, id, patch));
  const roll = async (now = new Date()) => withScope(await office(), P.recordsWrite, (s) => rollLeasesInScope(s, now));

  it('ends this year’s lease and starts next year’s on the same day, once', async () => {
    const home = await living();
    const next = await add(home.unitId, { ...onlyAfter(home), signing: 'signed' });
    await set(home.leaseId, { endDate: addDays(DAY, -1) });
    await set(next.id, { startDate: DAY });
    expect(await roll()).toMatch(/started [1-9].*ended [1-9]/);
    expect(await leaseOf(home.leaseId)).toMatchObject({ status: 'past', moveOut: addDays(DAY, -1) });
    expect(await leaseOf(next.id)).toMatchObject({ status: 'current', moveIn: DAY });
    expect(await roll()).toBe('no lease to move along');
  });

  it('waits while somebody still lives there, and for a signature', async () => {
    const home = await living();
    const next = await add(home.unitId, { ...onlyAfter(home), signing: 'signed' });
    await set(next.id, { startDate: DAY });
    expect(await roll()).toContain('waiting for an earlier lease to end 1');
    expect((await leaseOf(next.id)).status).toBe('future');
    await updateTerms(await office(), next.id, terms({ ...onlyAfter(home), signing: 'out_for_signing' }));
    await set(home.leaseId, { status: 'past' });
    await set(next.id, { startDate: DAY });
    await roll();
    expect((await leaseOf(next.id)).status).toBe('future');
  });

  it('leaves leases AppFolio runs to the import', async () => {
    const home = await living();
    await asOwner((sql) => sql`update sare_leases set af_key = ${`lease:${home.leaseId}`}, end_date = ${addDays(DAY, -1)} where id = ${home.leaseId}`);
    await roll();
    expect((await leaseOf(home.leaseId)).status).toBe('current');
    await set(home.leaseId, { status: 'past' });
  });
});
