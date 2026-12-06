/**
 * People, leases and who is on them, from the Tenant Directory, the Rent Roll and Lease History.
 *
 * AppFolio's exports carry no occupancy id. An occupancy (here: a lease) is the people on one unit
 * who share the same lease-from and lease-to dates; its status is its primary tenant's; the rent
 * roll says which occupancy is the unit's live one. docs/real-estate/DECISIONS.md RE-9, RE-18.
 */
import { cents, day, firstEmail, firstPhone, leaseYearOf, nameKey, splitName, type Csv } from './lib';
import { withGroups, type MapContext, type Row, type Source } from './map-shared';
import type { UnitIndex } from './map-units';

type LeaseStatus = 'future' | 'current' | 'notice' | 'past';
const STATUS_RANK: Record<LeaseStatus, number> = { notice: 4, current: 3, future: 2, past: 1 };
const LEASE_STATUS: Record<string, LeaseStatus> = { Future: 'future', Current: 'current', Notice: 'notice', Past: 'past', Evict: 'notice' };
const PARTY_ROLE: Record<string, string> = { 'Financially Responsible': 'resident', 'Co-signer': 'cosigner', 'Other Occupant': 'occupant' };

type Member = { personKey: string; name: string; role: string; rent: number; primary: boolean; status: LeaseStatus };
type LeaseDraft = { key: string; unitName: string; status: LeaseStatus; start: string | null; end: string | null; moveIn: string | null; moveOut: string | null; rent: number; deposit: number; stale?: boolean; hasPrimary?: boolean; anyActive?: boolean; members: Member[] };
type History = { rent: number; deposit: number | null; moveOut: string | null; signing: string; countersignedOn: string | null };

/** One lease as the ledger step needs it: its dates and the people on it, by name. */
export type LeaseRef = { id: string; start: string | null; end: string | null; names: Map<string, string>; exact: Map<string, string> };
export type LeaseIndex = { people: Row[]; leases: Row[]; parties: Row[]; leasesByUnit: Map<string, LeaseRef[]> };

const isLive = (d: LeaseDraft) => d.status === 'current' || d.status === 'notice';

/** Step 1: every tenant-directory row becomes a person and a member of an occupancy draft. */
function collectDrafts(ctx: MapContext, tenantDirectory: Csv[], units: Map<string, Row>) {
  const people = new Map<string, Row>();
  const drafts = new Map<string, LeaseDraft>();
  for (const row of tenantDirectory) {
    const tenant = (row['Tenant'] ?? '').trim();
    const status = LEASE_STATUS[row['Status']];
    const unit = units.get((row['Unit'] ?? '').trim());
    if (!tenant || !status) continue;
    if (!unit) { ctx.skip('tenant on a unit that is not in the unit directory'); continue; }
    const email = firstEmail(row['Emails']);
    // One person = one name and email. With no email, the unit keeps two same-named people apart;
    // a name with no Latin letters is kept as written.
    const personKey = `person:${nameKey(tenant) || tenant.toLowerCase()}|${email ?? `@${unit.name}`}`;
    if (!people.has(personKey)) {
      const named = row['First Name'] || row['Last Name'] ? { first: (row['First Name'] ?? '').trim(), last: (row['Last Name'] ?? '').trim() } : splitName(row['Company Name'] || tenant);
      people.set(personKey, { ...ctx.base(personKey), firstName: named.first, lastName: named.last, email, phone: firstPhone(row['Phone Numbers']) });
    }
    addMember(drafts, row, String(unit.name), personKey, tenant, status);
  }
  return { people, drafts };
}

function addMember(drafts: Map<string, LeaseDraft>, row: Csv, unitName: string, personKey: string, tenant: string, status: LeaseStatus): void {
  const start = day(row['Lease From']);
  const end = day(row['Lease To']);
  const moveIn = day(row['Move-in']);
  const key = `lease:${unitName}|${start ?? `in:${moveIn ?? 'unknown'}`}|${end ?? 'open'}`;
  const draft = drafts.get(key) ?? { key, unitName, status, start, end, moveIn, moveOut: null, rent: 0, deposit: 0, members: [] };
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

/**
 * Step 2: the rent roll says which occupancy is each unit's live one, and whether it is on notice.
 * Other occupancies AppFolio still calls current are closed (if over) or folded into the live one.
 */
function chooseLiveLeases(ctx: MapContext, drafts: Map<string, LeaseDraft>, rentRoll: Map<string, Csv>): Set<string> {
  const byUnit = new Map<string, LeaseDraft[]>();
  for (const d of drafts.values()) byUnit.set(d.unitName, [...(byUnit.get(d.unitName) ?? []), d]);
  const liveKeys = new Set<string>();
  for (const [unitName, list] of byUnit) {
    const rr = rentRoll.get(unitName);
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
      if (other.end && other.end < ctx.today) {
        other.status = 'past';
        other.stale = true;
        ctx.skip('old lease still marked current in AppFolio (imported as past)');
      } else {
        live.members.push(...other.members.map((m) => ({ ...m, primary: false })));
        drafts.delete(other.key);
        ctx.skip('second current occupancy on a unit (its people were added to the live lease)');
      }
    }
  }
  return liveKeys;
}

