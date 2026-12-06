/**
 * The FULL Salesforce export for BRSS, names and contact details included, for the final sync.
 * Run it on the machine where the sf CLI is signed in to production (`brss-prod`):
 *
 *   npx tsx scripts/brss-import/export.ts [--org brss-prod] [--dir data/brss/sf-export]
 *
 * READ-ONLY: it borrows the sf CLI's session and sends only GET requests (describe and SOQL
 * SELECT queries). It never creates, changes or deletes anything in Salesforce.
 *
 * Writes one .ndjson file per object plus aggregates.json (record counts, payment totals per year)
 * into the folder (git-ignored), the same shape the importer reads. Fields this login cannot read
 * are left out and listed. Prints counts only, never customer details.
 *
 * Card data: Salesforce holds only the card brand, last 4 digits and Stripe reference ids; those
 * are exported. Full card numbers are not in Salesforce and are never stored.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib';

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ORG = arg('--org') ?? 'brss-prod';
const DIR = path.resolve(arg('--dir') ?? path.join(REPO, 'data', 'brss', 'sf-export'));
const API = 'v60.0';

/**
 * What to read, per object. The first list is what the cloud export already had; `full` adds the
 * fields that hold customer details (and the few the cloud login could not read). Anything the
 * org does not have or this login cannot read is dropped (and listed), so the export still runs.
 */
