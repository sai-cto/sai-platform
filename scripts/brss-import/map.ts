/**
 * Salesforce records → BRSS rows. Pure: no database, no Salesforce. The importer writes what
 * this returns; the report compares the database with it.
 *
 * Fields that are in the export only when it was made with full access (the sf CLI on the
 * owner's machine: names, emails, phones, addresses, notes, NetIDs, OrderItem.Article__c and
 * Status__c, Order.InsurancePerItem__c, User.StripeId__c) are used when present and left
 * untouched in the database when absent, so the same script does the final sync at cutover.
 */
import { ROLE_BY_SF_PRODUCT } from '../../src/modules/brss/catalog-defaults';
import { isTestOrder, parseAmountDescription, storageExpiration } from '../../src/modules/brss/rules';
import type { AppointmentStatus, AppointmentType, ArticleStatus, ArticleType, LineKind, OrderStatus, OrderType, ProductFamily, ProductRole } from '../../src/modules/brss/schema';
import { bool, cents, day, id15, int, num, readExport, stableId, str, when, type Sf } from './lib';

export type Row = Record<string, unknown> & { id: string; sfId: string };
export type Failure = { object: string; sfId: string; reason: string };
export type TableKey =
  | 'products' | 'termProducts' | 'zipZones' | 'zoneRates' | 'blockedDates' | 'trucks' | 'content' | 'issues'
  | 'customers' | 'profiles' | 'orders' | 'appointments' | 'articles' | 'orderArticles' | 'orderItems' | 'payments';

export type Mapped = {
  rows: Record<TableKey, Row[]>;
  /** Records that could not be imported (id and why). */
  failures: Failure[];
  /** Records imported with a value filled in or a link left empty (id and what). */
  adjusted: Failure[];
  /** Salesforce record counts, per exported object. */
  sourceCounts: Record<string, number>;
  /** Which optional (full-access) field groups the export carries. */
  has: { customerNames: boolean; orderItemLinks: boolean; orderItemStatus: boolean; insurancePerItem: boolean };
};

const FAMILIES: ProductFamily[] = ['Storage', 'Shipping', 'Supplies', 'Misc', 'Flat Rate Box', 'Pre-Arrival', 'Other'];
const ORDER_STATUS: Record<string, OrderStatus> = { Open: 'open', Activated: 'activated', Closed: 'closed', Cancelled: 'cancelled', NonActivated: 'open' };
const ORDER_TYPE: Record<string, OrderType> = { Storage: 'storage', 'Ship to Home': 'ship_to_home', 'Ship to Cornell': 'ship_to_cornell', Supplies: 'supplies', Packing: 'packing' };
const APPT_TYPE: Record<string, AppointmentType> = { Pickup: 'pickup', Delivery: 'delivery', Supplies: 'supplies', Packing: 'packing' };
const APPT_STATUS: Record<string, AppointmentStatus> = { Unconfirmed: 'unconfirmed', Confirmed: 'confirmed', 'Truck En Route': 'truck_en_route', Completed: 'completed', Cancelled: 'cancelled', 'No Show': 'no_show' };
const ARTICLE_TYPE: Record<string, ArticleType> = { 'Standard Box': 'standard_box', 'Flat Rate Box': 'flat_rate_box', 'Non-boxed Item': 'non_boxed' };
const ARTICLE_STATUS: Record<string, ArticleStatus> = {
  'On Truck, to warehouse': 'on_truck_to_warehouse', 'In Warehouse': 'in_warehouse', Stored: 'stored', 'Ready for Delivery': 'ready_for_delivery',
  'On Truck, to delivery': 'on_truck_to_delivery', Delivered: 'delivered', 'Ready for Shipment': 'ready_for_shipment', Shipped: 'shipped',
};
const PAYMENT_KIND: Record<string, 'charge' | 'authorize' | 'zero'> = { Charge: 'charge', Authorize: 'authorize', '0-Amount': 'zero' };
const KIND_BY_ROLE: Partial<Record<ProductRole, LineKind>> = {
  insurance: 'insurance', late_reschedule: 'late_reschedule', late_cancel: 'late_cancel', no_show: 'no_show', peak_fee: 'peak_fee', packing: 'packing', packing_peak: 'packing',
  overdue_storage: 'overdue_storage', prearrival: 'prearrival', ship_to_home: 'ship_home', ship_to_cornell: 'ship_cornell', other_non_boxed: 'storage',
  flat_rate_cornell: 'flat_rate_shipping', flat_rate_third_party: 'flat_rate_shipping', supplies_delivery: 'supplies_delivery',
};

