/**
 * One EntityDef per BRSS table, parents before children. Registering a table here puts it in
 * the Data tab, in test-mode resets and in the automatic isolation and audit tests, and gives
 * every change to it an entry in the activity log (the audit trail).
 *
 * Read and write permissions here are what the record functions check. Crew hold brss.crew.use
 * and the item permissions; the services decide which records a crew member may touch (only
 * the visit in front of them), and every manager-only action checks its own permission first.
 */
import { and, eq } from 'drizzle-orm';
import type { EntityDef } from '@/core/modules/contract';
import { P } from './permissions';
import {
  brssAppointments,
  brssArticles,
  brssBlockedDates,
  brssCardAttempts,
  brssCardCustomers,
  brssCardEvents,
  brssContent,
  brssCustomerProfiles,
  brssIssues,
  brssMessages,
  brssMoveRequests,
  brssOrderArticles,
  brssOrderItems,
  brssOrders,
  brssOutbox,
  brssWebsiteOrders,
  brssPayments,
  brssProducts,
  brssSavedCards,
  brssSettings,
  brssSiteAccounts,
  brssSiteCheckouts,
  brssSiteCodes,
  brssSiteSessions,
  brssStorageTermProducts,
  brssTrucks,
  brssZipZones,
  brssZoneRates,
} from './schema';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));

export const settingsEntity: EntityDef<typeof brssSettings> = {
  key: 'brss.settings',
  label: 'setting',
  labelPlural: 'BRSS settings',
  table: brssSettings,
  readPermission: P.crewUse,
  writePermission: P.settingsManage,
  titleOf: (row) => text(row.key, 'Setting'),
  listColumns: [
    { key: 'key', label: 'Setting' },
    { key: 'updatedAt', label: 'Changed', format: 'datetime' },
  ],
  searchColumns: ['key'],
  ownPage: 'settings',
};

export const productEntity: EntityDef<typeof brssProducts> = {
  key: 'brss.product',
  label: 'product',
  labelPlural: 'Price list',
  table: brssProducts,
  readPermission: P.crewUse,
  writePermission: P.catalogManage,
  titleOf: (row) => text(row.name, 'Product'),
  listColumns: [
    { key: 'name', label: 'Name' },
    { key: 'family', label: 'Family' },
    { key: 'priceCents', label: 'Price', format: 'money' },
    { key: 'isActive', label: 'Active', format: 'boolean' },
  ],
  searchColumns: ['name', 'family', 'code'],
};

export const storageTermProductEntity: EntityDef<typeof brssStorageTermProducts> = {
  key: 'brss.storage_term_product',
  label: 'storage term price',
  labelPlural: 'Storage term prices',
  table: brssStorageTermProducts,
  readPermission: P.crewUse,
  writePermission: P.catalogManage,
  titleOf: (row) => `${row.termMonths} months${row.isOverweight ? ' (overweight)' : ''}`,
  listColumns: [
    { key: 'termMonths', label: 'Term (months)' },
    { key: 'isOverweight', label: 'Overweight', format: 'boolean' },
  ],
  searchColumns: [],
};

export const zipZoneEntity: EntityDef<typeof brssZipZones> = {
  key: 'brss.zip_zone',
  label: 'zip zone',
  labelPlural: 'Zip zones',
  table: brssZipZones,
  readPermission: P.crewUse,
  writePermission: P.catalogManage,
  titleOf: (row) => `${row.zipLow}-${row.zipHigh} → zone ${row.zone}`,
  listColumns: [
    { key: 'zipLow', label: 'From' },
    { key: 'zipHigh', label: 'To' },
    { key: 'zone', label: 'Zone' },
  ],
  searchColumns: ['zipLow', 'zipHigh'],
};

export const zoneRateEntity: EntityDef<typeof brssZoneRates> = {
  key: 'brss.zone_rate',
  label: 'shipping rate',
  labelPlural: 'Shipping rates',
  table: brssZoneRates,
  readPermission: P.crewUse,
  writePermission: P.catalogManage,
  titleOf: (row) => `Zone ${row.zone}, ${row.weightLbs} lb`,
  listColumns: [
    { key: 'zone', label: 'Zone' },
    { key: 'weightLbs', label: 'Weight (lb)' },
    { key: 'shipHomeCents', label: 'Ship to Home', format: 'money' },
    { key: 'shipCornellCents', label: 'Ship to Cornell', format: 'money' },
  ],
  searchColumns: [],
};

