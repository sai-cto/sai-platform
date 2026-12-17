/** The managers' side of the resident portal: what they change is what the resident sees, and the other way round. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { desc } from 'drizzle-orm';
import { notifications } from '@/core/db/schema/tenant';
import { withScope } from '@/core/db/scope';
import { P, permissions } from '@/modules/sare/permissions';
import { archiveRecord } from '@/core/records/records';
import { personEntity } from '@/modules/sare/entities';
import { residentForEmail } from '@/modules/sare/portal/access';
import { listSessions } from '@/modules/sare/portal/auth';
import { saveAutopay } from '@/modules/sare/portal/autopay';
import { addTestMethod, listMethods } from '@/modules/sare/portal/methods';
import { moneyFor } from '@/modules/sare/portal/payments';
import { loadBalance } from '@/modules/sare/portal/balance';
import { createRequest, orderPhoto, photosOf } from '@/modules/sare/portal/maintenance';
import { orderThread, replyAsResident, startConversation, writeAboutOrder } from '@/modules/sare/portal/messages';
import { filterAccess, portalAccess, setPortalAccess } from '@/modules/sare/portal/office-accounts';
import { setRentShares, updateContact } from '@/modules/sare/portal/office-people';
import { settingsDefaults } from '@/modules/sare/settings';
import { getLeaseDetail } from '@/modules/sare/services/leases';
import { getWorkOrder } from '@/modules/sare/services/maintenance';
import { cleanUp, household, office, portalSettings, resident } from './sare-portal-helpers';

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const request = (leaseId: string) => ({ leaseId, category: 'heat', urgency: 'urgent', description: 'The radiator in the bedroom is cold.', entry: 'call_first', entryNotes: 'Cat inside', shared: false });

/** Desk staff with the permissions they start with: no money, no files, no messages. */
const desk = async () => ({ ...(await office()), permissions: new Set(permissions.filter((p) => p.defaultForStaff).map((p) => p.key)) });

const officeMail = async (subject: string) => {
  const ctx = await office();
  const rows = await withScope(ctx, 'notifications.read', (s) => s.db.select().from(notifications).where(s.where(notifications)).orderBy(desc(notifications.createdAt)).limit(20));
  return rows.filter((r) => r.recipient === 'desk@example.com' && r.subject.includes(subject));
};

beforeAll(() => portalSettings({ officeEmail: 'desk@example.com' }));
afterAll(cleanUp);

describe('contact details', () => {
  it('moves the sign-in to the new email and ends the old one', async () => {
    const home = await household([{ role: 'resident' }]);
    const ctx = await office();
    const next = `new.${home.people[0].email}`;
    await updateContact(ctx, home.people[0].id, { email: next.toUpperCase(), phone: '607-555-0123' });
    const found = await withScope(ctx, P.propertiesRead, async (s) => [await residentForEmail(s, home.people[0].email), await residentForEmail(s, next)]);
    expect(found[0]).toBeNull();
    expect(found[1]?.person.phone).toBe('607-555-0123');
  });

  it('saved accounts and autopay follow someone to their new email; the password and open sessions do not', async () => {
    const home = await household([{ role: 'resident' }]);
    const before = await resident(home.people[0].email);
    const bank = await addTestMethod(before, 'bank');
    await saveAutopay(before, { leaseId: home.leaseId, methodId: bank.id, dayOfMonth: 3, maxCents: null });
    const next = `moved.${home.people[0].email}`;
    await updateContact(await office(), home.people[0].id, { email: next, phone: '' });
    expect(await listSessions(before)).toEqual([]);
    const after = await resident(next);
    expect(after.account.id).toBe(before.account.id);
    expect(after.account.passwordHash).toBeNull();
    expect((await moneyFor(after, after.leases[0])).autopay).toMatchObject({ status: 'active', methodId: bank.id });
  });

  it('nobody inherits the saved accounts of whoever had their email before', async () => {
    const [gone, arriving] = [await household([{ role: 'resident' }]), await household([{ role: 'resident' }])];
    const old = await resident(gone.people[0].email);
    await addTestMethod(old, 'bank');
    const staff = await office();
    await withScope(staff, P.recordsWrite, (s) => archiveRecord(s, personEntity, gone.people[0].id));
    await updateContact(staff, arriving.people[0].id, { email: gone.people[0].email, phone: '' });
    expect(await listMethods(await resident(gone.people[0].email))).toEqual([]);
  });

  it('never gives two different people the same email', async () => {
    const [a, b] = [await household([{ role: 'resident' }]), await household([{ role: 'resident' }])];
    await expect(updateContact(await office(), a.people[0].id, { email: b.people[0].email, phone: '' })).rejects.toThrow('already uses that email');
  });

  it('refuses staff who may not edit records', async () => {
    const home = await household([{ role: 'resident' }]);
    await expect(updateContact(await desk(), home.people[0].id, { email: 'x@example.com', phone: '' })).rejects.toThrow();
  });
});

