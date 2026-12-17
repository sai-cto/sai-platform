/**
 * Fake data for test mode (the sandbox) and the local demo database: a small building in the middle
 * of a lease year, with next year partly leased. Never real names, emails or phone numbers.
 * Every table gets at least two rows (the automatic tests archive one and compare it with another).
 */
import type { Scope } from '@/core/db/scope';
import { customerEntity } from '@/core/records/core-entities';
import { fakePerson, seedRecords, seededRandom } from '@/core/sandbox/seeding';
import {
  applicationEntity, depositDeductionEntity, inspectionEntity, leaseEntity, leasePartyEntity, ledgerEntryEntity, personEntity, propertyEntity, recurringChargeEntity, showingEntity, unitEntity,
  unitTurnEntity, vendorEntity, workOrderEntity,
} from './entities';
import { seedPortalData } from './portal/seed';
import { addDays, dayInZone, leaseYearLabel, leaseYearStart } from './rules';

const UNITS = [
  { name: 'A101', unitType: 'Studio', bedrooms: 0, rent: 189500 },
  { name: 'A102', unitType: 'Studio', bedrooms: 0, rent: 195000 },
  { name: 'A201', unitType: '1 Bedroom', bedrooms: 1, rent: 249500 },
  { name: 'A202', unitType: '2 Bedroom', bedrooms: 2, rent: 359000 },
  { name: 'A301', unitType: '2 Bedroom', bedrooms: 2, rent: 365000 },
  { name: 'A302', unitType: '3 Bedroom', bedrooms: 3, rent: 489000 },
];

