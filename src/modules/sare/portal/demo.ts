/**
 * A made-up household of each kind for showing the resident portal (scripts/portal-demo.ts, on a
 * database of its own on this machine). Everyone and everything here is invented. Dates follow
 * today, so the demo always looks current.
 */
import { and, eq } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { updateModuleSettings } from '@/core/modules/config';
import { createRecord } from '@/core/records/records';
import { seedRecords } from '@/core/sandbox/seeding';
import type { BusinessContext } from '@/core/tenancy/context';
import { monthLabel, monthOf } from '../billing-rules';
import { leaseEntity, leasePartyEntity, ledgerEntryEntity, personEntity, propertyEntity, unitEntity, vendorEntity, workOrderEntity } from '../entities';
import { addDays, leaseYearLabel, leaseYearStart } from '../rules';
import type { LeaseStatus, PartyRole } from '../schema';
import { sareLeaseParties } from '../schema';
import { today } from '../services/portfolio';
import { settingsDefaults } from '../settings';
import type { Person } from './access';
import { publishAnnouncement } from './announcements';
import { hashPassword } from './crypto';
import { DEMO_PASSWORD, DEMO_PEOPLE } from './demo-people';
import { shareDocument } from './documents';
import { autopayEntity, conversationEntity, emergencyContactEntity, messageEntity, paymentMethodEntity, portalAccountEntity, rentPaymentEntity } from './entities';
import { applyCredit, lockLeaseMoney, postPayment } from './ledger';
import { processingFee } from './money-rules';
import { feeRules } from './config';
import { methodName, recordReturn, type PaymentMethod } from './payments';
import { testMethod } from './providers/simulator';
import { offerRenewal } from './renewals';
import { samplePdf } from './seed';

const SETTINGS = { ...settingsDefaults, residentPortal: true, onlinePayments: true, officeEmail: 'leasing@example.com', officePhone: '607-555-0140', emergencyPhone: '607-555-0190' };
const noon = (day: string) => new Date(`${day}T16:20:00Z`);

type Home = { lease: typeof leaseEntity.table.$inferSelect; people: Person[] };
type Who = { email: string; role?: PartyRole; share?: number; signsFor?: number };

async function home(s: Scope, propertyId: string, unit: { name: string; bedrooms: number; sqft: number; rentCents: number }, dates: { start: string; end: string; status: LeaseStatus }, who: Who[]): Promise<Home> {
  const made = await createRecord(s, unitEntity, { propertyId, name: unit.name, unitType: unit.bedrooms ? `${unit.bedrooms} Bedroom` : 'Studio', bedrooms: unit.bedrooms, bathrooms: '1.0', sqft: unit.sqft, marketRentCents: unit.rentCents, defaultDepositCents: unit.rentCents });
  const year = leaseYearStart(dates.start);
  const lease = await createRecord(s, leaseEntity, { unitId: made.id, status: dates.status, startDate: dates.start, endDate: dates.end, leaseYear: leaseYearLabel(year), moveIn: dates.start, rentCents: unit.rentCents, depositCents: unit.rentCents, signing: 'signed' });
  const people: Person[] = [];
  for (const [i, w] of who.entries()) {
    const [firstName, lastName] = DEMO_PEOPLE.find((p) => p.email === w.email)!.name.split(' ');
    people.push(await createRecord(s, personEntity, { firstName, lastName, email: w.email, phone: `607-555-01${String(60 + i + unit.name.charCodeAt(0) % 30).slice(-2)}` }));
  }
  for (const [i, w] of who.entries()) {
    await createRecord(s, leasePartyEntity, { leaseId: lease.id, personId: people[i].id, role: w.role ?? 'resident', isPrimary: i === 0, rentShareCents: w.share ?? null, cosignsForId: w.signsFor === undefined ? null : people[w.signsFor].id });
  }
  return { lease, people };
}

async function charge(s: Scope, h: Home, person: Person, day: string, description: string, amountCents: number, account = 'Residential Rent Revenue'): Promise<void> {
  const rent = account === 'Residential Rent Revenue';
  await createRecord(s, ledgerEntryEntity, { leaseId: h.lease.id, unitId: h.lease.unitId, personId: person.id, day, kind: 'charge', account, description, amountCents, paidCents: 0, billingKey: rent ? `rent:${h.lease.id}:${monthOf(day)}:${person.id}:${amountCents}` : `manual:${crypto.randomUUID()}` });
  await applyCredit(s, h.lease.id);
}