describe('rent shares', () => {
  it('takes shares that add up to the rent, and clears them again', async () => {
    const home = await household([{ role: 'resident' }, { role: 'resident' }], { rentCents: 200000, billed: false });
    const ctx = await office();
    const [a, b] = home.people;
    expect(await setRentShares(ctx, home.leaseId, new Map([[a.id, 120000], [b.id, 80000]]))).toBe(true);
    const second = await resident(b.email);
    const balance = await withScope(second.ctx, P.moneyRead, (s) => loadBalance(s, second.leases[0], settingsDefaults));
    expect(balance.separate).toBe(true);
    expect(await setRentShares(ctx, home.leaseId, new Map())).toBe(false);
    const { parties } = await withScope(ctx, P.propertiesRead, (s) => getLeaseDetail(s, home.leaseId));
    expect(parties.every((p) => p.rentShareCents === null)).toBe(true);
  });

  it('refuses shares that miss the rent, leave someone out or name a stranger', async () => {
    const home = await household([{ role: 'resident' }, { role: 'resident' }], { rentCents: 200000 });
    const stranger = await household([{ role: 'resident' }]);
    const ctx = await office();
    const [a, b] = home.people;
    await expect(setRentShares(ctx, home.leaseId, new Map([[a.id, 100000], [b.id, 90000]]))).rejects.toThrow('add up to');
    await expect(setRentShares(ctx, home.leaseId, new Map([[a.id, 200000]]))).rejects.toThrow('every resident');
    await expect(setRentShares(ctx, home.leaseId, new Map([[a.id, 100000], [stranger.people[0].id, 100000]]))).rejects.toThrow('not on this lease');
    await expect(setRentShares(ctx, stranger.leaseId, new Map())).rejects.toThrow('Only one resident');
  });
});

describe('repairs and messages', () => {
  it('puts a request with its photo in the managers’ queue, emails the office, and carries the answer back', async () => {
    const home = await household([{ role: 'resident' }]);
    const r = await resident(home.people[0].email);
    const id = await createRequest(r, request(home.leaseId), [{ filename: 'radiator.png', contentType: 'image/png', bytes: new Uint8Array(PIXEL) }]);

    const ctx = await office();
    const { order } = await withScope(ctx, P.maintenanceRead, (s) => getWorkOrder(s, id));
    expect(order).toMatchObject({ status: 'new', priority: 'urgent', entryPermission: 'call_first', residentId: r.person.id });
    expect((await officeMail(`#${order.number}`))[0].body).toContain(`/console/sare/sandbox/app/maintenance/${id}`);

    const staff = await desk();
    const [photo] = await withScope(staff, P.maintenanceRead, (s) => photosOf(s, id));
    expect((await orderPhoto(staff, photo.id)).contentType).toBe('image/png');

    await writeAboutOrder(ctx, order, 'We will be there at 2.');
    expect((await orderThread(ctx, order)).map((m) => m.body)).toEqual(['We will be there at 2.']);
  });

  it('emails the office about a new message and a reply', async () => {
    const home = await household([{ role: 'resident' }]);
    const r = await resident(home.people[0].email);
    const subject = `Bike room ${home.unitId.slice(0, 8)}`;
    const id = await startConversation(r, { subject, body: 'Is there one?' });
    await replyAsResident(r, id, 'For two bikes.');
    expect(await officeMail(subject)).toHaveLength(2);
  });
});

describe('who can sign in', () => {
  it('lists people on running leases and switches one off and on', async () => {
    const home = await household([{ role: 'resident' }, { role: 'cosigner', signsFor: 0 }]);
    await resident(home.people[0].email);
    const ctx = await office();
    const mine = async () => (await withScope(ctx, P.portalRead, portalAccess)).filter((r) => r.leaseId === home.leaseId);
    const rows = await mine();
    expect(filterAccess(rows, 'joined')).toHaveLength(1);
    expect(filterAccess(rows, 'waiting')).toHaveLength(1);
    const accountId = filterAccess(rows, 'joined')[0].accountId!;
    await setPortalAccess(ctx, accountId, false);
    expect(filterAccess(await mine(), 'off')).toHaveLength(1);
    await expect(resident(home.people[0].email)).rejects.toThrow();
    await setPortalAccess(ctx, accountId, true);
    expect(filterAccess(await mine(), 'off')).toHaveLength(0);
  });
});
