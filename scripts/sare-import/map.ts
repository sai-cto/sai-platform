/**
 * Turns the AppFolio report exports into rows for the sare_* tables. Pure: reads files, returns
 * rows, writes nothing. docs/real-estate/SPEC.md has the column-by-column mapping; the judgment
 * calls (what a "lease" is, who holds the rent) are in docs/real-estate/DECISIONS.md.
 */
import { cents, day, firstEmail, firstPhone, hashKey, int, leaseYearOf, nameKey, propertyName, readExport, splitName, stableId, str, when, type Csv } from './lib';

export type Row = Record<string, unknown> & { id: string; afKey: string };
export type TableKey = 'properties' | 'units' | 'people' | 'leases' | 'parties' | 'ledger' | 'vendors' | 'workOrders' | 'applications' | 'showings' | 'inspections' | 'unitTurns';
export type Mapped = { rows: Record<TableKey, Row[]>; sourceCounts: Record<string, number>; skipped: Record<string, number> };

type LeaseStatus = 'future' | 'current' | 'notice' | 'past';
const STATUS_RANK: Record<LeaseStatus, number> = { notice: 4, current: 3, future: 2, past: 1 };
const LEASE_STATUS: Record<string, LeaseStatus> = { Future: 'future', Current: 'current', Notice: 'notice', Past: 'past', Evict: 'notice' };
const PARTY_ROLE: Record<string, string> = { 'Financially Responsible': 'resident', 'Co-signer': 'cosigner', 'Other Occupant': 'occupant' };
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

/** A group header ("-> Property …") or a totals row, not a record. */
/** A unit's short name ("S401") must be at least this long to stand in for the full name. */
const MIN_ALIAS_LENGTH = 3;

const isGroup = (first: string) => first.startsWith('->');
const isTotal = (first: string) => /^Total\b|^\d+ Units?$/.test(first);

/** Report rows with the group header each one sits under. */
function withGroups(rows: Csv[], firstColumn: string): { row: Csv; group: string }[] {
  const out: { row: Csv; group: string }[] = [];
  let group = '';
  for (const row of rows) {
    const first = (row[firstColumn] ?? '').trim();
    if (isGroup(first)) group = first.replace(/^->\s*/, '');
    else if (first && !isTotal(first)) out.push({ row, group });
  }
  return out;
}

/** Gives repeated keys a counter so two identical export rows stay two records. */
function uniqueKeys() {
  const seen = new Map<string, number>();
  return (key: string) => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
}

type LeaseDraft = { key: string; unitName: string; status: LeaseStatus; start: string | null; end: string | null; moveIn: string | null; moveOut: string | null; rent: number; deposit: number; stale?: boolean; hasPrimary?: boolean; anyActive?: boolean; members: { personKey: string; name: string; role: string; rent: number; primary: boolean; status: LeaseStatus }[] };