export const blockedDateEntity: EntityDef<typeof brssBlockedDates> = {
  key: 'brss.blocked_date',
  label: 'blocked date',
  labelPlural: 'Blocked dates',
  table: brssBlockedDates,
  readPermission: P.crewUse,
  writePermission: P.appointmentsManage,
  titleOf: (row) => (row.startDate === row.endDate ? String(row.startDate) : `${row.startDate} to ${row.endDate}`),
  listColumns: [
    { key: 'startDate', label: 'From', format: 'date' },
    { key: 'endDate', label: 'To', format: 'date' },
    { key: 'allDay', label: 'All day', format: 'boolean' },
    { key: 'reason', label: 'Reason' },
  ],
  searchColumns: ['reason'],
};

export const truckEntity: EntityDef<typeof brssTrucks> = {
  key: 'brss.truck',
  label: 'truck',
  labelPlural: 'Trucks',
  table: brssTrucks,
  readPermission: P.crewUse,
  writePermission: P.appointmentsManage,
  titleOf: (row) => text(row.name, 'Truck'),
  listColumns: [
    { key: 'name', label: 'Name' },
    { key: 'crew', label: 'Crew' },
    { key: 'isActive', label: 'Active', format: 'boolean' },
  ],
  searchColumns: ['name', 'crew'],
};

export const contentEntity: EntityDef<typeof brssContent> = {
  key: 'brss.content',
  label: 'website text',
  labelPlural: 'Website text (FAQ and About)',
  table: brssContent,
  readPermission: P.ordersRead,
  writePermission: P.settingsManage,
  titleOf: (row) => text(row.title, 'Website text'),
  listColumns: [
    { key: 'kind', label: 'Kind' },
    { key: 'title', label: 'Title' },
    { key: 'category', label: 'Category' },
  ],
  searchColumns: ['title', 'body', 'category'],
};

export const customerProfileEntity: EntityDef<typeof brssCustomerProfiles> = {
  key: 'brss.customer_profile',
  label: 'customer details',
  labelPlural: 'Customer details',
  table: brssCustomerProfiles,
  readPermission: P.ordersRead,
  writePermission: P.customersManage,
  titleOf: (row) => text(row.netId, 'Customer details'),
  listColumns: [
    { key: 'netId', label: 'NetID' },
    { key: 'classYear', label: 'Class year' },
    { key: 'major', label: 'Major' },
    { key: 'referrer', label: 'How they found us' },
    { key: 'smsMarketingOptIn', label: 'SMS marketing', format: 'boolean' },
  ],
  searchColumns: ['netId', 'major', 'referrer'],
  logHiddenFields: ['stripeCustomerRef', 'smsConsentPhone'],
};

export const orderEntity: EntityDef<typeof brssOrders> = {
  key: 'brss.order',
  label: 'order',
  labelPlural: 'Orders',
  table: brssOrders,
  readPermission: P.crewUse,
  writePermission: P.crewUse,
  titleOf: (row) => text(row.orderNumber, 'Order'),
  listColumns: [
    { key: 'orderNumber', label: 'Order' },
    { key: 'status', label: 'Status' },
    { key: 'orderDate', label: 'Placed', format: 'date' },
    { key: 'totalCents', label: 'Total', format: 'money' },
    { key: 'unpaidItems', label: 'Unpaid lines' },
  ],
  searchColumns: ['orderNumber', 'netId', 'currentBuilding'],
  ownPage: 'orders',
  // An order with work still to do is closed or cancelled first, never just hidden.
  archiveGuard: async (_s, row) =>
    row.status === 'open' || row.status === 'activated' ? 'Close or cancel this order before archiving it.' : null,
};

export const articleEntity: EntityDef<typeof brssArticles> = {
  key: 'brss.article',
  label: 'item',
  labelPlural: 'Items',
  table: brssArticles,
  readPermission: P.itemsRead,
  writePermission: P.itemsWrite,
  titleOf: (row) => text(row.articleNumber, 'Item'),
  listColumns: [
    { key: 'articleNumber', label: 'Item' },
    { key: 'type', label: 'Type' },
    { key: 'description', label: 'Description' },
    { key: 'status', label: 'Status' },
    { key: 'warehouse', label: 'Warehouse' },
  ],
  searchColumns: ['articleNumber', 'description'],
  ownPage: 'items',
};

export const orderArticleEntity: EntityDef<typeof brssOrderArticles> = {
  key: 'brss.order_article',
  label: 'item on an order',
  labelPlural: 'Items on orders',
  table: brssOrderArticles,
  readPermission: P.itemsRead,
  writePermission: P.itemsWrite,
  titleOf: () => 'Item on an order',
  listColumns: [{ key: 'createdAt', label: 'Added', format: 'datetime' }],
  searchColumns: [],
};

