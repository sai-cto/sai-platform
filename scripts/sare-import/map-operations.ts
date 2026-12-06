/** Maintenance (vendors, work orders, inspections, unit turns) and leasing (applications, showings). */
import { cents, day, firstEmail, firstPhone, hashKey, int, str, when } from './lib';
import { isGroup, isTotal, uniqueKeys, withGroups, type MapContext, type Row, type Source } from './map-shared';
import type { UnitIndex } from './map-units';

const WORK_ORDER_STATUS: Record<string, string> = {
  New: 'new', 'New by Appfolio': 'new', Assigned: 'assigned', 'Assigned by Appfolio': 'assigned', Scheduled: 'scheduled', Waiting: 'waiting',
  'Estimate Requested': 'waiting', Estimated: 'waiting', 'Work Done': 'work_done', 'Ready to Bill': 'work_done', Completed: 'completed',
  'Completed No Need To Bill': 'completed', Canceled: 'canceled',
};
const WORK_ORDER_TYPE: Record<string, string> = { Resident: 'resident', Internal: 'internal', 'Unit Turn': 'unit_turn' };
const APPLICATION_STATUS: Record<string, string> = {
  New: 'new', 'In Review': 'in_review', 'In Screening': 'in_review', 'Info Needed': 'in_review', 'Pre-Approved': 'in_review', 'Decision Pending': 'decision_pending',
  Approved: 'approved', Denied: 'denied', Canceled: 'canceled', Converting: 'converting', Converted: 'converted',
};

export function mapVendors(ctx: MapContext, src: Source): Map<string, Row> {
  const vendors = new Map<string, Row>();
  for (const row of src.vendors) {
    const company = (row['Company Name'] || row['Name'] || '').trim();
    if (!company || isGroup(company) || isTotal(company) || vendors.has(company)) continue;
    vendors.set(company, {
      ...ctx.base(`vendor:${company}`), company, contactName: str(row['Name'], 200), trade: str(row['Vendor Trades'], 200), phone: firstPhone(row['Phone Numbers']), email: firstEmail(row['Email']),
      insuranceExpires: day(row['Liability Insurance Expiration']), doNotUse: row['Marked as do not use'] === 'Yes',
    });
  }
  return vendors;
}

export function mapWorkOrders(ctx: MapContext, src: Source, { findUnit, propertyOf }: UnitIndex, vendors: Map<string, Row>): Row[] {
  const workOrders: Row[] = [];
  for (const { row, group } of withGroups(src.work_orders, 'Property')) {
    const number = (row['Work Order Number'] ?? '').trim();
    if (!number) continue;
    const unit = findUnit(row['Unit']);
    workOrders.push({
      ...ctx.base(`work-order:${number}`), number, propertyId: propertyOf(row['Property Name'] || group).id, unitId: unit?.id ?? null, type: WORK_ORDER_TYPE[row['Work Order Type']] ?? 'internal',
      priority: (row['Priority'] || 'Normal').toLowerCase(), status: WORK_ORDER_STATUS[row['Status']] ?? 'new', description: str(row['Job Description'] || row['Service Request Description'], 4000) ?? 'No description',
      vendorId: vendors.get((row['Vendor'] ?? '').trim())?.id ?? null, assignee: str(row['Assigned User'], 200), requestedBy: str(row['Requesting Resident'] || row['Primary Resident'], 200),
      requestedAt: when(row['Created At']), scheduledOn: day(row['Scheduled Start']), completedOn: day(row['Completed On']), amountCents: cents(row['Amount']), statusNotes: str(row['Status Notes'], 2000),
    });
  }
  return workOrders;
}

export function mapInspections(ctx: MapContext, src: Source, { findUnit }: UnitIndex): Row[] {
  const inspections: Row[] = [];
  const inspectionKey = uniqueKeys();
  for (const row of src.inspections) {
    const name = (row['Inspection Name'] ?? '').trim();
    if (!name || !row['Status']) continue;
    inspections.push({ ...ctx.base(inspectionKey(`inspection:${hashKey(name, row['Unit'], row['Inspection Date'], row['Created On'])}`)), unitId: findUnit(row['Unit'])?.id ?? null, name, status: row['Status'].toLowerCase(), day: day(row['Inspection Date']), doneOn: day(row['Marked Done On']) });
  }
  return inspections;
}

export function mapUnitTurns(ctx: MapContext, src: Source, { findUnit }: UnitIndex): Row[] {
  const unitTurns: Row[] = [];
  for (const row of src.unit_turns) {
    const turnId = (row['Unit Turn ID'] ?? '').trim();
    const unit = findUnit(row['Unit']);
    if (!turnId) continue;
    if (!unit) { ctx.skip('unit turn on a unit that is not in the unit directory'); continue; }
    const total = int(row['Total Days to Complete']);
    unitTurns.push({ ...ctx.base(`unit-turn:${turnId}`), unitId: unit.id, moveOutDate: day(row['Move Out Date']), turnEndDate: day(row['Turn End Date']), moveInDate: day(row['Move In Date']), targetDays: int(row['Target Days to Complete']), totalDays: total != null && total >= 0 ? total : null, billedCents: cents(row['Total Billed']) });
  }
  return unitTurns;
}

export function mapApplications(ctx: MapContext, src: Source, { findUnit }: UnitIndex): Row[] {
  const applications: Row[] = [];
  const applicationKey = uniqueKeys();
  for (const row of src.rental_applications) {
    const raw = (row['Applicant(s)'] ?? '').trim();
    if (!raw || isGroup(raw) || !day(row['Received'])) continue;
    const m = /^(.*?)\s*\(Co-signer for (.*)\)\s*$/.exec(raw);
    applications.push({
      ...ctx.base(applicationKey(`application:${hashKey(raw, row['Received'], row['Unit Name'])}`)), applicant: (m ? m[1] : raw).slice(0, 200), cosignerFor: m ? m[2].slice(0, 200) : null, unitId: findUnit(row['Unit Name'])?.id ?? null,
      unitWanted: str(row['Unit Type'] || row['Applying For'], 200), receivedAt: when(row['Received']), desiredMoveIn: day(row['Desired Move In']), leaseStart: day(row['Lease Start Date']),
      status: APPLICATION_STATUS[row['Status']] ?? 'new', source: str(row['Lead Source'], 200), groupRef: str(row['Rental Application Group ID'], 50),
    });
  }
  return applications;
}

export function mapShowings(ctx: MapContext, src: Source, { findUnit }: UnitIndex): Row[] {
  const showings: Row[] = [];
  const showingKey = uniqueKeys();
  for (const row of src.showings) {
    const prospect = (row['Guest Card Name'] ?? '').trim();
    if (!prospect || isGroup(prospect) || !row['Status']) continue;
    showings.push({ ...ctx.base(showingKey(`showing:${hashKey(prospect, row['Showing Unit'], row['Showing Time'])}`)), prospect: prospect.slice(0, 200), unitId: findUnit(row['Showing Unit'])?.id ?? null, unitText: str(row['Showing Unit'], 200), at: when(row['Showing Time']), status: row['Status'], source: str(row['Source'], 200), assignee: str(row['Assigned User'], 200) });
  }
  return showings;
}
