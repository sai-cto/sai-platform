/**
 * One EntityDef per resident portal table (see ../entities.ts). Tables holding sign-in details,
 * private messages or money trails name an `ownPage`: the Data tab links there instead of listing
 * every field.
 */
import type { EntityDef } from '@/core/modules/contract';
import { P } from '../permissions';
import {
  sareAnnouncements,
  sareAutopays,
  sareConversations,
  sareDocuments,
  sareEmergencyContacts,
  sareMessages,
  sarePaymentAllocations,
  sarePaymentMethods,
  sarePayoutItems,
  sarePayouts,
  sarePortalAccounts,
  sarePortalCodes,
  sarePortalSessions,
  sareProviderEvents,
  sareRenewalOffers,
  sareRentPayments,
  sareResidentNotices,
} from './schema';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));
const portal = { readPermission: P.portalRead, writePermission: P.portalWrite };
const money = { readPermission: P.moneyRead, writePermission: P.billingWrite };

export const portalAccountEntity: EntityDef<typeof sarePortalAccounts> = {
  key: 'sare.portal_account',
  label: 'portal account',
  labelPlural: 'Resident portal accounts',
  table: sarePortalAccounts,
  ...portal,
  ownPage: 'portal/accounts',
  logHiddenFields: ['passwordHash', 'providerCustomerRef'],
  // The email moves only with the person's own (office-people.ts updateContact).
  titleOf: (row) => text(row.email, 'Account'),
  listColumns: [{ key: 'email', label: 'Email' }, { key: 'lastSignInAt', label: 'Last sign-in', format: 'datetime' }],
  searchColumns: ['email'],
};

export const portalCodeEntity: EntityDef<typeof sarePortalCodes> = {
  key: 'sare.portal_code',
  label: 'sign-in code',
  labelPlural: 'Portal sign-in codes',
  table: sarePortalCodes,
  ...portal,
  ownPage: 'portal/accounts',
  logHiddenFields: ['codeHash'],
  titleOf: (row) => `Code for ${text(row.email, 'someone')}`,
  listColumns: [{ key: 'email', label: 'Email' }, { key: 'createdAt', label: 'Sent', format: 'datetime' }],
  searchColumns: ['email'],
};

export const portalSessionEntity: EntityDef<typeof sarePortalSessions> = {
  key: 'sare.portal_session',
  label: 'portal session',
  labelPlural: 'Portal sessions',
  table: sarePortalSessions,
  ...portal,
  ownPage: 'portal/accounts',
  logHiddenFields: ['tokenHash'],
  titleOf: (row) => text(row.device, 'Session'),
  listColumns: [{ key: 'device', label: 'Device' }, { key: 'lastSeenAt', label: 'Last seen', format: 'datetime' }],
  searchColumns: ['device'],
};

export const emergencyContactEntity: EntityDef<typeof sareEmergencyContacts> = {
  key: 'sare.emergency_contact',
  label: 'emergency contact',
  labelPlural: 'Emergency contacts',
  table: sareEmergencyContacts,
  readPermission: P.propertiesRead,
  writePermission: P.recordsWrite,
  titleOf: (row) => text(row.name, 'Contact'),
  listColumns: [{ key: 'name', label: 'Name' }, { key: 'relationship', label: 'Relationship' }, { key: 'phone', label: 'Phone' }],
  searchColumns: ['name', 'relationship'],
};

export const paymentMethodEntity: EntityDef<typeof sarePaymentMethods> = {
  key: 'sare.payment_method',
  label: 'payment method',
  labelPlural: 'Saved payment methods',
  table: sarePaymentMethods,
  ...money,
  ownPage: 'portal',
  logHiddenFields: ['methodRef'],
  immutableFields: ['accountId', 'provider', 'methodRef', 'kind'],
  titleOf: (row) => `${text(row.label, 'Method')} ••${text(row.last4, '')}`,
  listColumns: [{ key: 'label', label: 'Bank or card' }, { key: 'last4', label: 'Last 4' }],
  searchColumns: ['label', 'last4'],
};