export function mapExports(dir: string, businessId: string, environment: string, today: string = new Date().toISOString().slice(0, 10)): Mapped {
  const base = (key: string) => ({ id: stableId(businessId, environment, key), businessId, environment, afKey: key });
  const idOf = (key: string) => stableId(businessId, environment, key);
  const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const files = ['unit_directory', 'tenant_directory_all', 'rent_roll', 'lease_history', 'charges', 'receipts', 'vendors', 'work_orders', 'rental_applications', 'showings', 'inspections', 'unit_turns'] as const;
  const src = Object.fromEntries(files.map((f) => [f, readExport(dir, f)])) as Record<(typeof files)[number], Csv[]>;

  // ---- properties and units --------------------------------------------------------------------
  const properties = new Map<string, Row>();
  const units = new Map<string, Row>();
  const propertyOf = (raw: string): Row => {
    const name = propertyName(raw);
    if (!properties.has(name)) properties.set(name, { ...base(`property:${name}`), name, kind: /Residences/i.test(name) ? 'residential' : 'commercial', address: '409 College Ave, Ithaca, NY 14850' });
    return properties.get(name)!;
  };
  for (const { row, group } of withGroups(src.unit_directory, 'Unit Name')) {
    const name = row['Unit Name'].trim();
    if (units.has(name)) throw new Error(`Two units are both called "${name}": the import matches units by name.`);
    const property = propertyOf(row['Property Name'] || group);
    units.set(name, {
      ...base(`unit:${name}`), propertyId: property.id, name, unitType: str(row['Unit Type']), bedrooms: int(row['Bedrooms']), bathrooms: str(row['Bathrooms']),
      sqft: int(row['Sqft']), marketRentCents: cents(row['Market Rent']), defaultDepositCents: cents(row['Default Deposit']), isRevenue: row['Revenue'] !== 'No',
      rentReady: row['Rent Ready'] ? row['Rent Ready'] === 'Yes' : null,
    });
  }
  /** The unit a free-text cell names: an exact name, or the longest unit name inside it. */
  // Older reports call "409 College Ave Residences - Existing-S401" just "S401".
  const lookup = new Map<string, Row>(units);
  const shortNames = new Map<string, Row[]>();
  for (const [name, unit] of units) {
    const short = name.slice(name.lastIndexOf('-') + 1).trim();
    if (short.length >= MIN_ALIAS_LENGTH && short !== name) shortNames.set(short, [...(shortNames.get(short) ?? []), unit]);
  }
  // Only an unambiguous short name is used: one unit, and not already a unit's full name.
  for (const [short, matches] of shortNames) if (matches.length === 1 && !lookup.has(short)) lookup.set(short, matches[0]);
  const unitNames = [...lookup.keys()].sort((a, b) => b.length - a.length);
  const findUnit = (text: string): Row | null => {
    const t = (text ?? '').trim();
    if (!t) return null;
    if (lookup.has(t)) return lookup.get(t)!;
    const hit = unitNames.find((n) => new RegExp(`(^|[^A-Za-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`).test(t));
    return hit ? lookup.get(hit)! : null;
  };

  // ---- people, leases and who is on them --------------------------------------------------------
  // AppFolio's occupancy = the people on one unit who share the same lease-from and lease-to dates.
  const people = new Map<string, Row>();
  const drafts = new Map<string, LeaseDraft>();
  for (const row of src.tenant_directory_all) {
    const tenant = (row['Tenant'] ?? '').trim();
    const status = LEASE_STATUS[row['Status']];
    const unit = units.get((row['Unit'] ?? '').trim());
    if (!tenant || !status) continue;
    if (!unit) { skip('tenant on a unit that is not in the unit directory'); continue; }
    const email = firstEmail(row['Emails']);
    // One person = one name and email. With no email, the unit keeps two same-named people apart;
    // a name with no Latin letters is kept as written.
    const personKey = `person:${nameKey(tenant) || tenant.toLowerCase()}|${email ?? `@${unit.name}`}`;
    if (!people.has(personKey)) {
      const named = row['First Name'] || row['Last Name'] ? { first: (row['First Name'] ?? '').trim(), last: (row['Last Name'] ?? '').trim() } : splitName(row['Company Name'] || tenant);
      people.set(personKey, { ...base(personKey), firstName: named.first, lastName: named.last, email, phone: firstPhone(row['Phone Numbers']) });
    }
    const start = day(row['Lease From']);
    const end = day(row['Lease To']);
    const moveIn = day(row['Move-in']);
    const key = `lease:${unit.name}|${start ?? `in:${moveIn ?? 'unknown'}`}|${end ?? 'open'}`;
    const draft = drafts.get(key) ?? { key, unitName: String(unit.name), status, start, end, moveIn, moveOut: null, rent: 0, deposit: 0, members: [] };
    // An occupancy has the status of its primary tenant. (Co-signers are sometimes left "Current" on leases long over.)
    const isPrimary = row['Primary Tenant'] === 'Yes';
    if (isPrimary) { draft.status = status; draft.hasPrimary = true; }
    else if (!draft.hasPrimary && STATUS_RANK[status] > STATUS_RANK[draft.status]) draft.status = status;
    if (status === 'current' || status === 'notice') draft.anyActive = true;
    if (moveIn && (!draft.moveIn || moveIn < draft.moveIn)) draft.moveIn = moveIn;
    const moveOut = day(row['Move-out']);
    if (moveOut && (!draft.moveOut || moveOut > draft.moveOut)) draft.moveOut = moveOut;
    const rent = cents(row['Rent']) ?? 0;
    draft.rent = Math.max(draft.rent, rent);
    draft.deposit = Math.max(draft.deposit, cents(row['Deposit']) ?? 0);
    draft.members.push({ personKey, name: tenant, role: PARTY_ROLE[row['Tenant Type']] ?? 'occupant', rent, primary: isPrimary, status });
    drafts.set(key, draft);
  }

  // The rent roll says which occupancy is the unit's live one, and whether it is on notice.
  const rentRoll = new Map<string, Csv>();
  for (const { row } of withGroups(src.rent_roll, 'Unit')) rentRoll.set(row['Unit'].trim(), row);
  const byUnitDrafts = new Map<string, LeaseDraft[]>();
  for (const d of drafts.values()) byUnitDrafts.set(d.unitName, [...(byUnitDrafts.get(d.unitName) ?? []), d]);
  const liveKeys = new Set<string>();
  for (const [unitName, list] of byUnitDrafts) {
    const rr = rentRoll.get(unitName);
    const isLive = (d: LeaseDraft) => d.status === 'current' || d.status === 'notice';
    // Any occupancy with someone still marked current could be the live one; the rent roll decides.
    const candidates = list.filter((d) => d.anyActive);
    if (candidates.length === 0) continue;
    const rrName = nameKey(rr?.['Tenant'] ?? '');
    const live =
      (rr && candidates.find((d) => d.start === day(rr['Lease From']) && d.end === day(rr['Lease To']))) ||
      (rr && candidates.find((d) => d.members.some((m) => m.primary && nameKey(m.name) === rrName))) ||
      [...candidates].sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || (b.end ?? '9999').localeCompare(a.end ?? '9999'))[0];
    liveKeys.add(live.key);
    live.status = rr?.['Status']?.startsWith('Notice') ? 'notice' : 'current';
    for (const other of candidates) {
      if (other === live || !isLive(other)) continue; // a lingering co-signer does not make a past lease current
      // AppFolio still has this occupancy as current, but the unit's live occupancy is another one.
      if (other.end && other.end < today) {
        other.status = 'past';
        other.stale = true;
        skip('old lease still marked current in AppFolio (imported as past)');
      } else {
        live.members.push(...other.members.map((m) => ({ ...m, primary: false })));
        drafts.delete(other.key);
        skip('second current occupancy on a unit (its people were added to the live lease)');
      }
    }
  }
  // Lease history knows the rent and deposit of past leases.
  const history = new Map<string, { rent: number; deposit: number | null; moveOut: string | null; signing: string; countersignedOn: string | null }>();
  for (const { row } of withGroups(src.lease_history, 'Unit Name')) {
    const countersignedOn = day(row['Countersigned Date']);
    const signing = countersignedOn ? 'signed' : row['Status'] === 'Pending' ? 'out_for_signing' : 'on_file';
    history.set(`${row['Unit Name'].trim()}|${day(row['Lease Start']) ?? ''}|${day(row['Lease End']) ?? ''}`, { rent: cents(row['Rent']) ?? 0, deposit: cents(row['Security Deposit']), moveOut: day(row['Move Out']), signing, countersignedOn });
  }
  // Who co-signs for whom, from the applications: "Parent Name (Co-signer for Student Name)".
  const cosignerOf = new Map<string, string>();
  for (const row of src.rental_applications) {
    const m = /^(.*?)\s*\(Co-signer for (.*)\)\s*$/.exec(row['Applicant(s)'] ?? '');
    if (m) cosignerOf.set(nameKey(m[1]), nameKey(m[2]));
  }

  const leases: Row[] = [];
  const parties: Row[] = [];
  /** unit name → its leases, for matching ledger rows. */
  const leasesByUnit = new Map<string, { id: string; start: string | null; end: string | null; names: Map<string, string>; exact: Map<string, string> }[]>();
  for (const d of drafts.values()) {
    const rr = liveKeys.has(d.key) ? rentRoll.get(d.unitName) : undefined;
    const hist = history.get(`${d.unitName}|${d.start ?? ''}|${d.end ?? ''}`);
    const start = d.start ?? d.moveIn;
    const lease = {
      ...base(d.key), unitId: units.get(d.unitName)!.id, status: d.status, leaseYear: leaseYearOf(start, d.end), startDate: start, endDate: d.end, moveIn: d.moveIn,
      moveOut: d.moveOut ?? hist?.moveOut ?? (d.status === 'past' ? d.end : null), rentCents: (rr ? cents(rr['Rent']) : null) ?? (d.rent || hist?.rent || 0),
      depositCents: (rr ? cents(rr['Deposit']) : null) ?? (d.deposit || hist?.deposit || 0), signing: hist?.signing ?? null, countersignedOn: hist?.countersignedOn ?? null, afStillCurrent: d.stale === true,
    };
    leases.push(lease);

    const residents = d.members.filter((m) => m.role === 'resident');
    const primary = residents.find((m) => m.primary) ?? [...residents].sort((a, b) => b.rent - a.rent)[0];
    const seen = new Set<string>();
    for (const m of d.members) {
      const key = `party:${d.key}|${m.personKey}|${m.role}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const sameParty = d.members.filter((o) => o.personKey === m.personKey && o.role === m.role);
      const partyStatus = [...sameParty].sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status])[0].status;
      let cosignsForId: string | null = null;
      if (m.role === 'cosigner') {
        const named = cosignerOf.get(nameKey(m.name));
        const surname = splitName(m.name).last.toLowerCase();
        const sameSurname = residents.filter((r) => splitName(r.name).last.toLowerCase() === surname);
        const target = residents.find((r) => nameKey(r.name) === named) ?? (sameSurname.length === 1 ? sameSurname[0] : undefined);
        if (target) cosignsForId = idOf(target.personKey);
      }
      parties.push({ ...base(key), leaseId: lease.id, personId: idOf(m.personKey), role: m.role, isPrimary: m === primary, cosignsForId, afStatus: partyStatus });
    }
    const list = leasesByUnit.get(d.unitName) ?? [];
    list.push({ id: lease.id, start, end: d.end, names: new Map(d.members.map((m) => [nameKey(m.name), idOf(m.personKey)])), exact: new Map(d.members.map((m) => [m.name, idOf(m.personKey)])) });
    leasesByUnit.set(d.unitName, list);
  }

  /** The one unit a person has ever leased (null when none or several). */
  const unitsOfName = new Map<string, Set<string>>();
  for (const [unitName, list] of leasesByUnit) for (const l of list) for (const n of l.names.keys()) unitsOfName.set(n, (unitsOfName.get(n) ?? new Set()).add(unitName));
  const unitOfPayer = (who: string): Row | null => {
    const found = unitsOfName.get(nameKey(who));
    return found && found.size === 1 ? units.get([...found][0])! : null;
  };

  /** The lease a charge or receipt belongs to: on that unit, naming that person, nearest in time. */
  const leaseFor = (unitName: string, who: string, date: string): { leaseId: string | null; personId: string | null } => {
    const all = leasesByUnit.get(unitName) ?? [];
    if (all.length === 0) return { leaseId: null, personId: null };
    // The name exactly as AppFolio writes it first (one person can be entered twice, spelled two ways), then the same words.
    const key = nameKey(who);
    const exact = all.filter((l) => l.exact.has(who.trim()));
    const named = exact.length ? exact : all.filter((l) => l.names.has(key));
    const pool = named.length ? named : all;
    const distance = (l: (typeof all)[number]) => (l.start && date < l.start ? Date.parse(l.start) - Date.parse(date) : l.end && date > l.end ? Date.parse(date) - Date.parse(l.end) : 0);
    const lease = [...pool].sort((a, b) => distance(a) - distance(b))[0];
    return { leaseId: lease.id, personId: lease.exact.get(who.trim()) ?? lease.names.get(key) ?? null };
  };
  const NO_LEASE = { leaseId: null, personId: null };

  // ---- ledger: charges and receipts ------------------------------------------------------------
  const ledger: Row[] = [];
  const chargeKey = uniqueKeys();
  for (const row of src.charges) {
    const date = day(row['Charge Date']);
    const amount = cents(row['Charge Amount']);
    if (!date || amount == null) continue;
    const unit = findUnit(row['Unit']);
    if (!unit) skip('charge with no unit (kept, not tied to a lease)');
    ledger.push({
      ...base(chargeKey(`charge:${hashKey(date, row['Account Name'], row['Charged to'], row['Charge Amount'], row['Unit'], row['Charge Description'], row['Created At'])}`)),
      ...(unit ? leaseFor(String(unit.name), row['Charged to'] ?? '', date) : NO_LEASE), unitId: unit?.id ?? null, day: date, kind: 'charge', account: str(row['Account Name'], 200),
      description: str(row['Charge Description'], 500), amountCents: amount, paidCents: cents(row['Paid Amount']) ?? 0, paymentType: str(row['Receipt Type'], 100), reference: str(row['Receipt Reference'], 200), party: str(row['Charged to'], 200),
    });
  }
  const receiptKey = uniqueKeys();
  for (const { row, group } of withGroups(src.receipts, 'Property')) {
    const date = day(row['Receipt Date']);
    const amount = cents(row['Receipt Amount']);
    if (!date || amount == null) continue;
    // Commercial receipts name only the property: the payer's own lease says which space it is.
    const unit = findUnit((row['Property'] ?? '').split('|')[0]) ?? unitOfPayer(row['Payee'] ?? '');
    if (!unit) skip('receipt with no unit (kept, not tied to a lease)');
    ledger.push({
      ...base(receiptKey(`receipt:${hashKey(date, row['Payee'], row['Receipt Amount'], row['Reference'], row['Property'], row['Remarks'])}`)),
      ...(unit ? leaseFor(String(unit.name), row['Payee'] ?? '', date) : NO_LEASE), unitId: unit?.id ?? null, day: date, kind: 'payment', account: null,
      description: str(row['Remarks'], 500), amountCents: amount, paidCents: null, paymentType: str(row['Payment Type'] || group, 100), reference: str(row['Reference'], 200), party: str(row['Payee'], 200),
    });
  }

  // ---- maintenance -----------------------------------------------------------------------------
  const vendors = new Map<string, Row>();
  for (const row of src.vendors) {
    const company = (row['Company Name'] || row['Name'] || '').trim();
    if (!company || isGroup(company) || isTotal(company) || vendors.has(company)) continue;
    vendors.set(company, {
      ...base(`vendor:${company}`), company, contactName: str(row['Name'], 200), trade: str(row['Vendor Trades'], 200), phone: firstPhone(row['Phone Numbers']), email: firstEmail(row['Email']),
      insuranceExpires: day(row['Liability Insurance Expiration']), doNotUse: row['Marked as do not use'] === 'Yes',
    });
  }
  const workOrders: Row[] = [];
  for (const { row, group } of withGroups(src.work_orders, 'Property')) {
    const number = (row['Work Order Number'] ?? '').trim();
    if (!number) continue;
    const unit = findUnit(row['Unit']);
    workOrders.push({
      ...base(`work-order:${number}`), number, propertyId: propertyOf(row['Property Name'] || group).id, unitId: unit?.id ?? null, type: WORK_ORDER_TYPE[row['Work Order Type']] ?? 'internal',
      priority: (row['Priority'] || 'Normal').toLowerCase(), status: WORK_ORDER_STATUS[row['Status']] ?? 'new', description: str(row['Job Description'] || row['Service Request Description'], 4000) ?? 'No description',
      vendorId: vendors.get((row['Vendor'] ?? '').trim())?.id ?? null, assignee: str(row['Assigned User'], 200), requestedBy: str(row['Requesting Resident'] || row['Primary Resident'], 200),
      requestedAt: when(row['Created At']), scheduledOn: day(row['Scheduled Start']), completedOn: day(row['Completed On']), amountCents: cents(row['Amount']), statusNotes: str(row['Status Notes'], 2000),
    });
  }
  const inspections: Row[] = [];
  const inspectionKey = uniqueKeys();
  for (const row of src.inspections) {
    const name = (row['Inspection Name'] ?? '').trim();
    if (!name || !row['Status']) continue;
    inspections.push({ ...base(inspectionKey(`inspection:${hashKey(name, row['Unit'], row['Inspection Date'], row['Created On'])}`)), unitId: findUnit(row['Unit'])?.id ?? null, name, status: row['Status'].toLowerCase(), day: day(row['Inspection Date']), doneOn: day(row['Marked Done On']) });
  }
  const unitTurns: Row[] = [];
  for (const row of src.unit_turns) {
    const turnId = (row['Unit Turn ID'] ?? '').trim();
    const unit = findUnit(row['Unit']);
    if (!turnId) continue;
    if (!unit) { skip('unit turn on a unit that is not in the unit directory'); continue; }
    const total = int(row['Total Days to Complete']);
    unitTurns.push({ ...base(`unit-turn:${turnId}`), unitId: unit.id, moveOutDate: day(row['Move Out Date']), turnEndDate: day(row['Turn End Date']), moveInDate: day(row['Move In Date']), targetDays: int(row['Target Days to Complete']), totalDays: total != null && total >= 0 ? total : null, billedCents: cents(row['Total Billed']) });
  }

  // ---- leasing ---------------------------------------------------------------------------------
  const applications: Row[] = [];
  const applicationKey = uniqueKeys();
  for (const row of src.rental_applications) {
    const raw = (row['Applicant(s)'] ?? '').trim();
    if (!raw || isGroup(raw) || !day(row['Received'])) continue;
    const m = /^(.*?)\s*\(Co-signer for (.*)\)\s*$/.exec(raw);
    applications.push({
      ...base(applicationKey(`application:${hashKey(raw, row['Received'], row['Unit Name'])}`)), applicant: (m ? m[1] : raw).slice(0, 200), cosignerFor: m ? m[2].slice(0, 200) : null, unitId: findUnit(row['Unit Name'])?.id ?? null,
      unitWanted: str(row['Unit Type'] || row['Applying For'], 200), receivedAt: when(row['Received']), desiredMoveIn: day(row['Desired Move In']), leaseStart: day(row['Lease Start Date']),
      status: APPLICATION_STATUS[row['Status']] ?? 'new', source: str(row['Lead Source'], 200), groupRef: str(row['Rental Application Group ID'], 50),
    });
  }
  const showings: Row[] = [];
  const showingKey = uniqueKeys();
  for (const row of src.showings) {
    const prospect = (row['Guest Card Name'] ?? '').trim();
    if (!prospect || isGroup(prospect) || !row['Status']) continue;
    showings.push({ ...base(showingKey(`showing:${hashKey(prospect, row['Showing Unit'], row['Showing Time'])}`)), prospect: prospect.slice(0, 200), unitId: findUnit(row['Showing Unit'])?.id ?? null, unitText: str(row['Showing Unit'], 200), at: when(row['Showing Time']), status: row['Status'], source: str(row['Source'], 200), assignee: str(row['Assigned User'], 200) });
  }

  return {
    rows: { properties: [...properties.values()], units: [...units.values()], people: [...people.values()], leases, parties, ledger, vendors: [...vendors.values()], workOrders, applications, showings, inspections, unitTurns },
    sourceCounts: Object.fromEntries(files.map((f) => [f, src[f].length])),
    skipped,
  };
}