/** Lease history knows the rent and deposit of past leases, and whether a lease document is signed. */
function readHistory(leaseHistory: Csv[]): Map<string, History> {
  const history = new Map<string, History>();
  for (const { row } of withGroups(leaseHistory, 'Unit Name')) {
    const countersignedOn = day(row['Countersigned Date']);
    const signing = countersignedOn ? 'signed' : row['Status'] === 'Pending' ? 'out_for_signing' : 'on_file';
    history.set(`${row['Unit Name'].trim()}|${day(row['Lease Start']) ?? ''}|${day(row['Lease End']) ?? ''}`, { rent: cents(row['Rent']) ?? 0, deposit: cents(row['Security Deposit']), moveOut: day(row['Move Out']), signing, countersignedOn });
  }
  return history;
}

/** Who co-signs for whom, from the applications: "Parent Name (Co-signer for Student Name)". */
function readCosigners(applications: Csv[]): Map<string, string> {
  const cosignerOf = new Map<string, string>();
  for (const row of applications) {
    const m = /^(.*?)\s*\(Co-signer for (.*)\)\s*$/.exec(row['Applicant(s)'] ?? '');
    if (m) cosignerOf.set(nameKey(m[1]), nameKey(m[2]));
  }
  return cosignerOf;
}

/** The people on one lease: one row per person and role, the rent holder marked, co-signers linked where known. */
function partiesOf(ctx: MapContext, d: LeaseDraft, leaseId: string, cosignerOf: Map<string, string>): Row[] {
  const parties: Row[] = [];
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
      if (target) cosignsForId = ctx.idOf(target.personKey);
    }
    parties.push({ ...ctx.base(key), leaseId, personId: ctx.idOf(m.personKey), role: m.role, isPrimary: m === primary, cosignsForId, afStatus: partyStatus });
  }
  return parties;
}

export function mapLeases(ctx: MapContext, src: Source, unitIndex: UnitIndex): LeaseIndex {
  const { units } = unitIndex;
  const { people, drafts } = collectDrafts(ctx, src.tenant_directory_all, units);
  const rentRoll = new Map<string, Csv>();
  for (const { row } of withGroups(src.rent_roll, 'Unit')) rentRoll.set(row['Unit'].trim(), row);
  const liveKeys = chooseLiveLeases(ctx, drafts, rentRoll);
  const history = readHistory(src.lease_history);
  const cosignerOf = readCosigners(src.rental_applications);

  const leases: Row[] = [];
  const parties: Row[] = [];
  const leasesByUnit = new Map<string, LeaseRef[]>();
  for (const d of drafts.values()) {
    const rr = liveKeys.has(d.key) ? rentRoll.get(d.unitName) : undefined;
    const hist = history.get(`${d.unitName}|${d.start ?? ''}|${d.end ?? ''}`);
    const start = d.start ?? d.moveIn;
    const lease = {
      ...ctx.base(d.key), unitId: units.get(d.unitName)!.id, status: d.status, leaseYear: leaseYearOf(start, d.end), startDate: start, endDate: d.end, moveIn: d.moveIn,
      moveOut: d.moveOut ?? hist?.moveOut ?? (d.status === 'past' ? d.end : null), rentCents: (rr ? cents(rr['Rent']) : null) ?? (d.rent || hist?.rent || 0),
      depositCents: (rr ? cents(rr['Deposit']) : null) ?? (d.deposit || hist?.deposit || 0), signing: hist?.signing ?? null, countersignedOn: hist?.countersignedOn ?? null, afStillCurrent: d.stale === true,
    };
    leases.push(lease);
    parties.push(...partiesOf(ctx, d, lease.id, cosignerOf));
    const list = leasesByUnit.get(d.unitName) ?? [];
    list.push({ id: lease.id, start, end: d.end, names: new Map(d.members.map((m) => [nameKey(m.name), ctx.idOf(m.personKey)])), exact: new Map(d.members.map((m) => [m.name, ctx.idOf(m.personKey)])) });
    leasesByUnit.set(d.unitName, list);
  }
  return { people: [...people.values()], leases, parties, leasesByUnit };
}