const OBJECTS: { object: string; fields: string[]; full?: string[] }[] = [
  { object: 'User', fields: ['Id', 'ContactId', 'AccountId', 'UserType', 'IsActive', 'Graduation_Year__c', 'Department', 'College__c', 'Cornell_Affiliation__c', 'Referrer__c', 'SMS_Marketing_Consent__c', 'SMS_Marketing_Consent_Date__c', 'SMS_Marketing_Consent_Source__c', 'Marketing_Opt_Out__c', 'CreatedDate'],
    full: ['FirstName', 'LastName', 'Email', 'Phone', 'MobilePhone', 'SMS_Marketing_Consent_Phone__c', 'StripeId__c'] },
  { object: 'Order', fields: ['Id', 'OrderNumber', 'Name', 'Status', 'Type', 'Type__c', 'RecordType.Name', 'EffectiveDate', 'CreatedDate', 'LastModifiedDate', 'Customer__c', 'AccountId', 'StorageTermInMonths__c', 'Storage_Effective_Date__c', 'Order_Location__c', 'Warehouse_Notes__c', 'Large_Items__c', 'DeliveredToCustomer__c', 'ItemsDiscarded__c', 'UnpaidItems__c', 'Test_Order__c', 'ShipHomeState__c', 'ShipHomeZip__c', 'ShipHomeDate__c', 'ShipHomeZone__c', 'ShipToCornellNumPackages__c', 'InsurancePrepaidItems__c', 'DiscountAmount__c', 'TipAmount__c', 'Tax__c', 'OrderTotal__c', 'TotalAmount', 'CurrentBuilding__c', 'HousingUpdated__c', 'Campus_Category__c', 'Counter__c', 'Prearrival__c', 'OverdueMonthlyFee__c', 'OverdueMonthsCharged__c', 'StorageDeliveryScheduled__c', 'Master_Article_Status__c'],
    full: ['Description', 'NetID__c', 'CurrentRoom__c', 'ShipHomeAddressedTo__c', 'ShipHomeAddress1__c', 'ShipHomeAddress2__c', 'ShipHomeCity__c', 'ShipHomePhoneNumber__c', 'InsurancePerItem__c', 'Storage_Expiration_Date__c'] },
  { object: 'Appointment__c', fields: ['Id', 'Name', 'Order__c', 'Customer__c', 'Type__c', 'Status__c', 'Date__c', 'Time__c', 'Region__c', 'Building__c', 'State__c', 'Zip__c', 'ElevatorInBuilding__c', 'EstimatedBoxedItems__c', 'EstimatedNonBoxedItems__c', 'EstimatedNumberOfItems__c', 'PackingEstimate__c', 'ClassYear__c', 'IsCornellStudent__c', 'Truck__c', 'LastReminderSent__c', 'LastReminderType__c', 'CreatedDate'],
    full: ['StudentName__c', 'StudentEmail__c', 'PhoneNumber__c', 'NetID__c', 'RoomNumber__c', 'Address1__c', 'Address2__c', 'City__c', 'Notes__c', 'Description__c'] },
  { object: 'Article__c', fields: ['Id', 'Name', 'Customer__c', 'Type__c', 'Product__c', 'Weight__c', 'Length__c', 'Width__c', 'Height__c', 'BillableWeight__c', 'AdditionalInsurance__c', 'OtherStoragePrice__c', 'Status__c', 'Warehouse__c', 'Section__c', 'Row__c', 'Pallet_Number__c', 'CreatedDate'], full: ['Description__c'] },
  { object: 'OrderArticle__c', fields: ['Id', 'Order__c', 'Article__c', 'ReceivedFromZip__c', 'CreatedDate'], full: ['CornellShippingAccount__c'] },
  { object: 'OrderItem', fields: ['Id', 'OrderId', 'Product2Id', 'Quantity', 'UnitPrice', 'TotalPrice', 'ServiceDate', 'Location__c', 'Warehouse__c', 'CreatedDate'], full: ['Article__c', 'Status__c'] },
  { object: 'Payment__c', fields: ['Id', 'Name', 'Order__c', 'Amount__c', 'Type__c', 'AmountDescription__c', 'CardBrand__c', 'CardNumberLast4__c', 'CardStripeId__c', 'StripeId__c', 'Refunded__c', 'Refund_Amount__c', 'CreatedDate'], full: ['Refund_Notes__c'] },
  { object: 'Product2', fields: ['Id', 'Name', 'ProductCode', 'Family', 'Description', 'IsActive', 'NonBoxedItem__c', 'Prearrival__c'] },
  { object: 'PricebookEntry', fields: ['Id', 'Product2Id', 'UnitPrice', 'IsActive', 'Pricebook2.IsStandard', 'Pricebook2.Name'] },
  { object: 'BRSS_StorageTermProduct__c', fields: ['Id', 'Name', 'StorageTermInMonths__c', 'ProductId__c', 'IsOverweight__c'] },
  { object: 'ZipZone__c', fields: ['Id', 'Name', 'ZipCodeLow__c', 'ZipCodeHigh__c', 'Zone__c'] },
  { object: 'ZoneWeight__c', fields: ['Id', 'Zone__c', 'Weight__c', 'ShipToHomePrice__c', 'ShipToCornellPrice__c'] },
  { object: 'ApptNonavailability__c', fields: ['Id', 'Name', 'Date__c', 'EndDate__c', 'AllDay__c', 'Times__c', 'Building__c'] },
  { object: 'Truck__c', fields: ['Id', 'Name'] },
  { object: 'FAQ__c', fields: ['Id', 'Name', 'CreatedDate', 'LastModifiedDate', 'Answer__c', 'Category__c', 'Display_on_Website__c', 'Question__c'] },
  { object: 'About_Us__c', fields: ['Id', 'Name', 'CreatedDate', 'LastModifiedDate', 'Background__c', 'Description__c', 'Display_on_Website__c', 'First_Name__c', 'Last_Name__c', 'Role__c', 'SortNumber__c'] },
  { object: 'BRSS_ErrorLog__c', fields: ['Id', 'Name', 'Area__c', 'Message__c', 'RecordId__c', 'Notified__c', 'CreatedDate'] },
];

type Session = { token: string; instance: string };

