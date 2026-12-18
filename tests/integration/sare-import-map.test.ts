/**
 * The Real Estate importer's mapping, on a small made-up set of AppFolio exports (fake people,
 * example addresses): how tenant-directory rows become leases, which lease is the live one, what
 * happens to occupancies AppFolio never closed, and where charges and receipts land.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keepConsoleLeases, type ConsoleLease } from '../../scripts/sare-import/console-leases';
import { mapExports, type Mapped, type Row } from '../../scripts/sare-import/map';

const TODAY = '2026-12-06';
const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';

const FILES: Record<string, string[][]> = {
  unit_directory: [
    ['Unit Name', 'Market Rent', 'Default Deposit', 'Sqft', 'Bedrooms', 'Bathrooms', 'Revenue', 'Property Name', 'Unit Type', 'Rent Ready'],
    ['-> Example Hall Residences - 409 College Ave Ithaca, NY 14850', '', '', '', '', '', '', '', '', ''],
    ['N101', '2,000.00', '2,000.00', '400', '0', '1.00', 'Yes', 'Example Hall Residences', 'Studio', 'Yes'],
    ['N102', '3,000.00', '3,000.00', '700', '2', '1.00', 'Yes', 'Example Hall Residences', '2 Bedroom', 'Yes'],
    ['Old Wing - Existing-S201', '1,500.00', '1,500.00', '350', '0', '1.00', 'Yes', 'Example Hall Residences', 'Studio', 'Yes'],
    ['', '6,500.00', '6,500.00', '1,450', '2', '3.00', '', '', '', ''],
    ['-> Example Shops - 409 College Ave Ithaca, NY 14850', '', '', '', '', '', '', '', '', ''],
    ['Corner Cafe', '5,000.00', '', '1,800', '', '', 'Yes', '', '', 'Yes'],
    ['Total (4 Results)', '11,500.00', '', '', '', '', '', '', '', ''],
  ],
  tenant_directory_all: [
    ['Property', 'Unit', 'Tenant', 'Status', 'Tenant Type', 'Phone Numbers', 'Emails', 'Move-in', 'Lease To', 'Rent', 'Deposit', 'Lease From', 'Move-out', 'Primary Tenant', 'First Name', 'Last Name', 'Company Name'],
    // N101: the live lease (on notice), a signed future lease, and a past lease whose co-signer was never closed.
    ['Example Hall', 'N101', 'Lee, Ana M.', 'Notice', 'Financially Responsible', 'Mobile: (607) 555-0101', 'ana.lee@example.com', '06/01/2026', '05/31/2027', '1,900.00', '1,900.00', '06/01/2026', '05/31/2027', 'Yes', 'Ana', 'Lee', ''],
    ['Example Hall', 'N101', 'Lee, Morgan', 'Notice', 'Co-signer', 'Mobile: (607) 555-0102', 'morgan.lee@example.com', '06/01/2026', '05/31/2027', '1,900.00', '1,900.00', '06/01/2026', '05/31/2027', 'No', 'Morgan', 'Lee', ''],
    ['Example Hall', 'N101', 'Park, Jo', 'Future', 'Financially Responsible', '', 'jo.park@example.com', '06/15/2027', '05/31/2028', '0.00', '2,000.00', '06/15/2027', '', 'Yes', 'Jo', 'Park', ''],
    ['Example Hall', 'N101', 'Stone, Riley', 'Past', 'Financially Responsible', '', 'riley.stone@example.com', '06/15/2024', '05/31/2025', '0.00', '0.00', '06/15/2024', '05/31/2025', 'Yes', 'Riley', 'Stone', ''],
    ['Example Hall', 'N101', 'Stone, Casey', 'Current', 'Co-signer', '', 'casey.stone@example.com', '06/15/2024', '05/31/2025', '0.00', '0.00', '06/15/2024', '', 'No', 'Casey', 'Stone', ''],
    // N102: two roommates; an old occupancy AppFolio still calls current (its primary never moved out).
    ['Example Hall', 'N102', 'Diaz, Sam', 'Current', 'Financially Responsible', '', 'sam.diaz@example.com', '06/15/2026', '05/31/2028', '2,900.00', '2,900.00', '06/15/2026', '', 'Yes', 'Sam', 'Diaz', ''],
    ['Example Hall', 'N102', 'Okafor, Tolu', 'Current', 'Financially Responsible', '', 'tolu.okafor@example.com', '06/15/2026', '05/31/2028', '0.00', '0.00', '06/15/2026', '', 'No', 'Tolu', 'Okafor', ''],
    ['Example Hall', 'N102', 'Vance, Kit', 'Current', 'Financially Responsible', '', 'kit.vance@example.com', '08/01/2022', '05/31/2023', '0.00', '0.00', '08/01/2022', '', 'Yes', 'Kit', 'Vance', ''],
    // S201: a future resident entered with no lease document.
    ['Example Hall', 'Old Wing - Existing-S201', 'Reyes, Pat', 'Future', 'Financially Responsible', '', 'pat.reyes@example.com', '06/01/2027', '05/31/2028', '0.00', '0.00', '06/01/2027', '', 'Yes', 'Pat', 'Reyes', ''],
    // A commercial tenant with AppFolio's 1970 placeholder dates.
    ['Example Shops', 'Corner Cafe', 'Corner Cafe', 'Current', 'Financially Responsible', '', '', '01/01/1970', '12/31/1970', '0.00', '0.00', '01/01/1970', '', 'Yes', '', '', 'Corner Cafe LLC'],
    ['Total', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ],
  rent_roll: [
    ['Unit', 'Tenant', 'Status', 'Rent', 'Deposit', 'Lease From', 'Lease To', 'Move-out'],
    ['-> Example Hall Residences - 409 College Ave Ithaca, NY 14850', '', '', '', '', '', '', ''],
    ['N101', 'Lee, Ana M.', 'Notice-Rented', '1,900.00', '1,900.00', '06/01/2026', '05/31/2027', '05/31/2027'],
    ['N102', 'Diaz, Sam', 'Current', '2,900.00', '2,900.00', '06/15/2026', '05/31/2028', ''],
    ['Old Wing - Existing-S201', '', 'Vacant-Unrented', '', '', '', '', ''],
    ['3 Units', '', '100.0% Occupied', '4,800.00', '4,800.00', '', '', ''],
    ['-> Example Shops - 409 College Ave Ithaca, NY 14850', '', '', '', '', '', '', ''],
    ['Corner Cafe', 'Corner Cafe', 'Current', '5,000.00', '0.00', '01/01/1970', '12/31/1970', ''],
    ['Total 4 Units', '', '', '9,800.00', '4,800.00', '', '', ''],
  ],
  lease_history: [
    ['Unit Name', 'Property', 'Tenant Name', 'Lease Start', 'Lease End', 'Rent', 'Status', 'Countersigned Date', 'Security Deposit', 'Move Out'],
    ['-> group', '', '', '', '', '', '', '', '', ''],
    ['N101', 'Example Hall', 'Park, Jo', '06/15/2027', '05/31/2028', '2,050.00', 'Pending', '', '2,000.00', ''],
    ['N101', 'Example Hall', 'Stone, Riley', '06/15/2024', '05/31/2025', '1,800.00', 'Status Cannot Be Determined', '', '1,800.00', '05/31/2025'],
    ['N102', 'Example Hall', 'Diaz, Sam', '06/15/2026', '05/31/2028', '2,900.00', 'Completed', '03/02/2026', '2,900.00', ''],
  ],
  rental_applications: [
    ['Applicant(s)', 'Received', 'Desired Move In', 'Lead Source', 'Status', 'Unit Name', 'Unit Type', 'Rental Application Group ID', 'Lease Start Date'],
    ['-> N101', '', '', '', '', '', '', '', ''],
    ['Jo Park', '09/04/2026 at 03:21 PM', '06/15/2027', 'Website', 'Converting', 'N101', 'Studio', '7', '06/15/2027'],
    ['Drew Winter (Co-signer for Jo Park)', '09/04/2026 at 03:31 PM', '06/15/2027', 'Website', 'Decision Pending', 'N101', 'Studio', '7', '06/15/2027'],
  ],
  charges: [
    ['Charge Date', 'Account Name', 'Charged to', 'Charge Amount', 'Paid Amount', 'Unit', 'Charge Description', 'Receipt Type', 'Receipt Reference', 'Created At'],
    ['-> Example Hall Residences', '', '', '', '', '', '', '', '', ''],
    ['12/01/2026', 'Residential Rent Revenue', 'Lee, Ana M.', '1,900.00', '0.00', 'N101', 'December 2026', '', '', '11/25/2026'],
    ['12/01/2026', 'Residential Rent Revenue', 'Lee, Ana M.', '1,900.00', '0.00', 'N101', 'December 2026', '', '', '11/25/2026'],
    ['05/30/2025', 'Cleaning', 'Stone, Riley', '150.00', '50.00', 'N101', 'Move-out cleaning', '', '', '05/30/2025'],
    ['09/01/2022', 'Residential Rent Revenue', 'Vance, Kit', '1,400.00', '0.00', 'N102', 'September 2022', '', '', '08/25/2022'],
    ['02/01/2027', 'Late Fee', 'Somebody Else', '(25.00)', '0.00', 'N102', 'Reversal', '', '', '02/01/2027'],
  ],
  receipts: [
    ['Property', 'Payee', 'Status', 'Receipt Amount', 'Remarks', 'Reference', 'Receipt Date', 'Payment Type'],
    ['-> eCheck', '', '', '', '', '', '', ''],
    ['Example Hall Residences - N101 | 409 College Ave Ithaca, NY 14850', 'Lee, Ana M.', 'Notice', '1,900.00', 'November rent', 'A1', '11/01/2026', ''],
    ['Example Hall Residences - S201 | 409 College Ave Ithaca, NY 14850', 'Reyes, Pat', 'Future', '500.00', 'Holding deposit', 'A2', '10/15/2026', 'CC'],
    ['409 College Ave Ithaca, NY 14850', 'Corner Cafe', 'Current', '5,000.00', 'Base rent', 'A3', '12/01/2026', 'Check'],
    ['409 College Ave Ithaca, NY 14850', 'Nobody Known', 'Past', '10.00', '', 'A4', '12/02/2026', 'Check'],
  ],
  vendors: [['Company Name', 'Name', 'Vendor Trades', 'Phone Numbers', 'Email', 'Liability Insurance Expiration', 'Marked as do not use'], ['Example Plumbing', 'Pat Plumber', 'Plumbing', 'Office: (607) 555-0141', 'office@plumbing.example', '06/30/2027', 'No'], ['Example Electric', '', 'Electrical', '', '', '', 'Yes']],
  work_orders: [
    ['Property', 'Priority', 'Work Order Type', 'Work Order Number', 'Job Description', 'Status', 'Vendor', 'Unit', 'Created At', 'Scheduled Start', 'Completed On', 'Amount', 'Property Name', 'Assigned User', 'Requesting Resident', 'Status Notes'],
    ['-> Example Hall Residences - 409 College Ave Ithaca, NY 14850', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['Example Hall', 'Urgent', 'Resident', '12-1', 'Sink leaks', 'New', '', 'N101', '12/01/2026', '', '', '0.00', 'Example Hall Residences', '', 'Ana Lee', ''],
    ['Example Hall', 'Normal', 'Internal', '11-1', 'Replace filters', 'Completed No Need To Bill', 'Example Plumbing', '', '11/01/2026', '11/02/2026', '11/03/2026', '85.50', 'Example Hall Residences', 'Test Staff', '', 'Done'],
  ],
  showings: [['Guest Card Name', 'Showing Unit', 'Showing Time', 'Status', 'Source', 'Assigned User'], ['Prospect, Example', 'N101', '12/07/2026 at 06:20 PM', 'Scheduled', 'Website', '']],
  inspections: [['Inspection Name', 'Unit', 'Status', 'Inspection Date', 'Marked Done On', 'Created On'], ['N101 move out', 'N101', 'DONE', '05/31/2025', '05/31/2025', '05/30/2025']],
  unit_turns: [['Property', 'Unit', 'Unit Turn ID', 'Move Out Date', 'Turn End Date', 'Target Days to Complete', 'Total Days to Complete', 'Total Billed', 'Move In Date'], ['Example Hall', 'N101', '1', '05/31/2025', '06/10/2025', '10', '10', '150.00', '06/15/2025'], ['Example Hall', 'N102', '2', '05/31/2023', '06/15/2022', '10', '-350', '', ''], ['Example Hall', 'Gone Unit', '3', '', '', '', '', '', '']],
};

let dir: string;
let mapped: Mapped;
const by = (rows: Row[], key: string) => rows.find((r) => r.afKey === key);
const unitId = (name: string) => by(mapped.rows.units, `unit:${name}`)!.id;
const leasesOn = (name: string) => mapped.rows.leases.filter((l) => l.unitId === unitId(name));
const lease = (key: string) => by(mapped.rows.leases, `lease:${key}`)!;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sare-map-'));
  for (const [name, rows] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, `${name}.csv`), csv(rows));
  mapped = mapExports(dir, '00000000-0000-4000-8000-0000000000aa', 'live', TODAY);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('sare import mapping: properties and units', () => {
  it('reads units under their property header and skips total rows', () => {
    expect(mapped.rows.units.map((u) => u.name).sort()).toEqual(['Corner Cafe', 'N101', 'N102', 'Old Wing - Existing-S201']);
    expect(mapped.rows.properties.map((p) => [p.name, p.kind]).sort()).toEqual([['Example Hall Residences', 'residential'], ['Example Shops', 'commercial']]);
    expect(by(mapped.rows.units, 'unit:N102')).toMatchObject({ bedrooms: 2, marketRentCents: 300000, sqft: 700, unitType: '2 Bedroom' });
  });

  it('refuses two units with the same name, because everything else matches units by name', () => {
    const clash = fs.mkdtempSync(path.join(os.tmpdir(), 'sare-map-clash-'));
    fs.writeFileSync(path.join(clash, 'unit_directory.csv'), csv([FILES.unit_directory[0], FILES.unit_directory[2], FILES.unit_directory[2]]));
    expect(() => mapExports(clash, 'b', 'live', TODAY)).toThrow('Two units are both called "N101"');
    fs.rmSync(clash, { recursive: true, force: true });
  });
});

describe('sare import mapping: leases', () => {
  it('groups people on a unit with the same lease dates into one lease', () => {
    const live = lease('N101|2026-06-01|2027-05-31');
    const parties = mapped.rows.parties.filter((p) => p.leaseId === live.id);
    expect(parties.map((p) => p.role).sort()).toEqual(['cosigner', 'resident']);
    expect(live).toMatchObject({ leaseYear: '2026-27', rentCents: 190000, depositCents: 190000, moveOut: '2027-05-31' });
  });

  it('takes the live lease and its notice from the rent roll', () => {
    expect(lease('N101|2026-06-01|2027-05-31').status).toBe('notice');
    expect(lease('N102|2026-06-15|2028-05-31').status).toBe('current');
  });

  it('a co-signer left "current" on a lease long over does not make that lease current', () => {
    const old = lease('N101|2024-06-15|2025-05-31');
    expect(old.status).toBe('past');
    expect(old.afStillCurrent).toBe(false);
    // The rent of a past lease comes from lease history (the directory shows 0).
    expect(old.rentCents).toBe(180000);
  });

  it('an old occupancy whose primary tenant was never moved out is imported as past, and flagged', () => {
    const stale = lease('N102|2022-08-01|2023-05-31');
    expect(stale.status).toBe('past');
    expect(stale.afStillCurrent).toBe(true);
    expect(mapped.skipped['old lease still marked current in AppFolio (imported as past)']).toBe(1);
    expect(leasesOn('N102').filter((l) => l.status === 'current')).toHaveLength(1);
  });

  it('reads the lease document state from lease history: signed, out for signing, or none', () => {
    expect(lease('N102|2026-06-15|2028-05-31')).toMatchObject({ signing: 'signed', countersignedOn: '2026-03-02' });
    expect(lease('N101|2027-06-15|2028-05-31')).toMatchObject({ status: 'future', signing: 'out_for_signing', rentCents: 205000 });
    expect(lease('Old Wing - Existing-S201|2027-06-01|2028-05-31').signing).toBeNull();
  });

  it('marks who holds the rent, and links a co-signer to the resident with the same surname', () => {
    const live = lease('N102|2026-06-15|2028-05-31');
    const parties = mapped.rows.parties.filter((p) => p.leaseId === live.id);
    const holder = mapped.rows.people.find((p) => p.id === parties.find((x) => x.isPrimary)!.personId)!;
    expect(holder.lastName).toBe('Diaz');
    const n101 = mapped.rows.parties.filter((p) => p.leaseId === lease('N101|2026-06-01|2027-05-31').id);
    const cosigner = n101.find((p) => p.role === 'cosigner')!;
    expect(cosigner.cosignsForId).toBe(n101.find((p) => p.role === 'resident')!.personId);
  });

  it('keeps AppFolio\'s 1970 placeholder dates out: an open-ended commercial lease', () => {
    const cafe = leasesOn('Corner Cafe')[0];
    expect(cafe).toMatchObject({ status: 'current', startDate: null, endDate: null, rentCents: 500000 });
    const person = mapped.rows.people.find((p) => p.lastName === 'Corner Cafe LLC');
    expect(person).toBeDefined();
  });
});

describe('sare import mapping: ledger', () => {
  const charges = () => mapped.rows.ledger.filter((e) => e.kind === 'charge');
  const receipts = () => mapped.rows.ledger.filter((e) => e.kind === 'payment');

  it('keeps two identical charges as two records with different keys', () => {
    const december = charges().filter((e) => e.day === '2026-12-01');
    expect(december).toHaveLength(2);
    expect(new Set(december.map((e) => e.afKey)).size).toBe(2);
  });

  it('puts a charge on the lease of the person charged, nearest in time, and links the person', () => {
    const cleaning = charges().find((e) => e.account === 'Cleaning')!;
    expect(cleaning.leaseId).toBe(lease('N101|2024-06-15|2025-05-31').id);
    expect(cleaning).toMatchObject({ amountCents: 15000, paidCents: 5000 });
    expect(mapped.rows.people.find((p) => p.id === cleaning.personId)!.lastName).toBe('Stone');
    const stale = charges().find((e) => e.day === '2022-09-01')!;
    expect(stale.leaseId).toBe(lease('N102|2022-08-01|2023-05-31').id);
  });

  it('a charge to a name nobody on the unit has still lands on the nearest lease, with no person; brackets are negative', () => {
    const reversal = charges().find((e) => e.account === 'Late Fee')!;
    expect(reversal.amountCents).toBe(-2500);
    expect(reversal.leaseId).toBe(lease('N102|2026-06-15|2028-05-31').id);
    expect(reversal.personId).toBeNull();
  });

  it('finds a receipt\'s unit from its full name, its short name, or the payer', () => {
    const byRef = (ref: string) => receipts().find((e) => e.reference === ref)!;
    expect(byRef('A1').unitId).toBe(unitId('N101'));
    expect(byRef('A1').paymentType).toBe('eCheck'); // from the group header when the column is empty
    expect(byRef('A2').unitId).toBe(unitId('Old Wing - Existing-S201'));
    expect(byRef('A3').unitId).toBe(unitId('Corner Cafe'));
    expect(byRef('A4')).toMatchObject({ unitId: null, leaseId: null });
    expect(mapped.skipped['receipt with no unit (kept, not tied to a lease)']).toBe(1);
  });
});

describe('sare import mapping: maintenance and leasing', () => {
  it('maps work orders with their status, vendor and dates', () => {
    const done = by(mapped.rows.workOrders, 'work-order:11-1')!;
    expect(done).toMatchObject({ status: 'completed', type: 'internal', completedOn: '2026-11-03', amountCents: 8550, unitId: null, assignee: 'Test Staff' });
    expect(done.vendorId).toBe(by(mapped.rows.vendors, 'vendor:Example Plumbing')!.id);
    expect(by(mapped.rows.workOrders, 'work-order:12-1')).toMatchObject({ status: 'new', priority: 'urgent', unitId: unitId('N101') });
    expect(by(mapped.rows.vendors, 'vendor:Example Electric')!.doNotUse).toBe(true);
  });

  it('names the student a co-signer applies for, and keeps roommates in one group', () => {
    const [student, parent] = mapped.rows.applications;
    expect(student).toMatchObject({ applicant: 'Jo Park', cosignerFor: null, status: 'converting', groupRef: '7' });
    expect(parent).toMatchObject({ applicant: 'Drew Winter', cosignerFor: 'Jo Park', status: 'decision_pending', groupRef: '7' });
  });

  it('skips a unit turn on a unit that no longer exists and drops a nonsense day count', () => {
    expect(mapped.rows.unitTurns).toHaveLength(2);
    expect(by(mapped.rows.unitTurns, 'unit-turn:2')!.totalDays).toBeNull();
    expect(mapped.skipped['unit turn on a unit that is not in the unit directory']).toBe(1);
    expect(mapped.rows.showings[0]).toMatchObject({ status: 'Scheduled', unitId: unitId('N101') });
    expect(mapped.rows.inspections[0]).toMatchObject({ status: 'done', doneOn: '2025-05-31' });
  });

  it('gives the same ids and keys every time it runs', () => {
    const again = mapExports(dir, '00000000-0000-4000-8000-0000000000aa', 'live', TODAY);
    expect(JSON.stringify(again.rows)).toBe(JSON.stringify(mapped.rows));
  });
});

describe('sare import: leases the console runs', () => {
  const ana = () => lease('N101|2026-06-01|2027-05-31');
  const person = (l: Row, name: string) => ({ id: mapped.rows.people.find((p) => p.lastName === name && mapped.rows.parties.some((x) => x.leaseId === l.id && x.personId === p.id))!.id, name: `Ana ${name}` });
  const switched = (from: string): ConsoleLease => ({ id: ana().id, unitId: unitId('N101'), startDate: '2026-06-01', endDate: '2027-05-31', fromAppFolio: true, billedHereFrom: from, people: [person(ana(), 'Lee')] });
  const rentOf = (m: Mapped, leaseId: string) => m.rows.ledger.filter((l) => l.leaseId === leaseId && l.kind === 'charge');
  const none = new Map();

  it('changes nothing while no lease has been switched', () => {
    expect(keepConsoleLeases(mapped, [], none).mapped).toBe(mapped);
  });

  it('leaves out AppFolio’s charges from the month the console bills the lease, so rent is never charged twice', () => {
    const { mapped: out } = keepConsoleLeases(mapped, [switched('2026-12')], none);
    expect(rentOf(mapped, ana().id)).toHaveLength(2);
    expect(rentOf(out, ana().id)).toEqual([]);
    expect(out.skipped['AppFolio charge for a lease the console bills (left out)']).toBe(2);
    // Its payments, and everyone else's charges, still come in.
    expect(out.rows.ledger.filter((l) => l.leaseId === ana().id && l.kind === 'payment')).toHaveLength(1);
    expect(out.rows.ledger).toHaveLength(mapped.rows.ledger.length - 2);
  });

  it('still takes charges from before the switch', () => {
    expect(rentOf(keepConsoleLeases(mapped, [switched('2027-01')], none).mapped, ana().id)).toHaveLength(2);
  });

  it('keeps a charge as it is here once money was put on it here', () => {
    const [a, b] = rentOf(mapped, ana().id);
    const here = new Map([[a.id, { id: a.id, paidCents: 190000, paidHere: true }], [b.id, { id: b.id, paidCents: 0, paidHere: false }]]);
    const { mapped: out, kept } = keepConsoleLeases(mapped, [switched('2027-01')], here);
    expect(rentOf(out, ana().id).map((l) => l.id)).toEqual([b.id]);
    expect(kept.ledger).toEqual(new Set([a.id]));
  });

  it('does not overwrite the lease or the people on it, and tells the clean-up to leave them', () => {
    const mine = switched('2027-01');
    const { mapped: out, kept } = keepConsoleLeases(mapped, [mine], none);
    expect(out.rows.leases.some((l) => l.id === mine.id)).toBe(false);
    expect(out.rows.parties.some((p) => p.leaseId === mine.id)).toBe(false);
    expect(out.rows.people.some((p) => p.id === mine.people[0].id)).toBe(false);
    expect(kept.leases).toEqual(new Set([mine.id]));
    expect(kept.people).toEqual(new Set([mine.people[0].id]));
    expect(kept.units).toEqual(new Set([mine.unitId]));
  });

  it('a stay typed in both places stays one lease, with AppFolio’s payments on the console’s', () => {
    const mine: ConsoleLease = { id: 'made-here', unitId: unitId('N101'), startDate: '2026-06-01', endDate: '2027-06-15', fromAppFolio: false, billedHereFrom: null, people: [{ id: 'ana-here', name: 'Ana Lee' }] };
    const { mapped: out } = keepConsoleLeases(mapped, [mine], none);
    expect(out.rows.leases.some((l) => l.id === ana().id)).toBe(false);
    const lines = out.rows.ledger.filter((l) => l.leaseId === 'made-here');
    expect(lines.map((l) => [l.kind, l.personId])).toEqual([['payment', 'ana-here']]);
    expect(out.rows.ledger.some((l) => l.leaseId === ana().id)).toBe(false);
    // Another person's lease on the same unit, and Ana's neighbours, are untouched.
    expect(out.rows.leases.some((l) => l.id === lease('N101|2027-06-15|2028-05-31').id)).toBe(true);
  });

  it('every row left still points at a lease and a person that will be there', () => {
    const { mapped: out, kept } = keepConsoleLeases(mapped, [switched('2027-01')], none);
    const leases = new Set([...out.rows.leases.map((l) => l.id), ...kept.leases!]);
    const people = new Set([...out.rows.people.map((p) => p.id), ...kept.people!]);
    for (const row of [...out.rows.ledger, ...out.rows.parties]) {
      if (row.leaseId) expect(leases.has(row.leaseId as string)).toBe(true);
      if (row.personId) expect(people.has(row.personId as string)).toBe(true);
    }
  });
});
