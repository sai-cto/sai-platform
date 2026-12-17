/**
 * Resident portal: signing in, and that nobody ever reaches another tenant's money, documents,
 * messages or repairs. Every service takes the signed-in resident, so these tests ask each one for
 * somebody else's record by its real id.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withScope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { leaseEntity, personEntity } from '@/modules/sare/entities';
import { P } from '@/modules/sare/permissions';
import { loadResident, ownLease, type Resident } from '@/modules/sare/portal/access';
import { newsFor, publishAnnouncement } from '@/modules/sare/portal/announcements';
import { accountForToken, createOpenLink, listSessions, requestCode, setPassword, signInForDemo, signInWithCode, signInWithOpenLink, signInWithPassword, signOut, signOutElsewhere } from '@/modules/sare/portal/auth';
import { documentsFor, openDocument, shareDocument } from '@/modules/sare/portal/documents';
import { portalAccountEntity } from '@/modules/sare/portal/entities';
import { cancelRequest, createRequest, listRequests, openRequest, requestPhoto, writeAboutRequest } from '@/modules/sare/portal/maintenance';
import { portalAccess } from '@/modules/sare/portal/office-accounts';
import { listConversations, officeInbox, openConversation, replyAsOffice, replyAsResident, startConversation } from '@/modules/sare/portal/messages';
import { addTestMethod, makeDefault, removeMethod } from '@/modules/sare/portal/methods';
import { listNotices, openNotice } from '@/modules/sare/portal/notices';
import { getPayment, leaseHistory, moneyFor, payNow } from '@/modules/sare/portal/payments';
import { saveContact, listContacts, removeContact } from '@/modules/sare/portal/profile';
import { answerOffer, offerRenewal } from '@/modules/sare/portal/renewals';
import { samplePdf } from '@/modules/sare/portal/seed';
import { sarePortalCodes } from '@/modules/sare/portal/schema';
import { addDays } from '@/modules/sare/rules';
import { today } from '@/modules/sare/services/portfolio';
import { cleanUp, household, office, portalCtx, portalSettings, resident, type Household } from './sare-portal-helpers';
import { systemContext } from './helpers';

const CODE = '246810';
vi.mock('@/modules/sare/portal/crypto', async (original) => ({ ...(await original<typeof import('@/modules/sare/portal/crypto')>()), newCode: () => '246810' }));

const pdf = (title: string) => ({ filename: `${title}.pdf`, contentType: 'application/pdf', bytes: samplePdf(title, ['Sample']) });
const PASSWORD = 'quiet-river-lantern';

let home: Household;
let other: Household;
let ana: Resident;
let stranger: Resident;

beforeAll(async () => {
  await portalSettings();
  home = await household([{ role: 'resident' }, { role: 'occupant' }]);
  other = await household([{ role: 'resident' }]);
  ana = await resident(home.people[0].email);
  stranger = await resident(other.people[0].email);
});
afterAll(cleanUp);

describe('resident portal: a manager opening it in test mode', () => {
  it('signs in as that resident, once, for two minutes', async () => {
    const ctx = await portalCtx();
    const { id, email } = home.people[0];
    const token = await createOpenLink(await office(), id);
    const opened = await signInWithOpenLink(ctx, token, 'Test');
    expect(opened.ok && (await accountForToken(ctx, opened.token))?.account.email).toBe(email);
    expect((await signInWithOpenLink(ctx, token, 'Test')).ok).toBe(false);
    const late = await createOpenLink(await office(), id);
    expect((await signInWithOpenLink(ctx, late, 'Test', new Date(Date.now() + 121_000))).ok).toBe(false);
    expect((await signInWithOpenLink(ctx, 'made-up-token', 'Test')).ok).toBe(false);
  });

  it('never works on live data, or for someone the office may not act for', async () => {
    const token = await createOpenLink(await office(), home.people[0].id);
    const live = { ...(await portalCtx()), environment: 'live' as const };
    expect((await signInWithOpenLink(live, token, 'Test')).ok).toBe(false);
    expect(() => createOpenLink(live, home.people[0].id)).toThrow('Only in test mode');
    const readOnly = { ...(await office()), permissions: new Set([P.portalRead]) };
    await expect(createOpenLink(readOnly, home.people[0].id)).rejects.toThrow();
    for (const id of ['nonsense', '00000000-0000-4000-8000-000000000000']) await expect(createOpenLink(await office(), id)).rejects.toThrow(ValidationError);
  });
});

describe('resident portal: signing in', () => {
  it('emails a code that works once', async () => {
    const ctx = await portalCtx();
    const { email } = other.people[0];
    await requestCode(ctx, ` ${email.toUpperCase()} `);
    const first = await signInWithCode(ctx, email, CODE, null);
    expect(first.ok).toBe(true);
    expect((await signInWithCode(ctx, email, CODE, null)).ok).toBe(false);
  });

  it('never keeps the code, in the code table or the stored email', async () => {
    const ctx = await portalCtx();
    const home2 = await household([{ role: 'resident' }]);
    await requestCode(ctx, home2.people[0].email);
    const [row] = await withScope(ctx, P.portalRead, (s) => s.db.select().from(sarePortalCodes).where(and(s.where(sarePortalCodes), eq(sarePortalCodes.email, home2.people[0].email))));
    expect(row.codeHash).not.toContain(CODE);
  });

  it('answers the same for an unknown email, and sends it nothing', async () => {
    const ctx = await portalCtx();
    await expect(requestCode(ctx, 'nobody@example.com')).resolves.toBeUndefined();
    const unknown = await signInWithCode(ctx, 'nobody@example.com', CODE, null);
    const wrong = await signInWithCode(ctx, home.people[0].email, '000000', null);
    expect(unknown).toEqual(wrong);
  });

  it('gives up on a code after five wrong tries', async () => {
    const ctx = await portalCtx();
    const { email } = home.people[0];
    await requestCode(ctx, email);
    for (let i = 0; i < 5; i++) expect((await signInWithCode(ctx, email, '111111', null)).ok).toBe(false);
    expect((await signInWithCode(ctx, email, CODE, null)).ok).toBe(false);
  });

  it('someone else asking for codes neither kills the resident’s code nor gets more guesses', async () => {
    const ctx = await portalCtx();
    const target = await household([{ role: 'resident' }, { role: 'resident' }]);
    const [a, b] = target.people.map((p) => p.email);
    for (let i = 0; i < 7; i++) await requestCode(ctx, a);
    const sent = await withScope(ctx, P.portalRead, (s) => s.db.$count(sarePortalCodes, and(s.where(sarePortalCodes), eq(sarePortalCodes.email, a))));
    expect(sent).toBe(5);
    expect((await signInWithCode(ctx, a, CODE, null)).ok).toBe(true);
    expect((await signInWithCode(ctx, a, CODE, null)).ok).toBe(false);

    for (let i = 0; i < 3; i++) await requestCode(ctx, b);
    for (let i = 0; i < 5; i++) await signInWithCode(ctx, b, '111111', null);
    expect((await signInWithCode(ctx, b, CODE, null)).ok).toBe(false);
  });

  it('an email two different people share opens nothing, for either of them', async () => {
    const ctx = await portalCtx();
    const [one, two] = [await household([{ role: 'resident' }]), await household([{ role: 'resident' }])];
    const before = await resident(one.people[0].email);
    await withScope(await office(), P.recordsWrite, (s) => updateRecord(s, personEntity, two.people[0].id, { email: one.people[0].email.toUpperCase() }));
    expect(await loadResident(ctx, before.account)).toBeNull();
    await requestCode(ctx, one.people[0].email);
    expect((await signInWithCode(ctx, one.people[0].email, CODE, null)).ok).toBe(false);
    const listed = await withScope(await office(), P.portalRead, portalAccess);
    expect(listed.filter((p) => p.sharesEmail).map((p) => p.personId).sort()).toEqual([one.people[0].id, two.people[0].id].sort());
    await withScope(await office(), P.recordsWrite, (s) => updateRecord(s, personEntity, two.people[0].id, { email: two.people[0].email }));
  });

  it('refuses an old code', async () => {
    const ctx = await portalCtx();
    const late = await household([{ role: 'resident' }]);
    await requestCode(ctx, late.people[0].email);
    expect((await signInWithCode(ctx, late.people[0].email, CODE, null, new Date(Date.now() + 11 * 60_000))).ok).toBe(false);
  });

  it('signs in with a password, signs other devices out when it changes, and locks after eight wrong tries', async () => {
    const ctx = await portalCtx();
    const mine = await household([{ role: 'resident' }]);
    const { email } = mine.people[0];
    const old = await signInForDemo(ctx, email, 'Old phone');
    const now = await signInForDemo(ctx, email, 'Laptop');
    if (!old.ok || !now.ok) throw new Error('could not sign in');
    const session = (await accountForToken(ctx, now.token))!;
    const r = (await loadResident(ctx, session.account))!;
    await expect(setPassword(r, session.sessionId, { current: '', next: 'short', again: 'short' })).rejects.toThrow(ValidationError);
    await setPassword(r, session.sessionId, { current: '', next: PASSWORD, again: PASSWORD });
    expect(await accountForToken(ctx, old.token)).toBeNull();
    expect(await accountForToken(ctx, now.token)).not.toBeNull();
    expect((await signInWithPassword(ctx, email, PASSWORD, null)).ok).toBe(true);
    for (let i = 0; i < 8; i++) expect((await signInWithPassword(ctx, email, 'not the password', null)).ok).toBe(false);
    expect((await signInWithPassword(ctx, email, PASSWORD, null)).ok).toBe(false);
    expect((await signInWithPassword(ctx, email, PASSWORD, null, new Date(Date.now() + 16 * 60_000))).ok).toBe(true);
  });

  it('ends a session on sign-out, after 7 idle days, and from another device', async () => {
    const ctx = await portalCtx();
    const { email } = other.people[0];
    const [a, b] = [await signInForDemo(ctx, email, 'A'), await signInForDemo(ctx, email, 'B')];
    if (!a.ok || !b.ok) throw new Error('could not sign in');
    expect(await accountForToken(ctx, a.token, new Date(Date.now() + 8 * 86_400_000))).toBeNull();
    const session = (await accountForToken(ctx, b.token))!;
    await signOutElsewhere(stranger, session.sessionId);
    expect(await accountForToken(ctx, a.token)).toBeNull();
    expect((await listSessions(stranger)).map((x) => x.device)).toEqual(['B']);
    await signOut(ctx, b.token);
    expect(await accountForToken(ctx, b.token)).toBeNull();
    expect(await accountForToken(ctx, 'made-up')).toBeNull();
  });

  it('lets in only people on a running, coming or recently ended lease', async () => {
    const ctx = await portalCtx();
    const recent = await household([{ role: 'resident' }], { status: 'past', endDate: addDays(today(), -30), billed: false });
    const longGone = await household([{ role: 'resident' }], { status: 'past', endDate: addDays(today(), -400), billed: false });
    expect((await signInForDemo(ctx, recent.people[0].email, null)).ok).toBe(true);
    expect((await signInForDemo(ctx, longGone.people[0].email, null)).ok).toBe(false);
  });

  it('closes at once when the account is disabled or the email on the record changes', async () => {
    const ctx = await portalCtx();
    const mine = await household([{ role: 'resident' }]);
    const signedIn = await signInForDemo(ctx, mine.people[0].email, null);
    if (!signedIn.ok) throw new Error('could not sign in');
    const { account } = (await accountForToken(ctx, signedIn.token))!;
    const staff = await office();
    await withScope(staff, P.recordsWrite, (s) => updateRecord(s, personEntity, mine.people[0].id, { email: `new.${mine.people[0].email}` }));
    expect(await loadResident(ctx, account)).toBeNull();
    await withScope(staff, P.recordsWrite, (s) => updateRecord(s, personEntity, mine.people[0].id, { email: mine.people[0].email }));
    expect(await loadResident(ctx, account)).not.toBeNull();
    await withScope(staff, P.portalWrite, (s) => updateRecord(s, portalAccountEntity, account.id, { disabledAt: new Date() }));
    expect(await accountForToken(ctx, signedIn.token)).toBeNull();
    expect((await signInForDemo(ctx, mine.people[0].email, null)).ok).toBe(false);
  });
});

describe('resident portal: nobody sees another tenant', () => {
  it('refuses another tenant’s lease, balance and history', async () => {
    expect(() => ownLease(stranger, home.leaseId)).toThrow(NotFoundError);
    expect(ana.leases.map((l) => l.id)).toEqual([home.leaseId]);
    expect(stranger.leases.map((l) => l.id)).toEqual([other.leaseId]);
    const history = await leaseHistory(stranger, stranger.leases[0]);
    expect(history).toHaveLength(1);
  });

  it('refuses another tenant’s payments, receipts and saved accounts', async () => {
    const method = await addTestMethod(ana, 'bank');
    const { paymentId } = await payNow(ana, { leaseId: home.leaseId, amountCents: 5000, methodId: method.id, key: crypto.randomUUID() });
    await expect(getPayment(stranger, paymentId)).rejects.toThrow(NotFoundError);
    await expect(payNow(stranger, { leaseId: other.leaseId, amountCents: 5000, methodId: method.id, key: crypto.randomUUID() })).rejects.toThrow('Choose how to pay.');
    await expect(payNow(stranger, { leaseId: home.leaseId, amountCents: 5000, methodId: method.id, key: crypto.randomUUID() })).rejects.toThrow(NotFoundError);
    await expect(makeDefault(stranger, method.id)).rejects.toThrow(ValidationError);
    await expect(removeMethod(stranger, method.id)).rejects.toThrow(ValidationError);
  });

  it('does not show an occupant the money', async () => {
    const occupant = await resident(home.people[1].email);
    await expect(moneyFor(occupant, occupant.leases[0])).rejects.toThrow(NotFoundError);
    await expect(leaseHistory(occupant, occupant.leases[0])).rejects.toThrow(NotFoundError);
  });

  it('shows roommates who pay separately only their own charges, and their co-signers the same', async () => {
    const flat = await household([{ role: 'resident', share: 100000 }, { role: 'resident', share: 80000 }, { role: 'cosigner', signsFor: 1 }, { role: 'cosigner' }]);
    const [one, two, signer, unknown] = await Promise.all(flat.people.map((p) => resident(p.email)));
    const due = async (r: Resident) => (await moneyFor(r, r.leases[0])).balance.dueCents;
    expect([await due(one), await due(two), await due(signer), await due(unknown)]).toEqual([100000, 80000, 80000, 0]);
    expect((await leaseHistory(two, two.leases[0])).map((l) => l.amountCents)).toEqual([80000]);
    expect(await leaseHistory(unknown, unknown.leases[0])).toEqual([]);
  });

  it('keeps a request private from roommates unless shared, and from everyone else always', async () => {
    const flat = await household([{ role: 'resident' }, { role: 'resident' }]);
    const [one, two] = await Promise.all(flat.people.map((p) => resident(p.email)));
    const ask = (shared: boolean) => createRequest(one, { leaseId: flat.leaseId, category: 'plumbing', urgency: 'normal', description: 'The kitchen tap drips all night.', entry: 'call_first', entryNotes: '', shared }, [{ filename: 'tap.png', contentType: 'image/png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]) }]);
    const [secret, shared] = [await ask(false), await ask(true)];
    expect((await listRequests(two)).map((x) => x.id)).toEqual([shared]);
    await expect(openRequest(two, secret)).rejects.toThrow(NotFoundError);
    const seen = await openRequest(two, shared);
    expect(seen.mine).toBe(false);
    await expect(writeAboutRequest(two, shared, 'Mine too')).rejects.toThrow(ValidationError);
    await expect(cancelRequest(two, shared)).rejects.toThrow(ValidationError);
    const [photo] = (await openRequest(one, secret)).photos;
    await expect(requestPhoto(one, photo.id)).resolves.toMatchObject({ contentType: 'image/png' });
    await expect(requestPhoto(two, photo.id)).rejects.toThrow(NotFoundError);
    for (const id of [secret, shared]) await expect(openRequest(stranger, id)).rejects.toThrow(NotFoundError);
  });

  it('counts a day’s requests whatever became of them, so cancelling makes no room', async () => {
    const busy = await resident((await household([{ role: 'resident' }])).people[0].email);
    const send = () => createRequest(busy, { leaseId: busy.leases[0].id, category: 'other', urgency: 'normal', description: 'A dripping tap in the kitchen', entry: 'call_first', entryNotes: '', shared: false }, []);
    for (let i = 0; i < 10; i++) await cancelRequest(busy, await send());
    await expect(send()).rejects.toThrow('a lot of requests today');
  });

  it('keeps conversations, notices and contacts to their owner', async () => {
    const id = await startConversation(ana, { subject: 'Parking', body: 'Is there a spot free?' });
    await expect(openConversation(stranger, id)).rejects.toThrow(NotFoundError);
    await expect(replyAsResident(stranger, id, 'Hello')).rejects.toThrow(NotFoundError);
    expect((await listConversations(stranger)).some((c) => c.conversation.id === id)).toBe(false);
    const [notice] = (await listNotices(ana)).rows;
    expect(await openNotice(stranger, notice.id)).toBe('');
    await saveContact(ana, null, { name: 'Pat Example', relationship: 'Parent', phone: '607-555-0123', email: '' });
    const [contact] = await listContacts(ana);
    await expect(saveContact(stranger, contact.id, { name: 'Changed', relationship: 'Parent', phone: '607-555-0123', email: '' })).rejects.toThrow(NotFoundError);
    await expect(removeContact(stranger, contact.id)).rejects.toThrow(NotFoundError);
  });

  it('shows a new message as unread to the other side until it is opened', async () => {
    const staff = await office();
    const id = await startConversation(ana, { subject: 'Bike room', body: 'Where do I get a key?' });
    const inbox = () => withScope(staff, P.portalRead, (s) => officeInbox(s, 'unread')).then((rows) => rows.find((x) => x.conversation.id === id));
    const mine = async () => (await listConversations(ana)).find((x) => x.conversation.id === id)!;
    expect(await inbox()).toMatchObject({ unread: true, lastBody: 'Where do I get a key?' });
    expect(await mine()).toMatchObject({ unread: false });
    await replyAsOffice(staff, id, 'At the front desk.');
    expect(await mine()).toMatchObject({ unread: true, lastBody: 'At the front desk.' });
    expect(await inbox()).toBeUndefined();
    await openConversation(ana, id);
    expect((await mine()).unread).toBe(false);
  });

  it('opens a lease only for the people on it, and building papers only for the building', async () => {
    const staff = await office();
    const lease = await shareDocument(staff, { title: 'Signed lease', kind: 'lease', audience: `lease:${home.leaseId}` }, pdf('lease'));
    const rules = await shareDocument(staff, { title: 'House rules', kind: 'policy', audience: `property:${home.propertyId}` }, pdf('rules'));
    await expect(shareDocument(staff, { title: 'Lease', kind: 'lease', audience: 'all' }, pdf('oops'))).rejects.toThrow(ValidationError);
    expect((await documentsFor(ana)).map((d) => d.id)).toEqual(expect.arrayContaining([lease.id, rules.id]));
    expect((await documentsFor(stranger)).map((d) => d.id)).not.toEqual(expect.arrayContaining([lease.id]));
    for (const id of [lease.id, rules.id]) await expect(openDocument(stranger, id)).rejects.toThrow(NotFoundError);
    // A raw file id is not a way in either.
    await expect(openDocument(stranger, lease.fileId)).rejects.toThrow(NotFoundError);
    await expect(requestPhoto(stranger, lease.fileId)).rejects.toThrow(NotFoundError);
  });

  it('sends building news only to people living in that building', async () => {
    const signer = await household([{ role: 'resident' }, { role: 'cosigner', signsFor: 0 }], { propertyId: home.propertyId });
    const { announcement } = await publishAnnouncement(await office(), { title: 'Water off Tuesday', body: 'From 9 to 11 AM.', kind: 'maintenance', propertyId: home.propertyId, showUntil: '', email: false });
    const has = async (r: Resident) => [(await newsFor(r)).some((n) => n.id === announcement.id), (await listNotices(r)).rows.some((n) => n.title === 'Water off Tuesday')];
    expect(await has(ana)).toEqual([true, true]);
    expect(await has(stranger)).toEqual([false, false]);
    expect(await has(await resident(signer.people[1].email))).toEqual([false, false]);
  });

  it('lets only residents of the lease answer a renewal offer', async () => {
    const day = today();
    const offer = await offerRenewal(await office(), home.leaseId, { startDate: addDays(day, 200), endDate: addDays(day, 564), rent: '1900', respondBy: addDays(day, 30), note: '' });
    await expect(answerOffer(stranger, offer.id, 'interested')).rejects.toThrow(NotFoundError);
    await expect(answerOffer(await resident(home.people[1].email), offer.id, 'interested')).rejects.toThrow(NotFoundError);
    await expect(answerOffer(ana, offer.id, 'interested')).resolves.toBeUndefined();
  });

  it('loses access to a lease the moment the office archives it', async () => {
    const gone = await household([{ role: 'resident' }], { billed: false });
    const r = await resident(gone.people[0].email);
    await withScope(await systemContext('sare', 'sandbox'), P.recordsWrite, (s) => updateRecord(s, leaseEntity, gone.leaseId, { status: 'past', endDate: addDays(today(), -300), startDate: addDays(today(), -600) }));
    expect(await loadResident(await portalCtx(), r.account)).toBeNull();
  });
});