export const appointmentEntity: EntityDef<typeof brssAppointments> = {
  key: 'brss.appointment',
  label: 'appointment',
  labelPlural: 'Appointments',
  table: brssAppointments,
  readPermission: P.crewUse,
  writePermission: P.crewUse,
  titleOf: (row) => text(row.appointmentNumber, 'Appointment'),
  listColumns: [
    { key: 'appointmentNumber', label: 'Appointment' },
    { key: 'type', label: 'Type' },
    { key: 'status', label: 'Status' },
    { key: 'day', label: 'Date', format: 'date' },
    { key: 'timeWindow', label: 'Window' },
    { key: 'building', label: 'Building' },
  ],
  searchColumns: ['appointmentNumber', 'building', 'contactName'],
  ownPage: 'appointments',
};

export const orderItemEntity: EntityDef<typeof brssOrderItems> = {
  key: 'brss.order_item',
  label: 'order line',
  labelPlural: 'Order lines',
  table: brssOrderItems,
  readPermission: P.crewUse,
  writePermission: P.crewUse,
  titleOf: (row) => text(row.description, 'Order line'),
  listColumns: [
    { key: 'description', label: 'Line' },
    { key: 'unitPriceCents', label: 'Unit price', format: 'money' },
    { key: 'totalCents', label: 'Total', format: 'money' },
    { key: 'status', label: 'Status' },
  ],
  searchColumns: ['description'],
  // Money that was taken stays on the books.
  archiveGuard: async (_s, row) => (row.status === 'paid' ? 'This is a paid charge: it stays on the order. Record a refund on the payment instead.' : null),
  restoreGuard: async (s, row) => {
    const [order] = await s.db
      .select({ status: brssOrders.status, number: brssOrders.orderNumber })
      .from(brssOrders)
      .where(and(s.where(brssOrders, 'include'), eq(brssOrders.id, String(row.orderId))))
      .limit(1);
    if (order && (order.status === 'closed' || order.status === 'cancelled'))
      return `Order ${order.number} is ${order.status}: reopen it first, then restore this line.`;
    return null;
  },
};