type Wallet = { person: Person; accountId: string; methods: PaymentMethod[] };

async function account(s: Scope, person: Person, passwordHash: string, choices: string[]): Promise<Wallet> {
  const row = await createRecord(s, portalAccountEntity, { email: person.email!, passwordHash });
  const methods: PaymentMethod[] = [];
  for (const [i, choice] of choices.entries()) methods.push(await createRecord(s, paymentMethodEntity, { accountId: row.id, provider: 'simulator', ...testMethod(choice), isDefault: i === 0, authorizedAt: noon(addDays(today(), -150)) }));
  return { person, accountId: row.id, methods };
}

let number = 100;
/** A payment made in the past, cleared and on the ledger. */
async function paid(s: Scope, h: Home, w: Wallet, day: string, amountCents: number, method = w.methods[0], source: 'one_time' | 'autopay' = 'one_time'): Promise<string> {
  const no = `R-${String((number += 1)).padStart(6, '0')}`;
  const settled = method.kind === 'bank' ? addDays(day, 5) : day;
  const [payment] = await seedRecords(s, rentPaymentEntity, [{
    number: no, leaseId: h.lease.id, personId: w.person.id, accountId: w.accountId, methodId: method.id, methodKind: method.kind, methodLabel: methodName(method), amountCents, feeCents: processingFee(method.kind, amountCents, feeRules(SETTINGS)), source,
    status: 'succeeded', provider: 'simulator', providerRef: `sim_pay_demo_${no}`, idempotencyKey: `demo:${no}`, submittedAt: noon(day), settledAt: noon(settled), createdAt: noon(day),
  }]);
  await postPayment(s, { key: `payment:${payment.id}`, leaseId: h.lease.id, unitId: h.lease.unitId, personId: w.person.id, party: `${w.person.firstName} ${w.person.lastName}`, day, amountCents, paymentType: method.kind === 'bank' ? 'eCheck' : 'Credit card', reference: no, description: source === 'autopay' ? 'Online payment (autopay)' : 'Online payment' });
  return payment.id;
}

/** The months from the lease's start to this one, oldest first, at most six. */
function months(start: string): string[] {
  const out: string[] = [];
  for (let m = `${monthOf(today())}-01`; m >= start && out.length < 6; m = `${monthOf(addDays(m, -1))}-01`) out.unshift(m);
  return out;
}

export async function seedPortalDemo(ctx: BusinessContext): Promise<void> {
  if (ctx.environment !== 'sandbox') throw new Error('The portal demo is for test mode only.');
  await updateModuleSettings(ctx, SETTINGS);
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const day = today();
  const year = leaseYearStart(day);
  const now = { start: `${year}-06-01`, end: `${year + 1}-05-31`, status: 'current' as const };
  const nextMonth = `${monthOf(addDays(`${monthOf(day)}-28`, 7))}-01`;

  const made = await withScope(ctx, 'sare.records.write', async (s) => {
    const property = await createRecord(s, propertyEntity, { name: 'The Student Agencies Building (demo)', kind: 'residential', address: '409 College Avenue, Ithaca, NY' });
    const maya = await home(s, property.id, { name: '5A', bedrooms: 1, sqft: 610, rentCents: 218500 }, now, [{ email: 'maya.sample@example.com' }]);
    const flat = await home(s, property.id, { name: '3C', bedrooms: 2, sqft: 840, rentCents: 345000 }, now, [{ email: 'leo.sample@example.com', share: 180000 }, { email: 'priya.sample@example.com', share: 165000 }, { email: 'dana.sample@example.com', role: 'cosigner', signsFor: 1 }]);
    const noah = await home(s, property.id, { name: '2B', bedrooms: 0, sqft: 420, rentCents: 176000 }, { start: nextMonth, end: now.end, status: 'future' }, [{ email: 'noah.sample@example.com' }]);
    for (const h of [maya, flat, noah]) await lockLeaseMoney(s, h.lease.id);

    await mayasHistory(s, maya, passwordHash);
    await flatsHistory(s, flat, passwordHash);
    await charge(s, noah, noah.people[0], day, 'Security deposit', 176000, 'Security Deposits');
    await account(s, noah.people[0], passwordHash, []);
    return { property, maya, flat };
  });

  await papers(ctx, made.property.id, [made.maya, made.flat]);
  await publishAnnouncement(ctx, { title: 'Fire alarm test on Thursday', body: 'We test the alarms on every floor on Thursday between 10 and 11 AM. It is loud, and it is only a test. You don’t need to leave the building or let anyone in.', kind: 'maintenance', propertyId: made.property.id, showUntil: '', email: false });
  await publishAnnouncement(ctx, { title: 'Hot chocolate in the lobby', body: 'A study break before finals week. Come down on Sunday from 7 to 9 PM, and bring your own mug if you have one.', kind: 'event', propertyId: made.property.id, showUntil: '', email: false });
  await offerRenewal(ctx, made.maya.lease.id, { startDate: `${year + 1}-06-01`, endDate: `${year + 2}-05-31`, rent: '2240', respondBy: addDays(day, 45), note: 'We’d love to have you back in 5A. Nothing else about your lease changes, and there is no new deposit.' });
}