/** What an order line is for, from its product (Salesforce had no such field). */
export function lineKind(product: { role: ProductRole | null; family: ProductFamily } | undefined, orderTypes: OrderType[]): LineKind {
  if (!product) return 'manual';
  const byRole = product.role ? KIND_BY_ROLE[product.role] : undefined;
  if (byRole) return byRole;
  if (product.family === 'Storage') return 'storage';
  if (product.family === 'Flat Rate Box') return orderTypes.includes('storage') || !orderTypes.includes('ship_to_home') ? 'storage' : 'ship_home';
  if (product.family === 'Shipping') return orderTypes.includes('ship_to_cornell') && !orderTypes.includes('ship_to_home') ? 'ship_cornell' : 'ship_home';
  if (product.family === 'Supplies') return 'supplies';
  if (product.family === 'Pre-Arrival') return 'prearrival';
  return 'manual';
}

const has = (records: Sf[], field: string) => records.some((r) => field in r);
const windowText = (v: string) => v.trim().replace(/^(\d{1,2})\s*(AM|PM)/i, '$1 $2').replace(/-\s*(\d{1,2})\s*(AM|PM)/i, '- $1 $2');
const list = (v: unknown) => (typeof v === 'string' ? v.split(';').map((x) => x.trim()).filter(Boolean) : []);

