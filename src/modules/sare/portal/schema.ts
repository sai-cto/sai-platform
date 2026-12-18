/**
 * Tables behind the resident portal (docs/real-estate/TENANT_PORTAL.md). They sit next to the module's
 * own tables and point at them: a resident, a lease, a charge and a work order are the same rows the
 * managers work with, never copies.
 *
 * Nothing here holds a bank account number, a card number or a password: payment methods are the
 * processor's tokens, and codes, passwords and session tokens are stored only as hashes.
 */
import { boolean, date, index, integer, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { files } from '@/core/db/schema/tenant';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';
import { sareLeases, sareLedgerEntries, sarePeople, sareProperties, sareUnits, sareWorkOrders } from '../schema';

const moment = (name: string) => timestamp(name, { withTimezone: true });

// ---- signing in -------------------------------------------------------------------------------

/**
 * A resident's sign-in. The email is the identity: it must match the email on a person who is on a
 * lease, and that match is checked on every request (access.ts), so changing or archiving the person
 * or ending the lease changes what the account can open at once.
 */
export const sarePortalAccounts = tenantTable(
  'sare_portal_accounts',
  {
    /** Lower case, trimmed. */
    email: text('email').notNull(),
    /** scrypt; null = signs in with an emailed code only. */
    passwordHash: text('password_hash'),
    disabledAt: moment('disabled_at'),
    lastSignInAt: moment('last_sign_in_at'),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedUntil: moment('locked_until'),
    emailRent: boolean('email_rent').notNull().default(true),
    emailMaintenance: boolean('email_maintenance').notNull().default(true),
    emailMessages: boolean('email_messages').notNull().default(true),
    emailAnnouncements: boolean('email_announcements').notNull().default(true),
    /** The processor's id for this payer (Stripe customer). */
    providerCustomerRef: text('provider_customer_ref'),
  },
  (t) => [uniqueIndex('sare_portal_accounts_email').on(t.businessId, t.environment, t.email)],
);

/** A six-digit sign-in code that was emailed: single use, ten minutes, five tries. */
export const sarePortalCodes = tenantTable(
  'sare_portal_codes',
  {
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: moment('expires_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    usedAt: moment('used_at'),
  },
  (t) => [index('sare_portal_codes_email_idx').on(t.businessId, t.environment, t.email, t.createdAt)],
);

export const sarePortalSessions = tenantTable(
  'sare_portal_sessions',
  {
    accountId: uuid('account_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: moment('expires_at').notNull(),
    lastSeenAt: moment('last_seen_at').notNull(),
    revokedAt: moment('revoked_at'),
    /** "Chrome on Mac", so a resident can recognise it. */
    device: text('device'),
  },
  (t) => [
    uniqueIndex('sare_portal_sessions_token').on(t.businessId, t.environment, t.tokenHash),
    sameTenant('sare_portal_sessions_account_fk', t, t.accountId, sarePortalAccounts),
  ],
);

export const sareEmergencyContacts = tenantTable(
  'sare_emergency_contacts',
  {
    personId: uuid('person_id').notNull(),
    name: text('name').notNull(),
    relationship: text('relationship').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
  },
  (t) => [
    sameTenant('sare_emergency_contacts_person_fk', t, t.personId, sarePeople),
    index('sare_emergency_contacts_person_idx').on(t.businessId, t.environment, t.personId),
  ],
);

// ---- paying -----------------------------------------------------------------------------------

export type MethodKind = 'bank' | 'credit' | 'debit';
export type RentProviderName = 'simulator' | 'stripe';

/** A saved bank account or card: the processor's token and what the resident recognises it by. */
export const sarePaymentMethods = tenantTable(
  'sare_payment_methods',
  {
    accountId: uuid('account_id').notNull(),
    kind: text('kind').$type<MethodKind>().notNull(),
    provider: text('provider').$type<RentProviderName>().notNull(),
    /** The processor's token. Never an account or card number. */
    methodRef: text('method_ref').notNull(),
    /** Bank name or card brand. */
    label: text('label').notNull(),
    last4: text('last4').notNull(),
    expMonth: integer('exp_month'),
    expYear: integer('exp_year'),
    isDefault: boolean('is_default').notNull().default(false),
    /** When the resident agreed to future debits from it (the ACH / card-on-file authorization). */
    authorizedAt: moment('authorized_at').notNull(),
  },
  (t) => [
    uniqueIndex('sare_payment_methods_ref').on(t.businessId, t.environment, t.provider, t.methodRef),
    sameTenant('sare_payment_methods_account_fk', t, t.accountId, sarePortalAccounts),
  ],
);

/**
 * created: written down, not sent to the processor yet · processing: sent, the bank has not
 * confirmed · succeeded: the money is confirmed and on the ledger · failed: never charged ·
 * returned: the bank took it back after confirming · refunded: we gave all of it back.
 */
export type RentPaymentStatus = 'created' | 'processing' | 'succeeded' | 'failed' | 'returned' | 'refunded';
export type RentPaymentSource = 'one_time' | 'autopay';

export const sareRentPayments = tenantTable(
  'sare_rent_payments',
  {
    /** "R-000123", on the receipt. */
    number: text('number').notNull(),
    leaseId: uuid('lease_id').notNull(),
    personId: uuid('person_id').notNull(),
    accountId: uuid('account_id').notNull(),
    methodId: uuid('method_id').notNull(),
    methodKind: text('method_kind').$type<MethodKind>().notNull(),
    /** "Chase ••6789", kept as it was when paid. */
    methodLabel: text('method_label').notNull(),
    source: text('source').$type<RentPaymentSource>().notNull().default('one_time'),
    /** What goes to the balance; the fee is on top. Total charged = amount + fee. */
    amountCents: integer('amount_cents').notNull(),
    feeCents: integer('fee_cents').notNull().default(0),
    refundedCents: integer('refunded_cents').notNull().default(0),
    status: text('status').$type<RentPaymentStatus>().notNull().default('created'),
    failureReason: text('failure_reason'),
    provider: text('provider').$type<RentProviderName>().notNull(),
    providerRef: text('provider_ref'),
    /** One payment per key, whatever is clicked, retried or delivered twice. */
    idempotencyKey: text('idempotency_key').notNull(),
    submittedAt: moment('submitted_at').notNull(),
    settledAt: moment('settled_at'),
  },
  (t) => [
    uniqueIndex('sare_rent_payments_key').on(t.businessId, t.environment, t.idempotencyKey),
    uniqueIndex('sare_rent_payments_number').on(t.businessId, t.environment, t.number),
    uniqueIndex('sare_rent_payments_provider_ref').on(t.businessId, t.environment, t.provider, t.providerRef),
    sameTenant('sare_rent_payments_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_rent_payments_person_fk', t, t.personId, sarePeople),
    sameTenant('sare_rent_payments_account_fk', t, t.accountId, sarePortalAccounts),
    sameTenant('sare_rent_payments_method_fk', t, t.methodId, sarePaymentMethods),
    index('sare_rent_payments_lease_idx').on(t.businessId, t.environment, t.leaseId, t.submittedAt),
    index('sare_rent_payments_status_idx').on(t.businessId, t.environment, t.status),
  ],
);

/** Which charges a payment line paid, and how much of each. Reversed by archiving the row. */
export const sarePaymentAllocations = tenantTable(
  'sare_payment_allocations',
  {
    /** The payment line on the ledger. */
    paymentEntryId: uuid('payment_entry_id').notNull(),
    chargeEntryId: uuid('charge_entry_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
  },
  (t) => [
    sameTenant('sare_payment_allocations_payment_fk', t, t.paymentEntryId, sareLedgerEntries),
    sameTenant('sare_payment_allocations_charge_fk', t, t.chargeEntryId, sareLedgerEntries),
    index('sare_payment_allocations_payment_idx').on(t.businessId, t.environment, t.paymentEntryId),
    index('sare_payment_allocations_charge_idx').on(t.businessId, t.environment, t.chargeEntryId),
  ],
);

export type AutopayStatus = 'active' | 'paused';

/** Pays whatever is due on a lease, once a month, from a saved method. */
export const sareAutopays = tenantTable(
  'sare_autopays',
  {
    accountId: uuid('account_id').notNull(),
    personId: uuid('person_id').notNull(),
    leaseId: uuid('lease_id').notNull(),
    methodId: uuid('method_id').notNull(),
    dayOfMonth: integer('day_of_month').notNull().default(1),
    /** Never take more than this at once; null = whatever is due. */
    maxCents: integer('max_cents'),
    status: text('status').$type<AutopayStatus>().notNull().default('active'),
    pausedReason: text('paused_reason'),
    authorizedAt: moment('authorized_at').notNull(),
  },
  (t) => [
    sameTenant('sare_autopays_account_fk', t, t.accountId, sarePortalAccounts),
    sameTenant('sare_autopays_person_fk', t, t.personId, sarePeople),
    sameTenant('sare_autopays_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_autopays_method_fk', t, t.methodId, sarePaymentMethods),
    index('sare_autopays_lease_idx').on(t.businessId, t.environment, t.leaseId),
  ],
);

/** Every event the processor sent, once each: the guard against a webhook delivered twice. */
export const sareProviderEvents = tenantTable(
  'sare_provider_events',
  {
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    result: text('result'),
    processedAt: moment('processed_at'),
  },
  (t) => [uniqueIndex('sare_provider_events_event').on(t.businessId, t.environment, t.eventId)],
);

/** Stripe's own words for a payout. "paid" means sent to the bank, which takes a day or so more. */
export type PayoutStatus = 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';

/** One deposit from the processor into our bank account: many payments, less its fees. */
export const sarePayouts = tenantTable(
  'sare_payouts',
  {
    provider: text('provider').$type<RentProviderName>().notNull(),
    payoutRef: text('payout_ref').notNull(),
    amountCents: integer('amount_cents').notNull(),
    status: text('status').$type<PayoutStatus>().notNull(),
    /** Only a payout the processor makes by itself says which payments are in it. */
    automatic: boolean('automatic').notNull().default(true),
    sentAt: moment('sent_at').notNull(),
    arrivesOn: date('arrives_on').notNull(),
    failureReason: text('failure_reason'),
    /** What a manager saw on the bank statement. */
    bankSeenOn: date('bank_seen_on'),
    bankAmountCents: integer('bank_amount_cents'),
  },
  (t) => [uniqueIndex('sare_payouts_ref').on(t.businessId, t.environment, t.provider, t.payoutRef), index('sare_payouts_sent_idx').on(t.businessId, t.environment, t.sentAt)],
);

export type PayoutItemKind = 'payment' | 'refund' | 'return' | 'fee' | 'other';

/** One line inside a payout: a payment coming in, or a refund, a returned payment or a fee going out. */
export const sarePayoutItems = tenantTable(
  'sare_payout_items',
  {
    payoutId: uuid('payout_id').notNull(),
    itemRef: text('item_ref').notNull(),
    kind: text('kind').$type<PayoutItemKind>().notNull(),
    grossCents: integer('gross_cents').notNull(),
    feeCents: integer('fee_cents').notNull(),
    netCents: integer('net_cents').notNull(),
    /** The processor's reference of the payment it is about, and our payment with that reference. */
    paymentRef: text('payment_ref'),
    paymentId: uuid('payment_id'),
    description: text('description'),
  },
  (t) => [
    sameTenant('sare_payout_items_payout_fk', t, t.payoutId, sarePayouts),
    sameTenant('sare_payout_items_payment_fk', t, t.paymentId, sareRentPayments),
    uniqueIndex('sare_payout_items_ref').on(t.businessId, t.environment, t.payoutId, t.itemRef),
    index('sare_payout_items_payment_idx').on(t.businessId, t.environment, t.paymentId),
  ],
);

// ---- talking to residents ---------------------------------------------------------------------

export type AnnouncementKind = 'general' | 'maintenance' | 'urgent' | 'event';

export const sareAnnouncements = tenantTable(
  'sare_announcements',
  {
    title: text('title').notNull(),
    body: text('body').notNull(),
    kind: text('kind').$type<AnnouncementKind>().notNull().default('general'),
    /** Null = every property. */
    propertyId: uuid('property_id'),
    publishedAt: moment('published_at').notNull(),
    /** The last day it is shown on the home page. */
    showUntil: date('show_until'),
  },
  (t) => [sameTenant('sare_announcements_property_fk', t, t.propertyId, sareProperties), index('sare_announcements_published_idx').on(t.businessId, t.environment, t.publishedAt)],
);

export type ConversationStatus = 'open' | 'closed';

/** Messages between one resident and the office, on their own or about one work order. */
export const sareConversations = tenantTable(
  'sare_conversations',
  {
    personId: uuid('person_id').notNull(),
    workOrderId: uuid('work_order_id'),
    subject: text('subject').notNull(),
    status: text('status').$type<ConversationStatus>().notNull().default('open'),
    lastMessageAt: moment('last_message_at').notNull(),
    /** When each side last read it: anything newer from the other side is unread. */
    residentReadAt: moment('resident_read_at'),
    staffReadAt: moment('staff_read_at'),
  },
  (t) => [
    sameTenant('sare_conversations_person_fk', t, t.personId, sarePeople),
    sameTenant('sare_conversations_work_order_fk', t, t.workOrderId, sareWorkOrders),
    uniqueIndex('sare_conversations_work_order').on(t.businessId, t.environment, t.workOrderId, t.personId),
    index('sare_conversations_person_idx').on(t.businessId, t.environment, t.personId, t.lastMessageAt),
  ],
);

export type MessageAuthor = 'resident' | 'staff';

export const sareMessages = tenantTable(
  'sare_messages',
  {
    conversationId: uuid('conversation_id').notNull(),
    author: text('author').$type<MessageAuthor>().notNull(),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
  },
  (t) => [
    sameTenant('sare_messages_conversation_fk', t, t.conversationId, sareConversations),
    index('sare_messages_conversation_idx').on(t.businessId, t.environment, t.conversationId, t.createdAt),
  ],
);

export type NoticeKind = 'rent' | 'payment' | 'maintenance' | 'announcement' | 'message' | 'document' | 'lease';

/** A resident's notifications (the bell). Emails go out alongside, as their preferences say. */
export const sareResidentNotices = tenantTable(
  'sare_resident_notices',
  {
    personId: uuid('person_id').notNull(),
    kind: text('kind').$type<NoticeKind>().notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    /** Path inside the portal, e.g. "payments/…". */
    path: text('path').notNull().default(''),
    readAt: moment('read_at'),
    /** Sent at most once per key and person ("reminder:2027-01"). */
    dedupeKey: text('dedupe_key'),
  },
  (t) => [
    sameTenant('sare_resident_notices_person_fk', t, t.personId, sarePeople),
    uniqueIndex('sare_resident_notices_dedupe').on(t.businessId, t.environment, t.personId, t.dedupeKey),
    index('sare_resident_notices_person_idx').on(t.businessId, t.environment, t.personId, t.createdAt),
  ],
);

// ---- documents and renewals -------------------------------------------------------------------

export type DocumentKind = 'lease' | 'policy' | 'move_in' | 'move_out' | 'notice' | 'other';

/**
 * A file managers shared with residents. Who sees it: the people on `leaseId`; else everyone living
 * in `propertyId`; else every resident.
 */
export const sareDocuments = tenantTable(
  'sare_documents',
  {
    title: text('title').notNull(),
    kind: text('kind').$type<DocumentKind>().notNull(),
    fileId: uuid('file_id').notNull(),
    leaseId: uuid('lease_id'),
    propertyId: uuid('property_id'),
  },
  (t) => [
    sameTenant('sare_documents_file_fk', t, t.fileId, files),
    sameTenant('sare_documents_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_documents_property_fk', t, t.propertyId, sareProperties),
    index('sare_documents_lease_idx').on(t.businessId, t.environment, t.leaseId),
  ],
);

export type RenewalAnswer = 'interested' | 'declined';

/** An offer to stay another year. The answer is interest, not a signature. */
export const sareRenewalOffers = tenantTable(
  'sare_renewal_offers',
  {
    leaseId: uuid('lease_id').notNull(),
    unitId: uuid('unit_id').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    rentCents: integer('rent_cents').notNull(),
    respondBy: date('respond_by').notNull(),
    note: text('note'),
    answer: text('answer').$type<RenewalAnswer>(),
    answeredAt: moment('answered_at'),
    answeredById: uuid('answered_by_id'),
  },
  (t) => [
    sameTenant('sare_renewal_offers_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_renewal_offers_unit_fk', t, t.unitId, sareUnits),
    sameTenant('sare_renewal_offers_person_fk', t, t.answeredById, sarePeople),
    index('sare_renewal_offers_lease_idx').on(t.businessId, t.environment, t.leaseId),
  ],
);