async function mayasHistory(s: Scope, h: Home, passwordHash: string): Promise<void> {
  const [maya] = h.people;
  const wallet = await account(s, maya, passwordHash, ['bank', 'credit']);
  for (const [i, first] of months(h.lease.startDate!).entries()) {
    await charge(s, h, maya, first, `Rent for ${monthLabel(monthOf(first))}`, h.lease.rentCents);
    await paid(s, h, wallet, addDays(first, i % 2), h.lease.rentCents, i === 1 ? wallet.methods[1] : wallet.methods[0]);
  }
  await charge(s, h, maya, addDays(today(), -4), 'Electricity, last month', 8640, 'Utility Income');
  await createRecord(s, emergencyContactEntity, { personId: maya.id, name: 'Ruth Sample', relationship: 'Mother', phone: '607-555-0171', email: 'ruth.sample@example.com' });

  const vendor = await createRecord(s, vendorEntity, { company: 'Example Appliance Repair', trade: 'Appliances' });
  const order = { unitId: h.lease.unitId, propertyId: null, leaseId: h.lease.id, residentId: maya.id, type: 'resident' as const, requestedBy: 'Maya Sample' };
  const [booked] = await seedRecords(s, workOrderEntity, [
    { ...order, number: '9001', status: 'scheduled', priority: 'normal', category: 'appliance', description: 'The dishwasher stops halfway through and leaves water at the bottom.', entryPermission: 'anytime', entryNotes: 'There’s a cat. Please keep the door closed.', requestedAt: noon(addDays(today(), -3)), createdAt: noon(addDays(today(), -3)), vendorId: vendor.id, scheduledOn: addDays(today(), 2), statusNotes: 'Pump ordered, bring the spare' },
    { ...order, number: '9002', status: 'completed', priority: 'urgent', category: 'heat', description: 'The bedroom radiator stays cold even on the highest setting.', entryPermission: 'call_first', requestedAt: noon(addDays(today(), -41)), createdAt: noon(addDays(today(), -41)), completedOn: addDays(today(), -39) },
  ]);
  const thread = await createRecord(s, conversationEntity, { personId: maya.id, workOrderId: booked.id, subject: 'Request #9001', lastMessageAt: noon(addDays(today(), -2)), staffReadAt: new Date() });
  await seedRecords(s, messageEntity, [
    { conversationId: thread.id, author: 'resident', authorName: 'Maya Sample', body: 'I’m in class until 3 that day, so just go in if that’s easier.', createdAt: noon(addDays(today(), -3)) },
    { conversationId: thread.id, author: 'staff', authorName: 'Sam', body: 'Thanks, that helps. The technician has a new pump with him and needs about an hour.', createdAt: noon(addDays(today(), -2)) },
  ]);
  const parking = await createRecord(s, conversationEntity, { personId: maya.id, subject: 'Guest parking at graduation', lastMessageAt: noon(addDays(today(), -9)), residentReadAt: new Date(), staffReadAt: new Date() });
  await seedRecords(s, messageEntity, [
    { conversationId: parking.id, author: 'resident', authorName: 'Maya Sample', body: 'Can my parents park behind the building in May?', createdAt: noon(addDays(today(), -10)) },
    { conversationId: parking.id, author: 'staff', authorName: 'Sam', body: 'There’s no guest parking here, sorry. The garage on Dryden Road is two minutes away and takes bookings.', createdAt: noon(addDays(today(), -9)) },
  ]);
}