export function mapExports(dir: string, businessId: string, environment: string): Mapped {
  const failures: Failure[] = [];
  const adjusted: Failure[] = [];
  const sourceCounts: Record<string, number> = {};
  const read = (object: string) => {
    const records = readExport(dir, object);
    sourceCounts[object] = records.length;
    return records;
  };
  const uid = (sfId: unknown) => stableId(businessId, environment, id15(sfId));
  const base = (r: Sf) => ({ id: uid(r.Id), businessId, environment, sfId: r.Id, ...(when(r.CreatedDate) ? { createdAt: when(r.CreatedDate) } : {}) });

  // ---- price list --------------------------------------------------------------------------
  const prices = new Map<string, number>();
  for (const e of read('PricebookEntry')) {
    const book = e.Pricebook2 as { IsStandard?: boolean } | null;
    if (book?.IsStandard !== false) prices.set(id15(e.Product2Id), cents(e.UnitPrice) ?? 0);
  }
  const productInfo = new Map<string, { role: ProductRole | null; family: ProductFamily; name: string }>();
  const products = read('Product2').map((p) => {
    const family = FAMILIES.includes(p.Family as ProductFamily) ? (p.Family as ProductFamily) : 'Other';
    const role = ROLE_BY_SF_PRODUCT[id15(p.Id)] ?? null;
    const name = str(p.Name, 200) ?? '(no name)';
    productInfo.set(id15(p.Id), { role, family, name });
    if (!prices.has(id15(p.Id))) adjusted.push({ object: 'Product2', sfId: p.Id, reason: 'no standard price book entry: price set to $0' });
    return { ...base(p), name, code: str(p.ProductCode, 100), family, description: str(p.Description), priceCents: prices.get(id15(p.Id)) ?? 0, isActive: bool(p.IsActive), nonBoxed: bool(p.NonBoxedItem__c), prearrival: bool(p.Prearrival__c), role };
  });
  const productId = (v: unknown) => (v && productInfo.has(id15(v)) ? uid(v) : null);

  const termProducts: Row[] = [];
  for (const t of read('BRSS_StorageTermProduct__c')) {
    const pid = productId(t.ProductId__c);
    if (!pid || int(t.StorageTermInMonths__c) == null) failures.push({ object: 'BRSS_StorageTermProduct__c', sfId: t.Id, reason: 'its product is not in the product export' });
    else termProducts.push({ ...base(t), termMonths: int(t.StorageTermInMonths__c), isOverweight: bool(t.IsOverweight__c), productId: pid });
  }

  const zipZones: Row[] = [];
  for (const z of read('ZipZone__c')) {
    const low = int(z.ZipCodeLow__c), high = int(z.ZipCodeHigh__c), zone = int(z.Zone__c);
    if (low == null || high == null || zone == null) { failures.push({ object: 'ZipZone__c', sfId: z.Id, reason: 'a zip range or zone is empty' }); continue; }
    // A range of 3-digit prefixes (under 1000) or of full 5-digit zips, kept zero-padded.
    const pad = (n: number) => String(n).padStart(low < 1000 && high < 1000 ? 3 : 5, '0');
    zipZones.push({ ...base(z), zipLow: pad(low), zipHigh: pad(high), zone });
  }
  const zoneRates: Row[] = [];
  for (const w of read('ZoneWeight__c')) {
    if (int(w.Zone__c) == null || int(w.Weight__c) == null) { failures.push({ object: 'ZoneWeight__c', sfId: w.Id, reason: 'zone or weight is empty' }); continue; }
    zoneRates.push({ ...base(w), zone: int(w.Zone__c), weightLbs: int(w.Weight__c), shipHomeCents: cents(w.ShipToHomePrice__c), shipCornellCents: cents(w.ShipToCornellPrice__c) });
  }

  const blockedDates: Row[] = [];
  for (const b of read('ApptNonavailability__c')) {
    const start = day(b.Date__c);
    if (!start) { failures.push({ object: 'ApptNonavailability__c', sfId: b.Id, reason: 'no date' }); continue; }
    const end = day(b.EndDate__c);
    const windows = list(b.Times__c).map(windowText);
    blockedDates.push({ ...base(b), startDate: start, endDate: end && end >= start ? end : start, allDay: bool(b.AllDay__c) || windows.length === 0, windows: bool(b.AllDay__c) ? [] : windows, buildings: list(b.Building__c), reason: str(b.Reason__c, 300) });
  }

  const trucks = read('Truck__c').map((t) => ({ ...base(t), name: str(t.Name, 100) ?? 'Truck', isActive: true }));
  const truckIds = new Set(trucks.map((t) => t.id));

  const content: Row[] = [
    ...read('FAQ__c').map((f, i) => ({ ...base(f), kind: 'faq', title: str(f.Question__c, 500) ?? str(f.Name, 200) ?? 'Question', body: str(f.Answer__c, 20000) ?? '', category: str(f.Category__c, 100), displayOnWebsite: bool(f.Display_on_Website__c), sortOrder: i + 1 })),
    ...read('About_Us__c').map((a, i) => ({
      ...base(a), kind: 'about', title: [str(a.First_Name__c), str(a.Last_Name__c)].filter(Boolean).join(' ') || str(a.Name, 200) || 'About', body: [str(a.Description__c, 10000), str(a.Background__c, 10000)].filter(Boolean).join('\n\n'),
      category: str(a.Role__c, 200), displayOnWebsite: bool(a.Display_on_Website__c), sortOrder: int(a.SortNumber__c) ?? i + 1,
    })),
  ];

  // The Salesforce error log is history from before the move: imported as already dealt with.
  const issues = read('BRSS_ErrorLog__c').map((e) => ({ ...base(e), issueNumber: str(e.Name, 50) ?? e.Id, area: str(e.Area__c, 100) ?? 'General', message: str(e.Message__c, 4000) ?? '(no message)', recordRef: str(e.RecordId__c, 50), resolved: true, occurredAt: when(e.CreatedDate) ?? new Date(0) }));

  // ---- customers ---------------------------------------------------------------------------
  const users = read('User');
  const orders = read('Order');
  const appointments = read('Appointment__c');
  const articles = read('Article__c');
  const referenced = new Set<string>();
  for (const r of [...orders, ...appointments, ...articles]) if (r.Customer__c) referenced.add(id15(r.Customer__c));
  const customerNames = has(users, 'FirstName') || has(users, 'LastName') || has(users, 'Email');
  const customers: Row[] = [];
  const profiles: Row[] = [];
  const customerIds = new Set<string>();
  for (const u of users) {
    if (u.UserType !== 'CspLitePortal' && !referenced.has(id15(u.Id))) { failures.push({ object: 'User', sfId: u.Id, reason: `not a customer: an internal Salesforce user (${String(u.UserType)}) with no orders, visits or items` }); continue; }
    const cid = uid(u.Id);
    customerIds.add(cid);
    // Without names in the export the customer is shown by a reference until the final sync.
    customers.push({
      id: cid, sfId: u.Id, businessId, environment, kind: 'person', externalRef: u.Id, ...(when(u.CreatedDate) ? { createdAt: when(u.CreatedDate) } : {}),
      ...(customerNames
        ? { firstName: str(u.FirstName, 100) ?? '', lastName: str(u.LastName, 100) ?? '', email: str(u.Email, 200)?.toLowerCase() ?? null, phone: str(u.MobilePhone, 40) ?? str(u.Phone, 40) }
        : { firstName: 'Customer', lastName: id15(u.Id).slice(-6) }),
    });
    profiles.push({
      id: stableId(businessId, environment, `profile:${id15(u.Id)}`), sfId: u.Id, businessId, environment, customerId: cid, sfAccountId: str(u.AccountId), sfContactId: str(u.ContactId),
      classYear: str(u.Graduation_Year__c, 20), major: str(u.Department, 200), college: str(u.College__c, 100), affiliation: str(u.Cornell_Affiliation__c, 50), referrer: str(u.Referrer__c, 100),
      smsMarketingOptIn: bool(u.SMS_Marketing_Consent__c), smsConsentAt: when(u.SMS_Marketing_Consent_Date__c), smsConsentSource: str(u.SMS_Marketing_Consent_Source__c, 200), sfCreatedAt: when(u.CreatedDate),
      ...('SMS_Marketing_Consent_Phone__c' in u ? { smsConsentPhone: str(u.SMS_Marketing_Consent_Phone__c, 40) } : {}),
      ...('StripeId__c' in u ? { stripeCustomerRef: str(u.StripeId__c, 100) } : {}),
    });
  }
  const customerOf = (object: string, r: Sf): string | null => {
    if (!r.Customer__c) return null;
    const cid = uid(r.Customer__c);
    if (customerIds.has(cid)) return cid;
    adjusted.push({ object, sfId: r.Id, reason: 'its customer is not in the user export: imported without a customer' });
    return null;
  };

  // ---- payments first (an order's paid total comes from them) -------------------------------
  const paymentRecords = read('Payment__c');
  const orderIds = new Set(orders.map((o) => id15(o.Id)));
  const orderCustomer = new Map<string, string | null>();
  const paidByOrder = new Map<string, number>();
  const refundedCents = (p: Sf) => (cents(p.Refund_Amount__c) != null ? cents(p.Refund_Amount__c)! : bool(p.Refunded__c) ? (cents(p.Amount__c) ?? 0) : 0);
  for (const p of paymentRecords) {
    if (p.Type__c === 'Charge' && p.Order__c) paidByOrder.set(id15(p.Order__c), (paidByOrder.get(id15(p.Order__c)) ?? 0) + (cents(p.Amount__c) ?? 0) - refundedCents(p));
  }

  // ---- orders ------------------------------------------------------------------------------
  const insurancePerItem = has(orders, 'InsurancePerItem__c');
  const orderTypes = new Map<string, OrderType[]>();
  const orderRows: Row[] = [];
  for (const o of orders) {
    const number = str(o.OrderNumber, 30);
    const orderDate = day(o.EffectiveDate) ?? day(o.CreatedDate);
    if (!number || !orderDate) { failures.push({ object: 'Order', sfId: o.Id, reason: 'no order number or order date' }); orderIds.delete(id15(o.Id)); continue; }
    let types = [...new Set(list(o.Type__c).map((t) => ORDER_TYPE[t]).filter(Boolean))];
    if (types.length === 0 && typeof o.Type === 'string' && ORDER_TYPE[o.Type]) types = [ORDER_TYPE[o.Type]];
    if (types.length === 0) adjusted.push({ object: 'Order', sfId: o.Id, reason: 'no order type in Salesforce: imported with no type' });
    if (!ORDER_STATUS[String(o.Status)]) adjusted.push({ object: 'Order', sfId: o.Id, reason: `unknown status "${String(o.Status)}": imported as Open` });
    else if (o.Status === 'NonActivated') adjusted.push({ object: 'Order', sfId: o.Id, reason: 'status "NonActivated": imported as Open' });
    orderTypes.set(id15(o.Id), types);
    const customerId = customerOf('Order', o);
    orderCustomer.set(id15(o.Id), customerId);
    const term = int(o.StorageTermInMonths__c);
    const effective = day(o.Storage_Effective_Date__c);
    orderRows.push({
      ...base(o), orderNumber: number, customerId, types, status: ORDER_STATUS[String(o.Status)] ?? 'open', orderDate,
      storageTermMonths: term, storageEffectiveDate: effective,
      // Salesforce's own expiration date when the export has it; otherwise the same rule (pickup day + term).
      storageExpirationDate: day(o.Storage_Expiration_Date__c) ?? storageExpiration(effective, term),
      orderLocation: str(o.Order_Location__c, 500), warehouseNotes: str(o.Warehouse_Notes__c, 500), largeItems: str(o.Large_Items__c, 1000),
      deliveredOn: day(o.DeliveredToCustomer__c), itemsDiscardedOn: day(o.ItemsDiscarded__c),
      isTest: isTestOrder(bool(o.Test_Order__c), str(o.Name), str(o.Description)),
      campusCategory: str(o.Campus_Category__c, 50), counter: bool(o.Counter__c), prearrival: bool(o.Prearrival__c),
      currentBuilding: str(o.CurrentBuilding__c, 200), housingUpdatedAt: when(o.HousingUpdated__c),
      shipHomeState: str(o.ShipHomeState__c, 50), shipHomeZip: str(o.ShipHomeZip__c, 20), shipHomeDate: day(o.ShipHomeDate__c), shipHomeZone: int(o.ShipHomeZone__c),
      shipToCornellPackages: int(o.ShipToCornellNumPackages__c),
      discountCents: cents(o.DiscountAmount__c) ?? 0, tipCents: cents(o.TipAmount__c) ?? 0,
      subtotalCents: cents(o.TotalAmount) ?? 0, taxCents: cents(o.Tax__c) ?? 0, totalCents: cents(o.OrderTotal__c) ?? 0,
      paidCents: paidByOrder.get(id15(o.Id)) ?? 0, unpaidItems: Math.max(0, int(o.UnpaidItems__c) ?? 0),
      overdueMonthlyFeeCents: cents(o.OverdueMonthlyFee__c), overdueMonthsCharged: int(o.OverdueMonthsCharged__c) ?? 0, sfCreatedAt: when(o.CreatedDate),
      // Full-access fields: only when the export carries them.
      ...(insurancePerItem ? { insuranceExtraCoverCents: Math.max(0, (cents(o.InsurancePerItem__c) ?? 0) - 10000) } : {}),
      ...('NetID__c' in o ? { netId: str(o.NetID__c, 50) } : {}),
      ...('CurrentRoom__c' in o ? { currentRoom: str(o.CurrentRoom__c, 50) } : {}),
      ...('ShipHomeAddressedTo__c' in o ? { shipHomeName: str(o.ShipHomeAddressedTo__c, 200) } : {}),
      ...('ShipHomeAddress1__c' in o ? { shipHomeAddress1: str(o.ShipHomeAddress1__c, 300) } : {}),
      ...('ShipHomeAddress2__c' in o ? { shipHomeAddress2: str(o.ShipHomeAddress2__c, 300) } : {}),
      ...('ShipHomeCity__c' in o ? { shipHomeCity: str(o.ShipHomeCity__c, 100) } : {}),
      ...('ShipHomePhoneNumber__c' in o ? { shipHomePhone: str(o.ShipHomePhoneNumber__c, 40) } : {}),
      ...('Description' in o ? { notes: str(o.Description, 5000) } : {}),
    });
  }
  const orderId = (object: string, r: Sf, field: string): string | null | undefined => {
    if (!r[field]) return null;
    if (orderIds.has(id15(r[field]))) return uid(r[field]);
    return undefined; // points at an order that is not in the export
  };

  // ---- appointments ------------------------------------------------------------------------
  const appointmentRows: Row[] = [];
  for (const a of appointments) {
    const type = APPT_TYPE[String(a.Type__c)];
    if (!type) { failures.push({ object: 'Appointment__c', sfId: a.Id, reason: `no appointment type in Salesforce (${String(a.Type__c)})` }); continue; }
    let oid = orderId('Appointment__c', a, 'Order__c');
    if (oid === undefined) { adjusted.push({ object: 'Appointment__c', sfId: a.Id, reason: 'its order is not in the order export: imported without an order' }); oid = null; }
    const status = APPT_STATUS[String(a.Status__c)];
    if (!status) adjusted.push({ object: 'Appointment__c', sfId: a.Id, reason: `no status in Salesforce (${String(a.Status__c)}): imported as Unconfirmed` });
    const truck = a.Truck__c ? uid(a.Truck__c) : null;
    const closed = status === 'completed' || status === 'cancelled' || status === 'no_show';
    const dayOf = day(a.Date__c);
    appointmentRows.push({
      ...base(a), appointmentNumber: str(a.Name, 50) ?? a.Id, orderId: oid, customerId: customerOf('Appointment__c', a), type, status: status ?? 'unconfirmed',
      day: dayOf, timeWindow: a.Time__c ? windowText(String(a.Time__c)) : null, region: str(a.Region__c, 200), building: str(a.Building__c, 200), state: str(a.State__c, 50), zip: str(a.Zip__c, 20),
      elevator: bool(a.ElevatorInBuilding__c), classYear: str(a.ClassYear__c, 20), estimatedBoxes: int(a.EstimatedBoxedItems__c), estimatedNonBoxed: int(a.EstimatedNonBoxedItems__c),
      packingEstimateHours: num(a.PackingEstimate__c), truckId: truck && truckIds.has(truck) ? truck : null,
      // A finished visit is closed to the crew, as it was in Salesforce.
      lockedAt: closed ? (dayOf ? new Date(`${dayOf}T23:59:00Z`) : (when(a.CreatedDate) ?? new Date(0))) : null,
      completedAt: status === 'completed' && dayOf ? new Date(`${dayOf}T23:59:00Z`) : null,
      lastReminderSentAt: when(a.LastReminderSent__c), lastReminderType: str(a.LastReminderType__c, 200), sfCreatedAt: when(a.CreatedDate),
      ...('RoomNumber__c' in a ? { room: str(a.RoomNumber__c, 50) } : {}),
      ...('Address1__c' in a ? { address1: str(a.Address1__c, 300) } : {}),
      ...('Address2__c' in a ? { address2: str(a.Address2__c, 300) } : {}),
      ...('City__c' in a ? { city: str(a.City__c, 100) } : {}),
      ...('StudentName__c' in a ? { contactName: str(a.StudentName__c, 200) } : {}),
      ...('StudentEmail__c' in a ? { contactEmail: str(a.StudentEmail__c, 200) } : {}),
      ...('PhoneNumber__c' in a ? { contactPhone: str(a.PhoneNumber__c, 40) } : {}),
      ...('NetID__c' in a ? { netId: str(a.NetID__c, 50) } : {}),
      ...('Notes__c' in a ? { notes: str(a.Notes__c, 5000) } : {}),
    });
  }

  // ---- items -------------------------------------------------------------------------------
  const articleIds = new Set<string>();
  const articleRows: Row[] = [];
  for (const a of articles) {
    const type = ARTICLE_TYPE[String(a.Type__c)];
    if (!type) { failures.push({ object: 'Article__c', sfId: a.Id, reason: `unknown item type (${String(a.Type__c)})` }); continue; }
    articleIds.add(id15(a.Id));
    const status = a.Status__c == null ? null : ARTICLE_STATUS[String(a.Status__c)];
    if (a.Status__c != null && !status) adjusted.push({ object: 'Article__c', sfId: a.Id, reason: `unknown status "${String(a.Status__c)}": imported with no status` });
    const other = cents(a.OtherStoragePrice__c);
    articleRows.push({
      ...base(a), articleNumber: str(a.Name, 50) ?? a.Id, customerId: customerOf('Article__c', a), type, productId: productId(a.Product__c), status: status ?? null,
      weightLbs: num(a.Weight__c), lengthIn: num(a.Length__c), widthIn: num(a.Width__c), heightIn: num(a.Height__c), billableWeight: int(a.BillableWeight__c),
      otherStoragePriceCents: other && other > 0 ? other : null, additionalInsuranceCents: cents(a.AdditionalInsurance__c),
      warehouse: str(a.Warehouse__c, 100), section: str(a.Section__c, 100), row: str(a.Row__c, 20), pallet: a.Pallet_Number__c == null ? null : String(a.Pallet_Number__c), sfCreatedAt: when(a.CreatedDate),
      ...('Description__c' in a ? { description: str(a.Description__c, 1000) } : {}),
    });
  }

  const orderArticles: Row[] = [];
  for (const l of read('OrderArticle__c')) {
    const okOrder = l.Order__c && orderIds.has(id15(l.Order__c));
    const okArticle = l.Article__c && articleIds.has(id15(l.Article__c));
    if (!okOrder || !okArticle) { failures.push({ object: 'OrderArticle__c', sfId: l.Id, reason: !okOrder ? 'its order is not in the order export (deleted in Salesforce)' : 'its item is not in the item export (deleted in Salesforce)' }); continue; }
    orderArticles.push({ ...base(l), orderId: uid(l.Order__c), articleId: uid(l.Article__c), receivedFromZip: str(l.ReceivedFromZip__c, 20), ...('CornellShippingAccount__c' in l ? { cornellShippingAccount: bool(l.CornellShippingAccount__c) } : {}) });
  }

  // ---- order lines -------------------------------------------------------------------------
  const items = read('OrderItem');
  const orderItemLinks = has(items, 'Article__c');
  const orderItemStatus = has(items, 'Status__c');
  const unpaidByOrder = new Map(orders.map((o) => [id15(o.Id), Math.max(0, int(o.UnpaidItems__c) ?? 0)]));
  // Without the line's own status: an order with N unpaid items has its N newest lines unpaid.
  const derivedUnpaid = new Set<string>();
  if (!orderItemStatus) {
    const byOrder = new Map<string, Sf[]>();
    for (const i of items) {
      const key = id15(i.OrderId);
      if ((unpaidByOrder.get(key) ?? 0) > 0) byOrder.set(key, [...(byOrder.get(key) ?? []), i]);
    }
    for (const [key, lines] of byOrder) {
      lines.sort((a, b) => String(b.CreatedDate).localeCompare(String(a.CreatedDate)) || b.Id.localeCompare(a.Id));
      for (const line of lines.slice(0, unpaidByOrder.get(key))) derivedUnpaid.add(line.Id);
    }
  }
  const orderItems: Row[] = [];
  for (const i of items) {
    if (!i.OrderId || !orderIds.has(id15(i.OrderId))) { failures.push({ object: 'OrderItem', sfId: i.Id, reason: 'its order is not in the order export' }); continue; }
    const info = productInfo.get(id15(i.Product2Id));
    const quantity = num(i.Quantity) ?? 1;
    const paid = orderItemStatus ? String(i.Status__c ?? '').toLowerCase() === 'paid' : !derivedUnpaid.has(i.Id);
    orderItems.push({
      ...base(i), orderId: uid(i.OrderId), productId: productId(i.Product2Id), description: info?.name ?? '', unitPriceCents: cents(i.UnitPrice) ?? 0, quantityHundredths: Math.round(quantity * 100),
      totalCents: cents(i.TotalPrice) ?? Math.round((cents(i.UnitPrice) ?? 0) * quantity), status: paid ? 'paid' : 'new', kind: lineKind(info, orderTypes.get(id15(i.OrderId)) ?? []), automatic: false,
      serviceDate: day(i.ServiceDate), sfCreatedAt: when(i.CreatedDate),
      ...(orderItemLinks ? { articleId: i.Article__c && articleIds.has(id15(i.Article__c)) ? uid(i.Article__c) : null } : {}),
    });
  }

  // ---- payments (amounts, dates, kind and references only) ----------------------------------
  const payments: Row[] = [];
  for (const p of paymentRecords) {
    const kind = PAYMENT_KIND[String(p.Type__c)];
    const amount = cents(p.Amount__c);
    if (!kind || amount == null) { failures.push({ object: 'Payment__c', sfId: p.Id, reason: `unknown payment type or no amount (${String(p.Type__c)})` }); continue; }
    let oid = orderId('Payment__c', p, 'Order__c');
    if (oid === undefined) { adjusted.push({ object: 'Payment__c', sfId: p.Id, reason: 'its order is not in the order export: imported without an order' }); oid = null; }
    const parts = parseAmountDescription(str(p.AmountDescription__c));
    payments.push({
      ...base(p), orderId: oid, customerId: p.Order__c ? (orderCustomer.get(id15(p.Order__c)) ?? null) : null, amountCents: amount, kind, method: kind === 'zero' ? 'other' : 'card',
      reference: str(p.Name, 50), amountDescription: str(p.AmountDescription__c, 500), subtotalCents: parts.subtotalCents ?? null, discountCents: parts.discountCents ?? null, taxCents: parts.taxCents ?? null, tipCents: parts.tipCents ?? null,
      cardBrand: str(p.CardBrand__c, 40), cardLast4: /^\d{4}$/.test(String(p.CardNumberLast4__c ?? '')) ? String(p.CardNumberLast4__c) : null,
      stripeChargeRef: str(p.StripeId__c, 100), stripeCardRef: str(p.CardStripeId__c, 100), refundedCents: refundedCents(p), paidAt: when(p.CreatedDate) ?? new Date(0),
      ...('Refund_Notes__c' in p ? { refundNotes: str(p.Refund_Notes__c, 1000) } : {}),
    });
  }

  return {
    rows: { products, termProducts, zipZones, zoneRates, blockedDates, trucks, content, issues, customers, profiles, orders: orderRows, appointments: appointmentRows, articles: articleRows, orderArticles, orderItems, payments },
    failures, adjusted, sourceCounts,
    has: { customerNames, orderItemLinks, orderItemStatus, insurancePerItem },
  };
}