export async function seedDemoData(s: Scope): Promise<void> {
  const random = seededRandom(`${s.ctx.business.code}:${s.ctx.environment}`);
  const year = leaseYearStart(dayInZone(new Date()));
  const thisYear = { startDate: `${year}-06-01`, endDate: `${year + 1}-05-31`, leaseYear: leaseYearLabel(year) };
  const nextYear = { startDate: `${year + 1}-06-01`, endDate: `${year + 2}-05-31`, leaseYear: leaseYearLabel(year + 1) };

  // The console's shared Customers list (People and access, the Data tab) expects a few fake people in every business.
  await seedRecords(s, customerEntity, Array.from({ length: 5 }, (_, i) => ({ ...fakePerson(random, 101 + i), kind: 'person' as const })));

  const [residential, commercial] = await seedRecords(s, propertyEntity, [
    { name: 'Example Hall Residences', kind: 'residential', address: '1 Example St, Ithaca, NY' },
    { name: 'Example Hall Shops', kind: 'commercial', address: '1 Example St, Ithaca, NY' },
  ]);
  const units = await seedRecords(s, unitEntity, [
    ...UNITS.map((u) => ({ propertyId: residential.id, name: u.name, unitType: u.unitType, bedrooms: u.bedrooms, bathrooms: '1.0', sqft: 400 + u.bedrooms * 250, marketRentCents: u.rent, defaultDepositCents: u.rent })),
    { propertyId: commercial.id, name: 'Shop 1', unitType: 'Retail', sqft: 1800, marketRentCents: 650000, defaultDepositCents: 650000 },
  ]);
  const people = await seedRecords(s, personEntity, Array.from({ length: 16 }, (_, i) => {
    const p = fakePerson(random, i + 1);
    return { firstName: p.firstName, lastName: p.lastName, email: p.email, phone: p.phone };
  }));

  // This year: five of the six apartments are let (the last is vacant); next year: three are signed.
  const current = await seedRecords(s, leaseEntity, units.slice(0, 5).map((unit, i) => ({ unitId: unit.id, status: i < 3 ? ('notice' as const) : ('current' as const), ...thisYear, moveIn: thisYear.startDate, rentCents: UNITS[i].rent, depositCents: UNITS[i].rent })));
  const future = await seedRecords(s, leaseEntity, units.slice(0, 3).map((unit, i) => ({ unitId: unit.id, status: 'future' as const, ...nextYear, moveIn: nextYear.startDate, rentCents: UNITS[i].rent + 10000, depositCents: UNITS[i].rent + 10000, signing: i === 2 ? ('out_for_signing' as const) : ('signed' as const) })));
  const [past] = await seedRecords(s, leaseEntity, [{ unitId: units[5].id, status: 'past' as const, startDate: `${year - 1}-06-01`, endDate: `${year}-05-31`, leaseYear: leaseYearLabel(year - 1), moveIn: `${year - 1}-06-01`, moveOut: `${year}-05-31`, rentCents: UNITS[5].rent, depositCents: UNITS[5].rent }]);

  // Residents: one per lease, a roommate and a co-signer on the 2-bedroom.
  await seedRecords(s, leasePartyEntity, [
    ...current.map((lease, i) => ({ leaseId: lease.id, personId: people[i].id, role: 'resident' as const, isPrimary: true })),
    { leaseId: current[3].id, personId: people[5].id, role: 'resident' as const, isPrimary: false },
    { leaseId: current[3].id, personId: people[6].id, role: 'cosigner' as const, isPrimary: false, cosignsForId: people[3].id },
    ...future.map((lease, i) => ({ leaseId: lease.id, personId: people[7 + i].id, role: 'resident' as const, isPrimary: true })),
    { leaseId: past.id, personId: people[10].id, role: 'resident' as const, isPrimary: true },
  ]);

  // Ledger: rent charged for last month and this month; one resident has not paid this month.
  const today = dayInZone(new Date());
  const thisMonth = `${today.slice(0, 7)}-01`;
  const lastMonth = `${addDays(thisMonth, -1).slice(0, 7)}-01`;
  const months = [lastMonth, thisMonth];
  const ledger = await seedRecords(s, ledgerEntryEntity, current.flatMap((lease, i) => months.flatMap((day, m) => {
    const behind = i === 1 && m === 1;
    const charge = { leaseId: lease.id, unitId: lease.unitId, day, kind: 'charge' as const, account: 'Residential Rent Revenue', description: 'Rent', amountCents: lease.rentCents, paidCents: behind ? 0 : lease.rentCents };
    const payment = { leaseId: lease.id, unitId: lease.unitId, day, kind: 'payment' as const, description: 'Online payment', amountCents: lease.rentCents, paymentType: 'eCheck' };
    return behind ? [charge] : [charge, payment];
  })));

  // Recurring extras on two leases (fake): billed on the 1st with the rent.
  await seedRecords(s, recurringChargeEntity, [3, 4].map((i) => ({ leaseId: current[i].id, account: 'Parking', description: 'Parking space', amountCents: 7500, fromMonth: thisMonth.slice(0, 7), toMonth: null })));

  const vendors = await seedRecords(s, vendorEntity, [
    { company: 'Example Plumbing', trade: 'Plumbing', phone: '607-555-0141', email: 'office@plumbing.example' },
    { company: 'Example Electric', trade: 'Electrical', phone: '607-555-0142', email: 'office@electric.example' },
  ]);
  await seedRecords(s, workOrderEntity, [
    { number: '1001', propertyId: residential.id, unitId: units[0].id, type: 'resident', priority: 'urgent', status: 'new', description: 'Kitchen sink is leaking under the cabinet.', requestedAt: new Date() },
    { number: '1002', propertyId: residential.id, unitId: units[3].id, type: 'resident', priority: 'normal', status: 'scheduled', description: 'Bedroom heater does not turn on.', vendorId: vendors[1].id, requestedAt: new Date() },
    { number: '1003', propertyId: residential.id, type: 'internal', priority: 'low', status: 'completed', description: 'Replace hallway light on the second floor.', completedOn: `${year}-10-12`, requestedAt: new Date(`${year}-10-10T15:00:00Z`) },
  ]);
  await seedRecords(s, applicationEntity, [
    { applicant: 'Example Applicant One', unitId: units[3].id, unitWanted: '2 Bedroom', receivedAt: new Date(), desiredMoveIn: nextYear.startDate, status: 'decision_pending', source: 'Website', groupRef: '1' },
    { applicant: 'Example Parent One', cosignerFor: 'Example Applicant One', unitId: units[3].id, unitWanted: '2 Bedroom', receivedAt: new Date(), desiredMoveIn: nextYear.startDate, status: 'decision_pending', source: 'Website', groupRef: '1' },
  ]);
  await seedRecords(s, showingEntity, [
    { prospect: 'Example Prospect One', unitId: units[4].id, unitText: 'A301', at: new Date(Date.now() + 2 * 86_400_000), status: 'Scheduled', source: 'Website' },
    { prospect: 'Example Prospect Two', unitId: units[5].id, unitText: 'A302', at: new Date(Date.now() - 5 * 86_400_000), status: 'Completed', source: 'Website' },
  ]);
  await seedRecords(s, inspectionEntity, [
    { unitId: units[5].id, name: 'A302 move out', status: 'done', day: `${year}-05-31`, doneOn: `${year}-05-31` },
    { unitId: units[0].id, name: 'A101 move in', status: 'new', day: `${year}-06-01` },
  ]);
  await seedRecords(s, unitTurnEntity, [
    { unitId: units[5].id, moveOutDate: `${year}-05-31`, turnEndDate: `${year}-06-09`, targetDays: 10, totalDays: 9, billedCents: 42000 },
    { unitId: units[0].id, moveOutDate: `${year}-05-31`, turnEndDate: `${year}-06-05`, moveInDate: `${year}-06-06`, targetDays: 10, totalDays: 5, billedCents: 0 },
  ]);
  await seedRecords(s, depositDeductionEntity, [
    { leaseId: past.id, description: 'Cleaning', amountCents: 15000 },
    { leaseId: past.id, description: 'Repair: bedroom door', amountCents: 27000 },
  ]);
  await seedPortalData(s, { people, leases: current, units, ledger, propertyId: residential.id });
}