async function flatsHistory(s: Scope, h: Home, passwordHash: string): Promise<void> {
  const [leo, priya, dana] = h.people;
  const leos = await account(s, leo, passwordHash, ['bank']);
  const priyas = await account(s, priya, passwordHash, ['bank-short', 'debit']);
  await account(s, dana, passwordHash, []);
  const all = months(h.lease.startDate!);
  for (const [i, first] of all.entries()) {
    const label = `Rent for ${monthLabel(monthOf(first))}`;
    await charge(s, h, leo, first, label, 180000);
    await charge(s, h, priya, first, label, 165000);
    await paid(s, h, leos, first, 180000, leos.methods[0], 'autopay');
    const id = await paid(s, h, priyas, addDays(first, 2), 165000, i === all.length - 1 ? priyas.methods[0] : priyas.methods[1]);
    if (i === all.length - 1) await recordReturn(s, id, 'Not enough money in the account');
  }
  await createRecord(s, autopayEntity, { accountId: leos.accountId, personId: leo.id, leaseId: h.lease.id, methodId: leos.methods[0].id, dayOfMonth: 1, status: 'active', authorizedAt: noon(h.lease.startDate!) });
  await seedRecords(s, workOrderEntity, [{ number: '9003', unitId: h.lease.unitId, leaseId: h.lease.id, residentId: leo.id, type: 'resident', status: 'new', priority: 'low', category: 'lock', description: 'The balcony door sticks and needs a hard push to close.', entryPermission: 'anytime', sharedWithLease: true, requestedBy: 'Leo Sample', requestedAt: new Date() }]);
}

async function papers(ctx: BusinessContext, propertyId: string, homes: Home[]): Promise<void> {
  const pdf = (title: string, text: string[]) => ({ filename: `${title.toLowerCase().replace(/\W+/g, '-')}.pdf`, contentType: 'application/pdf', bytes: samplePdf(title, text) });
  const building = `property:${propertyId}`;
  for (const h of homes) await shareDocument(ctx, { title: 'Signed lease', kind: 'lease', audience: `lease:${h.lease.id}` }, pdf('Signed lease', [`Lease from ${h.lease.startDate} to ${h.lease.endDate}.`, 'The real lease would be here.']));
  await shareDocument(ctx, { title: 'House rules', kind: 'policy', audience: building }, pdf('House rules', ['Quiet hours are 11 PM to 8 AM, and all day during finals.', 'No smoking anywhere in the building.', 'Please keep hallways and stairs clear.']));
  await shareDocument(ctx, { title: 'Trash and recycling', kind: 'policy', audience: building }, pdf('Trash and recycling', ['The trash room is on the ground floor, by the back door.', 'Flatten boxes. Glass, cans and bottles go in the blue bins.']));
  await shareDocument(ctx, { title: 'Moving in', kind: 'move_in', audience: building }, pdf('Moving in', ['Pick up your keys at the office from 9 AM on your first day.', 'Send us photos of anything that is already damaged within a week.']));
  await shareDocument(ctx, { title: 'Moving out', kind: 'move_out', audience: building }, pdf('Moving out', ['Return every key to the office by noon on your last day.', 'Leave a forwarding address, so we can send your deposit.']));
}

/** True once seedPortalDemo has run on this database. */
export function demoIsSeeded(ctx: BusinessContext): Promise<boolean> {
  return withScope(ctx, 'sare.properties.read', async (s) => {
    const [row] = await s.db.select({ id: sareLeaseParties.id }).from(sareLeaseParties).innerJoin(personEntity.table, eq(personEntity.table.id, sareLeaseParties.personId)).where(and(s.where(sareLeaseParties), eq(personEntity.table.email, DEMO_PEOPLE[0].email))).limit(1);
    return Boolean(row);
  });
}
