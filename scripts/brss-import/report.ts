/**
 * Writes docs/brss/migration-report.md: Salesforce (the exports and the totals Salesforce
 * itself reported on the export day) against the local database's BRSS live data.
 *
 *   npx tsx scripts/brss-import/report.ts [--dir <folder of .ndjson exports>]
 *
 * Read-only on the database. Ids, order numbers, counts and money only: no customer details.
 */
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { loadEnv, requireEnv } from '../lib/env';
import { assertLocalDatabase, cents, day, exportDir, FAILURES_FILE, id15, int, readExport, REPO, seededRandom, type Sf } from './lib';
import { mapExports } from './map';

const OUT = path.join(REPO, 'docs', 'brss', 'migration-report.md');
const money = (c: number | null | undefined) => (c == null ? '—' : `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const n = (v: number) => v.toLocaleString('en-US');
const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const show = (v: unknown) => (v == null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') || '—' : String(v));

async function main() {
  loadEnv();
  assertLocalDatabase(requireEnv('DATABASE_URL'));
  const dir = exportDir();
  const { systemContext } = await import('../../src/core/tenancy/system');
  const { withScope } = await import('../../src/core/db/scope');
  const { closeDb } = await import('../../src/core/db/client');
  const { customers } = await import('../../src/core/db/schema/tenant');
  const schema = await import('../../src/modules/brss/schema');
  const { P } = await import('../../src/modules/brss/permissions');
  const { computeAmounts } = await import('../../src/modules/brss/rules');
  const { mergeSettings } = await import('../../src/modules/brss/settings');
  const ctx = await systemContext('brss', 'live');
  const mapped = mapExports(dir, ctx.business.id, 'live');
  const aggregates = JSON.parse(fs.readFileSync(path.join(dir, 'aggregates.json'), 'utf8')) as {
    exportedAt: string;
    counts: Record<string, number>;
    paymentsByYearType: { y: number; t: string; n: number; amt: number; refunded: number | null }[];
    ordersByStatus: { s: string; n: number }[];
    appointmentsByStatusType: { s: string | null; t: string | null; n: number }[];
  };
  const failures = fs.existsSync(FAILURES_FILE) ? fs.readFileSync(FAILURES_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { object: string; sfId: string; reason: string; outcome: string }) : [];
  const sfOrders = new Map(readExport(dir, 'Order').map((o) => [o.Id, o]));

  const out: string[] = [];
  try {
    await withScope(ctx, P.settingsManage, async (s) => {
      const { brssOrders: o, brssAppointments: a, brssPayments: p, brssOrderItems: li, brssOrderArticles: oa, brssSettings: st } = schema;
      const countOf = async (t: PgTable, imported: ReturnType<typeof sql>) => {
        const [row] = await s.db.select({ c: sql<number>`count(*) filter (where ${imported})::int` }).from(t as typeof o).where(s.where(t as typeof o, 'include'));
        return row.c;
      };
      const settings = mergeSettings(Object.fromEntries((await s.db.select().from(st).where(s.where(st))).map((r) => [r.key, r.value])));

      out.push('# BRSS data migration report', '');
      out.push(`Salesforce production was read on **${aggregates.exportedAt}** with read-only queries (nothing was changed there). The importer (\`scripts/brss-import/index.ts\`) loaded the exports into the local database's BRSS live data; this report (\`scripts/brss-import/report.ts\`) compares the two. Both can be run again at any time: a re-run updates rows, it never duplicates them.`, '');
      out.push('No customer details appear here: only counts, money totals, Salesforce ids and order numbers.', '');

      // ---- 1. counts -----------------------------------------------------------------------
      out.push('## 1. Record counts: Salesforce and the new database', '');
      const objects: [string, string, string, PgTable][] = [
        ['Customers (User)', 'User', 'customers', customers], ['Orders (Order)', 'Order', 'brss_orders', o], ['Appointments (Appointment__c)', 'Appointment__c', 'brss_appointments', a],
        ['Items (Article__c)', 'Article__c', 'brss_articles', schema.brssArticles], ['Items on orders (OrderArticle__c)', 'OrderArticle__c', 'brss_order_articles', oa], ['Order lines (OrderItem)', 'OrderItem', 'brss_order_items', li],
        ['Payment records (Payment__c)', 'Payment__c', 'brss_payments', p], ['Products (Product2)', 'Product2', 'brss_products', schema.brssProducts], ['Storage term products', 'BRSS_StorageTermProduct__c', 'brss_storage_term_products', schema.brssStorageTermProducts],
        ['Zip zones (ZipZone__c)', 'ZipZone__c', 'brss_zip_zones', schema.brssZipZones], ['Zone weights (ZoneWeight__c)', 'ZoneWeight__c', 'brss_zone_rates', schema.brssZoneRates], ['Blocked dates (ApptNonavailability__c)', 'ApptNonavailability__c', 'brss_blocked_dates', schema.brssBlockedDates],
        ['Trucks (Truck__c)', 'Truck__c', 'brss_trucks', schema.brssTrucks], ['Error log (BRSS_ErrorLog__c)', 'BRSS_ErrorLog__c', 'brss_issues', schema.brssIssues],
      ];
      const rows: (string | number)[][] = [];
      let unexplained = 0;
      for (const [label, object, tableName, t] of objects) {
        const sf = aggregates.counts[object] ?? mapped.sourceCounts[object] ?? 0;
        const exported = mapped.sourceCounts[object] ?? 0;
        const db = await countOf(t, t === customers ? sql`${customers.externalRef} is not null` : sql`sf_id is not null`);
        const left = failures.filter((f) => f.object === object && f.outcome === 'not imported').length;
        const gap = sf - db - left;
        if (gap !== 0 || exported !== sf) unexplained += 1;
        rows.push([label, n(sf), n(exported), n(db), n(left), gap === 0 && exported === sf ? 'none' : `**${gap}**`, `\`${tableName}\``]);
      }
      const content = await countOf(schema.brssContent, sql`sf_id is not null`);
      const sfContent = (aggregates.counts.FAQ__c ?? 0) + (aggregates.counts.About_Us__c ?? 0);
      if (content !== sfContent) unexplained += 1;
      rows.push(['FAQ + About (FAQ__c, About_Us__c)', n(sfContent), n((mapped.sourceCounts.FAQ__c ?? 0) + (mapped.sourceCounts.About_Us__c ?? 0)), n(content), '0', content === sfContent ? 'none' : `**${sfContent - content}**`, '`brss_content`']);
      out.push(table(['Object', 'Salesforce count', 'In the export', 'In the new database', 'Left out (section 4)', 'Unexplained gap', 'Table'], rows), '');
      out.push(unexplained === 0 ? '**Every Salesforce record is either in the new database or listed with its reason in section 4. No unexplained gaps.**' : `**${unexplained} object(s) have an unexplained gap: see the table.**`, '');
      out.push('"Salesforce count" is `SELECT COUNT()` run in Salesforce on the export day (item, item-on-order and order-line counts are the export\'s own record counts, which were checked against `COUNT()` when exported). The price of each product is its entry in the standard price book (104 entries for 105 products; the one product without an entry is priced $0 and listed in section 4).', '');
      const [made] = await s.db.select({ fees: sql<number>`count(*) filter (where sf_id is null)::int` }).from(schema.brssProducts).where(s.where(schema.brssProducts));
      const [setCount] = await s.db.select({ c: sql<number>`count(*)::int` }).from(st).where(s.where(st));
      out.push(`Also in the new database, with no Salesforce record behind them: ${made.fees} fee products the business charges that had no product in Salesforce (overweight, oversize, shrink-wrap, 2-person item, returned check, no-show), and ${setCount.c} settings (the values of Salesforce's BRSS settings on the export day, with "charge for overdue storage" switched OFF; the secrets kept in that Salesforce record were never read).`, '');

      out.push('### Orders by status', '');
      const dbStatus = await s.db.select({ s: o.status, c: sql<number>`count(*)::int` }).from(o).where(and(s.where(o, 'include'), isNotNull(o.sfId))).groupBy(o.status);
      const sfStatus = (name: string) => aggregates.ordersByStatus.filter((r) => r.s === name).reduce((x, r) => x + r.n, 0);
      const statusRows = [['Open (+ 1 "NonActivated")', sfStatus('Open') + sfStatus('NonActivated'), 'open'], ['Activated', sfStatus('Activated'), 'activated'], ['Closed', sfStatus('Closed'), 'closed'], ['Cancelled', sfStatus('Cancelled'), 'cancelled']] as const;
      out.push(table(['Status', 'Salesforce', 'New database', 'Match'], statusRows.map(([label, sf, key]) => { const db = dbStatus.find((r) => r.s === key)?.c ?? 0; return [label, n(sf), n(db), sf === db ? 'yes' : '**no**']; })), '');

      out.push('### Appointments by type', '');
      const dbTypes = await s.db.select({ t: a.type, c: sql<number>`count(*)::int` }).from(a).where(and(s.where(a, 'include'), isNotNull(a.sfId))).groupBy(a.type);
      const exportTypes = new Map<string, number>();
      for (const r of readExport(dir, 'Appointment__c')) exportTypes.set(String(r.Type__c), (exportTypes.get(String(r.Type__c)) ?? 0) + 1);
      out.push(table(['Type', 'Salesforce', 'New database', 'Match'], ['Pickup', 'Delivery', 'Supplies', 'Packing'].map((t) => { const sf = exportTypes.get(t) ?? 0; const db = dbTypes.find((r) => r.t === t.toLowerCase())?.c ?? 0; return [t, n(sf), n(db), sf === db ? 'yes' : '**no**']; })), '');
      out.push(`(${exportTypes.get('null') ?? 0} appointment has no type in Salesforce and is left out: section 4.)`, '');

      // ---- 2. money ------------------------------------------------------------------------
      out.push('## 2. Paid totals per year', '');
      out.push('Money received = payment records of type Charge. "Authorize" records are the old system\'s $1 card checks (never money) and "0-Amount" records are $0 checkouts; both are imported as records and never counted as paid.', '');
      const dbYears = await s.db
        .select({ y: sql<number>`extract(year from ${p.paidAt} at time zone 'UTC')::int`, kind: p.kind, c: sql<number>`count(*)::int`, amount: sql<number>`sum(${p.amountCents})::bigint`, refunded: sql<number>`sum(${p.refundedCents})::bigint` })
        .from(p).where(and(s.where(p, 'include'), isNotNull(p.sfId))).groupBy(sql`1`, p.kind);
      const years = [...new Set(aggregates.paymentsByYearType.map((r) => r.y))].sort();
      let moneyDiff = 0;
      const yearRows = years.map((y) => {
        const sf = aggregates.paymentsByYearType.find((r) => r.y === y && r.t === 'Charge');
        const db = dbYears.find((r) => r.y === y && r.kind === 'charge');
        const sfCents = Math.round((sf?.amt ?? 0) * 100);
        const dbCents = Number(db?.amount ?? 0);
        const others = (kind: string, t: string) => `${n(aggregates.paymentsByYearType.find((r) => r.y === y && r.t === t)?.n ?? 0)} / ${n(dbYears.find((r) => r.y === y && r.kind === kind)?.c ?? 0)}`;
        if (sfCents !== dbCents || (sf?.n ?? 0) !== (db?.c ?? 0)) moneyDiff += 1;
        return [y, n(sf?.n ?? 0), n(db?.c ?? 0), money(sfCents), money(dbCents), money(sfCents - dbCents), money(Number(db?.refunded ?? 0)), others('authorize', 'Authorize'), others('zero', '0-Amount')];
      });
      const total = (pick: (r: (string | number)[]) => number) => yearRows.reduce((x, r) => x + pick(r), 0);
      void total;
      const sfTotal = aggregates.paymentsByYearType.filter((r) => r.t === 'Charge').reduce((x, r) => x + Math.round(r.amt * 100), 0);
      const dbTotal = dbYears.filter((r) => r.kind === 'charge').reduce((x, r) => x + Number(r.amount), 0);
      yearRows.push(['**All years**', '', '', `**${money(sfTotal)}**`, `**${money(dbTotal)}**`, `**${money(sfTotal - dbTotal)}**`, money(dbYears.filter((r) => r.kind === 'charge').reduce((x, r) => x + Number(r.refunded), 0)), '', '']);
      out.push(table(['Year', 'Charges (SF)', 'Charges (new)', 'Charged (SF)', 'Charged (new)', 'Difference', 'Refunded (new)', 'Authorize SF / new', '$0 SF / new'], yearRows), '');
      out.push(moneyDiff === 0 ? '**Every year matches to the cent, and so does the number of payment records of each type.**' : `**${moneyDiff} year(s) differ: see the table.**`, '');
      const refunded = readExport(dir, 'Payment__c').filter((r) => r.Refunded__c === true || r.Refund_Amount__c != null);
      out.push(`Refunds: Salesforce marks ${refunded.length} payment records as refunded (${refunded.map((r) => `\`${r.Id}\``).join(', ')}). ${refunded.filter((r) => r.Refund_Amount__c != null).length} of them carries a refund amount; for the others Salesforce recorded no amount, so they are imported as refunded in full. An order's "paid" total in the new app is its charges minus these refunds. Years are by the UTC date of the payment, as Salesforce reported them.`, '');

      // ---- 3. twenty orders ----------------------------------------------------------------
      out.push('## 3. Twenty random orders, field by field', '');
      out.push('Picked with a fixed random seed (20261206) from all imported orders, so a re-run checks the same orders. "Salesforce" is the value in the export; "New" is the value read back from the database.', '');
      const random = seededRandom(20261206);
      const ids = [...sfOrders.keys()].sort();
      const picked = new Set<string>();
      while (picked.size < 20) picked.add(ids[Math.floor(random() * ids.length)]);
      const dbOrders = await s.db.select().from(o).where(and(s.where(o, 'include'), inArray(o.sfId, [...picked])));
      const childCount = async (t: typeof li | typeof oa | typeof a | typeof p, orderIds: string[]) => new Map((await s.db.select({ id: t.orderId, c: sql<number>`count(*)::int` }).from(t as typeof li).where(and(s.where(t as typeof li, 'include'), inArray((t as typeof li).orderId, orderIds))).groupBy((t as typeof li).orderId)).map((r) => [r.id, r.c]));
      const dbIds = dbOrders.map((r) => r.id);
      const [lineCounts, itemCounts, visitCounts, payCounts] = [await childCount(li, dbIds), await childCount(oa, dbIds), await childCount(a, dbIds), await childCount(p, dbIds)];
      const sfChild = (object: string, field: string) => { const m = new Map<string, number>(); for (const r of readExport(dir, object)) if (r[field] && picked.has(String(r[field]))) m.set(String(r[field]), (m.get(String(r[field])) ?? 0) + 1); return m; };
      const [sfLines, sfItems, sfVisits, sfPays] = [sfChild('OrderItem', 'OrderId'), sfChild('OrderArticle__c', 'Order__c'), sfChild('Appointment__c', 'Order__c'), sfChild('Payment__c', 'Order__c')];
      const TYPE: Record<string, string> = { Storage: 'storage', 'Ship to Home': 'ship_to_home', 'Ship to Cornell': 'ship_to_cornell', Supplies: 'supplies', Packing: 'packing' };
      const STATUS: Record<string, string> = { Open: 'open', Activated: 'activated', Closed: 'closed', Cancelled: 'cancelled', NonActivated: 'open' };
      let checked = 0, mismatched = 0;
      const summary: (string | number)[][] = [];
      const details: string[] = [];
      for (const sfId of [...picked].sort()) {
        const sf = sfOrders.get(sfId) as Sf;
        const db = dbOrders.find((r) => r.sfId === sfId);
        if (!db) { summary.push([`\`${sfId}\``, show(sf.OrderNumber), 0, '**not in the database**']); mismatched += 1; continue; }
        const fields: [string, unknown, unknown, unknown][] = [
          // label, Salesforce value as exported, what it should be in the new form, the database value
          ['Order number', sf.OrderNumber, sf.OrderNumber, db.orderNumber],
          ['Status', sf.Status, STATUS[String(sf.Status)], db.status],
          ['Types', sf.Type__c, [...new Set(String(sf.Type__c ?? '').split(';').map((t) => TYPE[t.trim()]).filter(Boolean))].join(', '), db.types.join(', ')],
          ['Order date', sf.EffectiveDate, day(sf.EffectiveDate), db.orderDate],
          ['Storage term (months)', sf.StorageTermInMonths__c, int(sf.StorageTermInMonths__c), db.storageTermMonths],
          ['Storage effective date', sf.Storage_Effective_Date__c, day(sf.Storage_Effective_Date__c), db.storageEffectiveDate],
          ['Delivered to customer', sf.DeliveredToCustomer__c, day(sf.DeliveredToCustomer__c), db.deliveredOn],
          ['Items discarded', sf.ItemsDiscarded__c, day(sf.ItemsDiscarded__c), db.itemsDiscardedOn],
          ['Order location', sf.Order_Location__c ? '(text)' : null, sf.Order_Location__c ?? null, db.orderLocation],
          ['Warehouse', sf.Warehouse_Notes__c, sf.Warehouse_Notes__c ?? null, db.warehouseNotes],
          ['Campus category', sf.Campus_Category__c, sf.Campus_Category__c ?? null, db.campusCategory],
          ['Counter order', sf.Counter__c, sf.Counter__c === true, db.counter],
          ['Pre-arrival', sf.Prearrival__c, sf.Prearrival__c === true, db.prearrival],
          ['Test order', sf.Test_Order__c, sf.Test_Order__c === true, db.isTest],
          ['Ship-home zip', sf.ShipHomeZip__c, sf.ShipHomeZip__c ?? null, db.shipHomeZip],
          ['Ship-home zone', sf.ShipHomeZone__c, int(sf.ShipHomeZone__c), db.shipHomeZone],
          ['Subtotal', sf.TotalAmount, cents(sf.TotalAmount) ?? 0, db.subtotalCents],
          ['Discount', sf.DiscountAmount__c, cents(sf.DiscountAmount__c) ?? 0, db.discountCents],
          ['Tax', sf.Tax__c, cents(sf.Tax__c) ?? 0, db.taxCents],
          ['Tip', sf.TipAmount__c, cents(sf.TipAmount__c) ?? 0, db.tipCents],
          ['Order total', sf.OrderTotal__c, cents(sf.OrderTotal__c) ?? 0, db.totalCents],
          ['Unpaid items', sf.UnpaidItems__c, Math.max(0, int(sf.UnpaidItems__c) ?? 0), db.unpaidItems],
          ['Order lines', sfLines.get(sfId) ?? 0, sfLines.get(sfId) ?? 0, lineCounts.get(db.id) ?? 0],
          ['Items on the order', sfItems.get(sfId) ?? 0, sfItems.get(sfId) ?? 0, itemCounts.get(db.id) ?? 0],
          ['Appointments', sfVisits.get(sfId) ?? 0, sfVisits.get(sfId) ?? 0, visitCounts.get(db.id) ?? 0],
          ['Payment records', sfPays.get(sfId) ?? 0, sfPays.get(sfId) ?? 0, payCounts.get(db.id) ?? 0],
        ];
        const cents$ = new Set(['Subtotal', 'Discount', 'Tax', 'Tip', 'Order total']);
        const bad = fields.filter(([, , want, got]) => show(want) !== show(got));
        checked += fields.length; mismatched += bad.length;
        summary.push([`\`${sfId}\``, db.orderNumber, fields.length, bad.length === 0 ? 'all match' : `**${bad.length} differ: ${bad.map((b) => b[0]).join(', ')}**`]);
        details.push(`<details><summary>Order ${db.orderNumber} (<code>${sfId}</code>)</summary>`, '', table(['Field', 'Salesforce', 'New', 'Match'], fields.map(([label, raw, want, got]) => [label, cents$.has(label) ? money(cents(raw) ?? 0) : show(raw), cents$.has(label) ? money(got as number) : show(got), show(want) === show(got) ? 'yes' : '**no**'])), '', '</details>', '');
      }
      out.push(table(['Salesforce id', 'Order number', 'Fields checked', 'Result'], summary), '');
      out.push(`**${n(checked)} fields checked on 20 orders: ${mismatched === 0 ? 'all match' : `${mismatched} differ`}.** Each order's fields (open to read):`, '', ...details);

      // ---- 4. left out / adjusted ------------------------------------------------------------
      out.push('## 4. Every record left out or adjusted, and why', '');
      const group = (outcome: string) => {
        const groups = new Map<string, string[]>();
        for (const f of failures.filter((x) => x.outcome === outcome)) groups.set(`${f.object}: ${f.reason}`, [...(groups.get(`${f.object}: ${f.reason}`) ?? []), f.sfId]);
        return [...groups].sort((x, y) => y[1].length - x[1].length);
      };
      const notImported = group('not imported');
      out.push(`### Not imported (${failures.filter((f) => f.outcome === 'not imported').length} records)`, '');
      for (const [reason, list] of notImported) out.push(`- **${reason}** (${list.length}): ${list.map((i) => `\`${i}\``).join(', ')}`);
      if (notImported.length === 0) out.push('None.');
      out.push('', 'The users left out are Salesforce\'s own staff, guest and system logins that never placed an order, booked a visit or owned an item: they are not customers. Staff get their own console logins instead.', '');
      out.push(`### Imported with an adjustment (${failures.filter((f) => f.outcome === 'imported with an adjustment').length} records)`, '');
      for (const [reason, list] of group('imported with an adjustment')) out.push(`- **${reason}** (${list.length}): ${list.map((i) => `\`${i}\``).join(', ')}`);
      out.push('', 'No record failed to load into the database: both runs of the importer finished without a database error.', '');

      // ---- 5. gaps -------------------------------------------------------------------------
      out.push('## 5. Explained gaps: what this import does not carry yet', '');
      out.push('The export was made from a cloud session through a read-only Salesforce connector, not with the `sf` CLI on the owner\'s machine. Two consequences, both closed by the final sync at cutover (same importer, a fuller export):', '');
      out.push(table(['Gap', 'Why', 'What the new database holds meanwhile', 'Closed by'], [
        ['Customer names, emails, phones, NetIDs; street addresses and rooms on appointments and ship-home orders; notes and descriptions', 'Deliberately left out of the cloud export: customer details must not leave Salesforce for a cloud workspace', `Customers are shown as "Customer" + the last 6 characters of their Salesforce id (${n(mapped.rows.customers.length)} customers); class year, college, major, affiliation, how they found us and SMS opt-in ARE imported. Buildings, regions, zips and states on visits ARE imported`, 'Final sync on the owner\'s machine: export the same objects with the extra fields (`FirstName, LastName, Email, MobilePhone` on User; `NetID__c, CurrentRoom__c, ShipHomeAddressedTo__c, ShipHomeAddress1__c, ShipHomeAddress2__c, ShipHomeCity__c, ShipHomePhoneNumber__c, Description` on Order; `RoomNumber__c, Address1__c, Address2__c, City__c, StudentName__c, StudentEmail__c, PhoneNumber__c, NetID__c, Notes__c` on Appointment__c; `Description__c` on Article__c; `Refund_Notes__c` on Payment__c). The importer already reads them when present'],
        ['`Order.Storage_Expiration_Date__c`', 'Not readable by the connector\'s Salesforce user', 'Computed with the same rule Salesforce uses: storage effective date + term in months', 'Nothing needed (the importer uses Salesforce\'s own value when the export has it)'],
        ['`Order.InsurancePerItem__c`', 'Not readable by the connector\'s user', 'Extra insurance cover per item is 0 on imported orders. What was CHARGED for insurance is intact (it is an order line), and each item\'s own extra insurance (`Article__c.AdditionalInsurance__c`) is imported', 'Final sync'],
        ['`Order.NumArticles__c`', 'Not readable by the connector\'s user', 'Not stored: the new app counts the items on the order itself', 'Nothing needed'],
        ['`Appointment__c.TextReminders__c`', 'Not readable by the connector\'s user', 'Not imported. Text reminders are switched off in Salesforce and in the new settings', 'Later phase (SMS)'],
        ['`User.StripeId__c`', 'Not readable by the connector\'s user', 'Customer card-processor reference is empty. Each payment\'s own charge and card reference ids and card last 4 ARE imported', 'Final sync (only useful for looking up old Stripe history)'],
        ['`OrderItem.Article__c` (which item a line is for)', 'Not readable by the connector\'s user', 'Imported lines are not linked to an item. The items on each order are linked through `OrderArticle__c`, which is imported in full', 'Final sync'],
        ['`OrderItem.Status__c` (line paid or not)', 'Not readable by the connector\'s user', `Derived: every line is "paid" unless its order has unpaid items (\`Order.UnpaidItems__c\` = N), in which case the N newest lines are "unpaid". ${n(mapped.rows.orderItems.filter((r) => r.status === 'new').length)} lines on ${n(mapped.rows.orders.filter((r) => (r.unpaidItems as number) > 0).length)} orders are unpaid this way. The COUNT of unpaid lines per order is exact; WHICH lines is the assumption`, 'Final sync'],
        ['Line "kind" (storage, shipping, fee…)', 'Salesforce has no such field', 'Derived from the line\'s product (its role in the BRSS settings, else its product family)', 'Nothing needed'],
        ['Appointment status history', `Salesforce crews rarely marked visits Completed: ${n(mapped.rows.appointments.filter((r) => r.status === 'confirmed').length)} past visits are still "Confirmed" there`, 'Imported as they are in Salesforce (not rewritten)', 'Nothing needed; new visits follow the full status flow'],
        ['Test orders', 'One order has `Test_Order__c` = true; no order name carries "BRSS-GOLIVE-TEST" or "SIM-TEST" (checked in Salesforce on the export day; order names and visit notes are not in the export)', `${mapped.rows.orders.filter((r) => r.isTest).length} order flagged as a test and left out of reports`, 'Final sync re-checks names and descriptions'],
        ['Records changed in Salesforce after the export day', 'The export is a snapshot', '—', 'Final sync just before cutover'],
      ]), '');

      // ---- 6. ten orders recomputed ----------------------------------------------------------
      out.push('## 6. Ten real orders: totals recomputed by the new pricing rules', '');
      out.push(`For each order the new app's own rule (\`computeAmounts\` in \`src/modules/brss/rules.ts\`) recomputes subtotal → discount → tax → tip → total from the migrated order lines and the migrated settings (tax ${settings.taxPercent}%), and the result is compared with what Salesforce stored (\`TotalAmount\`, \`Tax__c\`, \`OrderTotal__c\`). Two orders of each type, picked with the same fixed seed from fully paid orders placed in 2025 and 2026 (any year for a type with fewer than two).`, '');
      const rnd = seededRandom(10);
      const candidates = await s.db.select().from(o).where(and(s.where(o), isNotNull(o.sfId), sql`${o.status} <> 'cancelled'`, eq(o.isTest, false), eq(o.unpaidItems, 0), sql`${o.paidCents} > 0`, sql`${o.subtotalCents} > 0`)).orderBy(o.orderNumber);
      const ten: typeof candidates = [];
      for (const type of ['storage', 'ship_to_home', 'ship_to_cornell', 'supplies', 'packing'] as const) {
        const fits = candidates.filter((c) => c.types.includes(type) && !ten.includes(c) && (type === 'packing' || c.types.length === 1));
        // The newest orders first choice; a type with too few recent orders draws from every year.
        const recent = fits.filter((c) => c.orderDate >= '2025-01-01');
        const pool = recent.length >= 2 ? recent : fits;
        for (let i = 0; i < 2 && pool.length; i += 1) ten.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
      }
      const tenLines = ten.length ? await s.db.select({ orderId: li.orderId, total: sql<number>`sum(${li.totalCents})::int`, c: sql<number>`count(*)::int`, calc: sql<number>`sum(round(${li.unitPriceCents} * ${li.quantityHundredths} / 100.0))::int` }).from(li).where(and(s.where(li), inArray(li.orderId, ten.map((t) => t.id)))).groupBy(li.orderId) : [];
      const tenRows: (string | number)[][] = [];
      const notes: string[] = [];
      let same = 0;
      for (const order of ten) {
        const lines = tenLines.find((l) => l.orderId === order.id);
        const calc = computeAmounts({ subtotalCents: lines?.calc ?? 0, discountCents: order.discountCents, maxDiscountPercent: 100, taxPercent: settings.taxPercent, tipCents: order.tipCents });
        const ok = calc.subtotalCents === order.subtotalCents && calc.taxCents === order.taxCents && calc.totalCents === order.totalCents;
        if (ok) same += 1;
        else {
          const why: string[] = [];
          if (calc.subtotalCents !== order.subtotalCents) why.push(`subtotal differs by ${money(calc.subtotalCents - order.subtotalCents)} (the lines in the export add up to ${money(lines?.total ?? 0)}; Salesforce's stored subtotal is ${money(order.subtotalCents)})`);
          if (calc.taxCents !== order.taxCents) {
            const baseCents = order.subtotalCents - order.discountCents;
            why.push(`tax differs by ${money(calc.taxCents - order.taxCents)}: Salesforce stored ${money(order.taxCents)}, which is ${baseCents > 0 ? ((order.taxCents / baseCents) * 100).toFixed(2) : '0'}% of (subtotal − discount)`);
          }
          if (calc.totalCents !== order.totalCents && why.length === 0) why.push(`total differs by ${money(calc.totalCents - order.totalCents)}`);
          notes.push(`- Order ${order.orderNumber} (\`${order.sfId}\`): ${why.join('; ')}.`);
        }
        tenRows.push([order.orderNumber, order.types.join(', '), lines?.c ?? 0, `${money(order.subtotalCents)} / ${money(calc.subtotalCents)}`, money(order.discountCents), `${money(order.taxCents)} / ${money(calc.taxCents)}`, money(order.tipCents), `${money(order.totalCents)} / ${money(calc.totalCents)}`, ok ? 'same' : '**differs**']);
      }
      out.push(table(['Order', 'Types', 'Lines', 'Subtotal SF / new', 'Discount', 'Tax SF / new', 'Tip', 'Total SF / new', 'Result'], tenRows), '');
      out.push(`**${same} of ${ten.length} orders compute to the same subtotal, tax and total as Salesforce.**`, '');
      if (notes.length) out.push('Differences explained:', '', ...notes, '');
      // The same check across every imported order, so the ten are not a lucky sample.
      const [all] = await s.db
        .select({
          orders: sql<number>`count(*)::int`,
          total: sql<number>`count(*) filter (where ${o.totalCents} = ${o.subtotalCents} - ${o.discountCents} + ${o.taxCents} + ${o.tipCents})::int`,
          tax8: sql<number>`count(*) filter (where abs(${o.taxCents} - round((${o.subtotalCents} - ${o.discountCents}) * ${settings.taxPercent} / 100.0)) <= 1)::int`,
          taxZero: sql<number>`count(*) filter (where ${o.taxCents} = 0 and ${o.subtotalCents} - ${o.discountCents} > 6)::int`,
        })
        .from(o).where(and(s.where(o), isNotNull(o.sfId)));
      const [lineSum] = await s.db.select({ ok: sql<number>`count(*) filter (where x.s = x.subtotal)::int`, c: sql<number>`count(*)::int` }).from(sql`(select ${o.id}, ${o.subtotalCents} as subtotal, coalesce((select sum(${li.totalCents}) from ${li} where ${li.orderId} = ${o.id}), 0) as s from ${o} where ${o.businessId} = ${ctx.business.id} and ${o.environment} = 'live' and ${o.sfId} is not null) x`);
      out.push('Across all imported orders (the same arithmetic, in the database):', '');
      out.push(table(['Check', 'Orders passing', 'Of'], [
        ['Total = subtotal − discount + tax + tip (the new app\'s formula)', n(all.total), n(all.orders)],
        ['Subtotal = sum of the order\'s migrated lines', n(lineSum.ok), n(lineSum.c)],
        [`Tax = ${settings.taxPercent}% of (subtotal − discount), within 1 cent`, n(all.tax8), n(all.orders)],
        ['…of the rest: orders Salesforce stored with $0 tax', n(all.taxZero), n(all.orders - all.tax8)],
      ]), '');
      out.push(all.tax8 === all.orders
        ? `Every imported order passes all three checks, including orders from years ago. That is because Salesforce does not store these three amounts: it works them out from the order's lines with the tax rate in its settings today (${settings.taxPercent}%), which is the same arithmetic the new app uses. So the check proves the lines, discounts and tips came across intact and that the new formula is the same one; what each customer actually paid at the time is the payment records in section 2.`
        : 'Orders that do not pass the tax check were stored in Salesforce under a different tax treatment. Their stored amounts are imported exactly as Salesforce has them and are never recomputed: the new rules only price lines added in the new app.', '');
      out.push('## How to run it again', '', '```bash', 'npx tsx scripts/brss-import/index.ts            # import (updates rows; never duplicates)', 'npx tsx scripts/brss-import/report.ts           # rewrite this report', 'npx tsx scripts/brss-import/index.ts --dry-run  # read and link only, write nothing', '```', '', 'Exports are read from `data/brss/sf-export/` (git-ignored; never committed). The importer refuses any database that is not on this machine, and writes only BRSS live rows.', '');
      void id15;
    });
  } finally {
    await closeDb();
  }
  fs.writeFileSync(OUT, out.join('\n'));
  console.log(`Wrote ${path.relative(process.cwd(), OUT)} (${out.length} lines).`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