export const rentPaymentEntity: EntityDef<typeof sareRentPayments> = {
  key: 'sare.rent_payment',
  label: 'online payment',
  labelPlural: 'Online payments',
  table: sareRentPayments,
  ...money,
  ownPage: 'portal',
  // Money that moved stays on the record: refund it instead.
  archiveGuard: async (_s, row) => (row.status === 'failed' ? null : 'Only a failed payment can be archived. Refund this one instead.'),
  immutableFields: ['leaseId', 'personId', 'amountCents', 'feeCents', 'idempotencyKey', 'number'],
  titleOf: (row) => `Payment ${text(row.number, '')}`.trim(),
  listColumns: [
    { key: 'number', label: 'Number' },
    { key: 'status', label: 'Status' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
    { key: 'submittedAt', label: 'Sent', format: 'datetime' },
  ],
  searchColumns: ['number', 'status'],
};

export const paymentAllocationEntity: EntityDef<typeof sarePaymentAllocations> = {
  key: 'sare.payment_allocation',
  label: 'payment allocation',
  labelPlural: 'Payment allocations',
  table: sarePaymentAllocations,
  ...money,
  ownPage: 'portal',
  titleOf: (row) => `Allocation of ${(Number(row.amountCents) / 100).toFixed(2)}`,
  listColumns: [{ key: 'amountCents', label: 'Amount', format: 'money' }],
  searchColumns: [],
};

export const payoutEntity: EntityDef<typeof sarePayouts> = {
  key: 'sare.payout',
  label: 'payout',
  labelPlural: 'Payouts to the bank',
  table: sarePayouts,
  ...money,
  ownPage: 'portal',
  // Stripe's record of money that reached the bank stays on the books.
  archiveGuard: async (_s, row) => (row.status === 'failed' || row.status === 'canceled' ? null : 'Only a payout that failed can be archived.'),
  immutableFields: ['provider', 'payoutRef'],
  titleOf: (row) => `Payout of ${(Number(row.amountCents) / 100).toFixed(2)}`,
  listColumns: [{ key: 'sentAt', label: 'Sent', format: 'datetime' }, { key: 'amountCents', label: 'Amount', format: 'money' }, { key: 'status', label: 'Status' }],
  searchColumns: ['payoutRef'],
};

export const payoutItemEntity: EntityDef<typeof sarePayoutItems> = {
  key: 'sare.payout_item',
  label: 'payout line',
  labelPlural: 'Payout lines',
  table: sarePayoutItems,
  ...money,
  ownPage: 'portal',
  immutableFields: ['payoutId', 'itemRef', 'grossCents', 'feeCents', 'netCents'],
  titleOf: (row) => `${text(row.kind, 'Line')} of ${(Number(row.netCents) / 100).toFixed(2)}`,
  listColumns: [{ key: 'kind', label: 'Kind' }, { key: 'grossCents', label: 'Amount', format: 'money' }, { key: 'feeCents', label: 'Fee', format: 'money' }],
  searchColumns: ['itemRef', 'paymentRef'],
};

export const autopayEntity: EntityDef<typeof sareAutopays> = {
  key: 'sare.autopay',
  label: 'autopay',
  labelPlural: 'Autopay',
  table: sareAutopays,
  ...money,
  ownPage: 'portal',
  titleOf: (row) => `Autopay on day ${text(row.dayOfMonth, '')}`,
  listColumns: [{ key: 'dayOfMonth', label: 'Day' }, { key: 'status', label: 'Status' }],
  searchColumns: ['status'],
};

export const providerEventEntity: EntityDef<typeof sareProviderEvents> = {
  key: 'sare.provider_event',
  label: 'processor event',
  labelPlural: 'Payment processor events',
  table: sareProviderEvents,
  ...money,
  titleOf: (row) => text(row.type, 'Event'),
  listColumns: [{ key: 'type', label: 'Event' }, { key: 'result', label: 'Result' }, { key: 'createdAt', label: 'Received', format: 'datetime' }],
  searchColumns: ['type', 'eventId', 'result'],
};

export const announcementEntity: EntityDef<typeof sareAnnouncements> = {
  key: 'sare.announcement',
  label: 'announcement',
  labelPlural: 'Announcements',
  table: sareAnnouncements,
  ...portal,
  titleOf: (row) => text(row.title, 'Announcement'),
  listColumns: [{ key: 'title', label: 'Title' }, { key: 'kind', label: 'Kind' }, { key: 'publishedAt', label: 'Published', format: 'datetime' }],
  searchColumns: ['title', 'body'],
};

export const conversationEntity: EntityDef<typeof sareConversations> = {
  key: 'sare.conversation',
  label: 'conversation',
  labelPlural: 'Conversations with residents',
  table: sareConversations,
  ...portal,
  ownPage: 'portal/messages',
  titleOf: (row) => text(row.subject, 'Conversation'),
  listColumns: [{ key: 'subject', label: 'Subject' }, { key: 'lastMessageAt', label: 'Last message', format: 'datetime' }],
  searchColumns: ['subject'],
};

export const messageEntity: EntityDef<typeof sareMessages> = {
  key: 'sare.message',
  label: 'message',
  labelPlural: 'Messages',
  table: sareMessages,
  ...portal,
  ownPage: 'portal/messages',
  logHiddenFields: ['body'],
  titleOf: (row) => `Message from ${text(row.authorName, 'someone')}`,
  listColumns: [{ key: 'authorName', label: 'From' }, { key: 'createdAt', label: 'Sent', format: 'datetime' }],
  searchColumns: ['authorName'],
};

export const residentNoticeEntity: EntityDef<typeof sareResidentNotices> = {
  key: 'sare.resident_notice',
  label: 'resident notification',
  labelPlural: 'Resident notifications',
  table: sareResidentNotices,
  ...portal,
  titleOf: (row) => text(row.title, 'Notification'),
  listColumns: [{ key: 'title', label: 'Title' }, { key: 'kind', label: 'Kind' }, { key: 'createdAt', label: 'Sent', format: 'datetime' }, { key: 'readAt', label: 'Read', format: 'datetime' }],
  searchColumns: ['title'],
};

export const documentEntity: EntityDef<typeof sareDocuments> = {
  key: 'sare.document',
  label: 'document',
  labelPlural: 'Documents shared with residents',
  table: sareDocuments,
  ...portal,
  titleOf: (row) => text(row.title, 'Document'),
  listColumns: [{ key: 'title', label: 'Title' }, { key: 'kind', label: 'Kind' }, { key: 'createdAt', label: 'Shared', format: 'datetime' }],
  searchColumns: ['title', 'kind'],
};

export const renewalOfferEntity: EntityDef<typeof sareRenewalOffers> = {
  key: 'sare.renewal_offer',
  label: 'renewal offer',
  labelPlural: 'Renewal offers',
  table: sareRenewalOffers,
  readPermission: P.leasingRead,
  writePermission: P.leasingWrite,
  titleOf: (row) => `Renewal from ${text(row.startDate, '')}`,
  listColumns: [
    { key: 'startDate', label: 'From', format: 'date' },
    { key: 'rentCents', label: 'Rent', format: 'money' },
    { key: 'respondBy', label: 'Answer by', format: 'date' },
    { key: 'answer', label: 'Answer' },
  ],
  searchColumns: ['answer'],
};

/** Parents before children. */
export const PORTAL_ENTITIES = [
  portalAccountEntity,
  portalCodeEntity,
  portalSessionEntity,
  emergencyContactEntity,
  paymentMethodEntity,
  rentPaymentEntity,
  paymentAllocationEntity,
  payoutEntity,
  payoutItemEntity,
  autopayEntity,
  providerEventEntity,
  announcementEntity,
  conversationEntity,
  messageEntity,
  residentNoticeEntity,
  documentEntity,
  renewalOfferEntity,
] as const;