function session(): Session {
  // The sf CLI's own stored login; the token is never printed.
  const out = execFileSync('sf', ['org', 'display', '--target-org', ORG, '--verbose', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const r = (JSON.parse(out) as { result?: { accessToken?: string; instanceUrl?: string } }).result;
  if (!r?.accessToken || !r.instanceUrl) throw new Error(`The sf CLI has no session for "${ORG}". Run: sf org login web --alias ${ORG}`);
  return { token: r.accessToken, instance: r.instanceUrl.replace(/\/$/, '') };
}

/** GET only. */
async function get<T>(s: Session, urlPath: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${s.instance}${urlPath}`, { method: 'GET', headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json' } });
    if (res.ok) return (await res.json()) as T;
    const body = (await res.text()).slice(0, 300);
    if (attempt < 4 && (res.status >= 500 || res.status === 429)) {
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      continue;
    }
    throw new Error(`Salesforce said ${res.status} for ${urlPath.split('?')[0]}: ${body}`);
  }
}

type QueryPage = { totalSize: number; done: boolean; nextRecordsUrl?: string; records: Record<string, unknown>[] };

const strip = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'attributes').map(([k, x]) => [k, strip(x)]));
  return v;
};

async function* query(s: Session, soql: string) {
  let page = await get<QueryPage>(s, `/services/data/${API}/query?q=${encodeURIComponent(soql)}`);
  for (;;) {
    for (const r of page.records) yield strip(r) as Record<string, unknown>;
    if (page.done || !page.nextRecordsUrl) return;
    page = await get<QueryPage>(s, page.nextRecordsUrl);
  }
}

async function readableFields(s: Session, object: string, wanted: string[]) {
  const d = await get<{ fields: { name: string; relationshipName: string | null }[] }>(s, `/services/data/${API}/sobjects/${object}/describe`);
  const names = new Set(d.fields.map((f) => f.name));
  const relations = new Set(d.fields.map((f) => f.relationshipName).filter(Boolean) as string[]);
  const keep: string[] = [];
  const dropped: string[] = [];
  for (const f of wanted) {
    const readable = f.includes('.') ? relations.has(f.split('.')[0]) : names.has(f);
    (readable ? keep : dropped).push(f);
  }
  return { keep, dropped };
}

async function main() {
  const s = session();
  fs.mkdirSync(DIR, { recursive: true });
  console.log(`Reading Salesforce (${ORG}) into ${path.relative(REPO, DIR) || DIR} - read-only queries.`);
  const counts: Record<string, number> = {};
  const notReadable: string[] = [];
  for (const { object, fields, full = [] } of OBJECTS) {
    const { keep, dropped } = await readableFields(s, object, [...fields, ...full]);
    if (!keep.includes('Id')) throw new Error(`${object}: this login cannot read it.`);
    for (const f of dropped) notReadable.push(`${object}.${f}`);
    const file = path.join(DIR, `${object}.ndjson`);
    const tmp = `${file}.tmp`;
    const w = fs.createWriteStream(tmp, { mode: 0o600 });
    let n = 0;
    for await (const record of query(s, `SELECT ${keep.join(', ')} FROM ${object}`)) {
      if (!w.write(JSON.stringify(record) + '\n')) await new Promise<void>((r) => w.once('drain', () => r()));
      n += 1;
    }
    await new Promise<void>((r, j) => w.end((e?: Error | null) => (e ? j(e) : r())));
    fs.renameSync(tmp, file);
    counts[object] = n;
    console.log(`  ${String(n).padStart(7)} ${object}`);
  }

  // Totals Salesforce reports itself, for the reconciliation.
  const rows = async (soql: string) => {
    const out: Record<string, unknown>[] = [];
    for await (const r of query(s, soql)) out.push(r);
    return out;
  };
  const aggregates = {
    exportedAt: new Date().toISOString().slice(0, 10),
    paymentsByYearType: (await rows('SELECT CALENDAR_YEAR(CreatedDate) y, Type__c t, COUNT(Id) n, SUM(Amount__c) amt, SUM(Refund_Amount__c) refunded FROM Payment__c GROUP BY CALENDAR_YEAR(CreatedDate), Type__c'))
      .map((r) => ({ y: Number(r.y), t: r.t ?? null, n: Number(r.n), amt: Number(r.amt ?? 0), refunded: r.refunded ?? null })),
    ordersByStatus: (await rows('SELECT Status s, COUNT(Id) n FROM Order GROUP BY Status')).map((r) => ({ s: r.s, n: Number(r.n) })),
    appointmentsByStatusType: (await rows('SELECT Status__c s, Type__c t, COUNT(Id) n FROM Appointment__c GROUP BY Status__c, Type__c')).map((r) => ({ s: r.s ?? null, t: r.t ?? null, n: Number(r.n) })),
    counts,
  };
  fs.writeFileSync(path.join(DIR, 'aggregates.json'), JSON.stringify(aggregates, null, 1), { mode: 0o600 });

  if (notReadable.length) console.log(`Not in the export (the org has no such field, or this login cannot read it): ${notReadable.join(', ')}`);
  console.log('Done. Next: scripts/aws/import-brss.sh (the website) or npx tsx scripts/brss-import/index.ts (this machine).');
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