export const paymentEntity: EntityDef<typeof brssPayments> = {
  key: 'brss.payment',
  label: 'payment record',
  labelPlural: 'Payment records',
  table: brssPayments,
  readPermission: P.paymentsRead,
  writePermission: P.crewUse,
  titleOf: (row) => `Payment of $${(Number(row.amountCents ?? 0) / 100).toFixed(2)}`,
  listColumns: [
    { key: 'paidAt', label: 'Paid', format: 'datetime' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
    { key: 'kind', label: 'Kind' },
    { key: 'method', label: 'How' },
    { key: 'cardLast4', label: 'Card' },
  ],
  searchColumns: ['reference', 'cardLast4'],
  logHiddenFields: ['stripeChargeRef', 'stripeCardRef'],
  // Money received stays on the books; only a $0 or card-check record can be archived.
  archiveGuard: async (_s, row) => (row.kind === 'charge' && Number(row.amountCents ?? 0) > 0 ? 'This payment is money received: it stays on the books. Record a refund on it instead.' : null),
};

export const moveRequestEntity: EntityDef<typeof brssMoveRequests> = {
  key: 'brss.move_request',
  label: 'campus move request',
  labelPlural: 'Campus move requests',
  table: brssMoveRequests,
  readPermission: P.ordersRead,
  writePermission: P.movesManage,
  titleOf: (row) => text(row.requestNumber, 'Move request'),
  listColumns: [
    { key: 'requestNumber', label: 'Request' },
    { key: 'contactName', label: 'Who' },
    { key: 'moveDate', label: 'Move date', format: 'date' },
    { key: 'status', label: 'Status' },
  ],
  searchColumns: ['requestNumber', 'contactName', 'fromBuilding', 'toBuilding'],
};

export const issueEntity: EntityDef<typeof brssIssues> = {
  key: 'brss.issue',
  label: 'issue',
  labelPlural: 'Error and issue log',
  table: brssIssues,
  readPermission: P.crewUse,
  writePermission: P.crewUse,
  titleOf: (row) => text(row.issueNumber, 'Issue'),
  listColumns: [
    { key: 'issueNumber', label: 'Issue' },
    { key: 'area', label: 'Area' },
    { key: 'message', label: 'What happened' },
    { key: 'resolved', label: 'Resolved', format: 'boolean' },
    { key: 'occurredAt', label: 'When', format: 'datetime' },
  ],
  searchColumns: ['issueNumber', 'area', 'message'],
};

export const outboxEntity: EntityDef<typeof brssOutbox> = {
  key: 'brss.outbox',
  label: 'outbox message',
  labelPlural: 'Emails and texts',
  table: brssOutbox,
  readPermission: P.ordersRead,
  writePermission: P.crewUse,
  titleOf: (row) => text(row.subject, text(row.template, 'Message')),
  listColumns: [
    { key: 'createdAt', label: 'Saved', format: 'datetime' },
    { key: 'channel', label: 'Channel' },
    { key: 'template', label: 'Message' },
    { key: 'subject', label: 'Subject' },
    { key: 'status', label: 'Status' },
  ],
  searchColumns: ['template', 'subject'],
  logHiddenFields: ['body', 'toAddress'],
};

export const cardCustomerEntity: EntityDef<typeof brssCardCustomers> = {
  key: 'brss.card_customer',
  label: 'card processor customer',
  labelPlural: 'Card processor customers',
  table: brssCardCustomers,
  readPermission: P.paymentsRead,
  // Made the first time a card is used, which may be at a crew visit.
  writePermission: P.crewUse,
  titleOf: (row) => text(row.provider, 'Card processor customer'),
  listColumns: [
    { key: 'provider', label: 'Processor' },
    { key: 'createdAt', label: 'Made', format: 'datetime' },
  ],
  searchColumns: ['provider'],
  logHiddenFields: ['customerRef'],
};

export const savedCardEntity: EntityDef<typeof brssSavedCards> = {
  key: 'brss.saved_card',
  label: 'saved card',
  labelPlural: 'Saved cards',
  table: brssSavedCards,
  readPermission: P.paymentsRead,
  // Crew may save the card a customer types on the processor's page at their visit; only the
  // services decide when (services/payments.ts).
  writePermission: P.crewUse,
  titleOf: (row) => `${text(row.brand, 'Card')} ending ${text(row.last4, '????')}`,
  listColumns: [
    { key: 'brand', label: 'Card' },
    { key: 'last4', label: 'Last 4' },
    { key: 'expYear', label: 'Expires' },
    { key: 'provider', label: 'Processor' },
  ],
  searchColumns: ['last4', 'brand'],
  logHiddenFields: ['methodRef'],
};

export const cardAttemptEntity: EntityDef<typeof brssCardAttempts> = {
  key: 'brss.card_attempt',
  label: 'card charge attempt',
  labelPlural: 'Card charge attempts',
  table: brssCardAttempts,
  readPermission: P.paymentsRead,
  writePermission: P.crewUse,
  titleOf: (row) => `Card charge of $${(Number(row.amountCents ?? 0) / 100).toFixed(2)} (${text(row.status, 'created')})`,
  listColumns: [
    { key: 'createdAt', label: 'Started', format: 'datetime' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
    { key: 'status', label: 'Status' },
    { key: 'purpose', label: 'For' },
    { key: 'failureReason', label: 'Why not' },
  ],
  searchColumns: ['status', 'failureReason'],
  logHiddenFields: ['checkoutRef', 'providerRef', 'idempotencyKey'],
  // The record of what was asked of the processor is kept.
  // What was asked of the card processor stays on the books; only an attempt that ended with no
  // money moving (failed or cancelled) may be archived.
  archiveGuard: async (_s, row) => (row.status === 'failed' || row.status === 'cancelled' ? null : 'This card attempt is open or moved money: it stays as the record of what was asked of the card processor.'),
};

export const cardEventEntity: EntityDef<typeof brssCardEvents> = {
  key: 'brss.card_event',
  label: 'card processor event',
  labelPlural: 'Card processor events',
  table: brssCardEvents,
  readPermission: P.paymentsRead,
  writePermission: P.paymentsWrite,
  titleOf: (row) => text(row.type, 'Event'),
  listColumns: [
    { key: 'type', label: 'Event' },
    { key: 'result', label: 'Result' },
    { key: 'createdAt', label: 'Received', format: 'datetime' },
  ],
  searchColumns: ['type', 'result'],
};

/** Parents before children. */
/** What the website's accounts need to read and write is the customers permission: the office's. */
const siteAccess = { readPermission: P.customersManage, writePermission: P.customersManage };

export const siteAccountEntity: EntityDef<typeof brssSiteAccounts> = {
  key: 'brss.site_account',
  label: 'website login',
  labelPlural: 'Website logins',
  table: brssSiteAccounts,
  ...siteAccess,
  ownPage: 'customers',
  logHiddenFields: ['passwordHash'],
  titleOf: (row) => text(row.username, 'Login'),
  listColumns: [
    { key: 'username', label: 'Username' },
    { key: 'lastSignInAt', label: 'Last log-in', format: 'datetime' },
  ],
  searchColumns: ['username'],
};

export const siteCodeEntity: EntityDef<typeof brssSiteCodes> = {
  key: 'brss.site_code',
  label: 'website code',
  labelPlural: 'Website codes',
  table: brssSiteCodes,
  ...siteAccess,
  ownPage: 'customers',
  logHiddenFields: ['codeHash'],
  titleOf: (row) => `Code for ${text(row.email, 'someone')}`,
  listColumns: [
    { key: 'email', label: 'Email' },
    { key: 'purpose', label: 'For' },
    { key: 'createdAt', label: 'Sent', format: 'datetime' },
  ],
  searchColumns: ['email'],
};

export const siteSessionEntity: EntityDef<typeof brssSiteSessions> = {
  key: 'brss.site_session',
  label: 'website session',
  labelPlural: 'Website sessions',
  table: brssSiteSessions,
  ...siteAccess,
  ownPage: 'customers',
  logHiddenFields: ['tokenHash'],
  titleOf: () => 'Session',
  listColumns: [{ key: 'lastSeenAt', label: 'Last seen', format: 'datetime' }],
  searchColumns: [],
};

export const siteCheckoutEntity: EntityDef<typeof brssSiteCheckouts> = {
  key: 'brss.site_checkout',
  label: 'website checkout',
  labelPlural: 'Website checkouts',
  table: brssSiteCheckouts,
  readPermission: P.ordersRead,
  writePermission: P.ordersWrite,
  titleOf: (row) => text(row.kind, 'Checkout'),
  listColumns: [
    { key: 'kind', label: 'What' },
    { key: 'status', label: 'Status' },
    { key: 'reason', label: 'Reason' },
    { key: 'createdAt', label: 'Started', format: 'datetime' },
  ],
  searchColumns: ['kind', 'status'],
  archiveGuard: async (_s, row) => (row.status === 'open' ? 'This checkout is still waiting for the card: it is finished or undone by itself.' : null),
};

export const messageEntity: EntityDef<typeof brssMessages> = {
  key: 'brss.message',
  label: 'message',
  labelPlural: 'Website messages',
  table: brssMessages,
  readPermission: P.ordersRead,
  writePermission: P.movesManage,
  titleOf: (row) => text(row.messageNumber, 'Message'),
  listColumns: [
    { key: 'messageNumber', label: 'Message' },
    { key: 'name', label: 'From' },
    { key: 'subject', label: 'Subject' },
    { key: 'status', label: 'Status' },
    { key: 'createdAt', label: 'Sent', format: 'datetime' },
  ],
  searchColumns: ['messageNumber', 'name', 'email', 'subject'],
  ownPage: 'messages',
};

/** Orders sent in by the website's order form, waiting for a manager (docs/brss/website-orders.md). */
export const websiteOrderEntity: EntityDef<typeof brssWebsiteOrders> = {
  key: 'brss.website_order',
  label: 'website order',
  labelPlural: 'Website orders',
  table: brssWebsiteOrders,
  readPermission: P.ordersRead,
  // The website form holds this alone; managers hold it with everything else.
  writePermission: P.websiteOrdersSubmit,
  titleOf: (row) => `${text(row.firstName, '')} ${text(row.lastName, '')}`.trim() || 'Website order',
  listColumns: [
    { key: 'receivedAt', label: 'Received', format: 'datetime' },
    { key: 'firstName', label: 'First name' },
    { key: 'lastName', label: 'Last name' },
    { key: 'email', label: 'Email' },
    { key: 'status', label: 'Status' },
  ],
  searchColumns: ['firstName', 'lastName', 'email'],
  ownPage: 'website-orders',
};

export const ENTITIES = [
  settingsEntity,
  productEntity,
  storageTermProductEntity,
  zipZoneEntity,
  zoneRateEntity,
  blockedDateEntity,
  truckEntity,
  contentEntity,
  customerProfileEntity,
  orderEntity,
  articleEntity,
  orderArticleEntity,
  appointmentEntity,
  orderItemEntity,
  paymentEntity,
  cardCustomerEntity,
  savedCardEntity,
  cardAttemptEntity,
  cardEventEntity,
  moveRequestEntity,
  issueEntity,
  outboxEntity,
  siteAccountEntity,
  siteCodeEntity,
  siteSessionEntity,
  siteCheckoutEntity,
  messageEntity,
  websiteOrderEntity,
];

