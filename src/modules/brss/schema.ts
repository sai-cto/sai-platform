/**
 * BRSS tables. Every table is a tenantTable() (business + live/test columns and row-level
 * security); links between them use sameTenant(). How each maps to the Salesforce object it
 * replaces: README.md in this folder.
 *
 * `sfId` is the 18-character Salesforce id the row was imported from (null for rows made here).
 * It is unique per business and mode, which is what makes the importer safe to run again.
 * Money is integer cents. Dates without a time are 'YYYY-MM-DD' text columns of type date.
 */
import { sql } from 'drizzle-orm';
import { boolean, date, doublePrecision, index, integer, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/core/db/schema/tenant';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';

/** A unique Salesforce id per business and mode (nulls do not collide). */
const sfUnique = (name: string, t: { businessId: never; environment: never; sfId: never }) =>
  uniqueIndex(`${name}_sf_id`).on(t.businessId, t.environment, t.sfId);

// ---- settings and reference data -------------------------------------------------------------

/** One row per setting (key → value): every number and switch on the Settings screen. */
export const brssSettings = tenantTable(
  'brss_settings',
  {
    key: text('key').notNull(),
    value: jsonb('value').$type<unknown>(),
  },
  (t) => [index('brss_settings_key_idx').on(t.businessId, t.environment, t.key)],
);

export type ProductFamily = 'Storage' | 'Shipping' | 'Supplies' | 'Misc' | 'Flat Rate Box' | 'Pre-Arrival' | 'Other';
/** What a product is used for by the pricing rules (the product ids of the old settings). */
export type ProductRole =
  | 'insurance'
  | 'late_reschedule'
  | 'late_cancel'
  | 'no_show'
  | 'peak_fee'
  | 'packing'
  | 'packing_peak'
  | 'overdue_storage'
  | 'prearrival'
  | 'ship_to_home'
  | 'ship_to_cornell'
  | 'other_non_boxed'
  | 'flat_rate_cornell'
  | 'flat_rate_third_party'
  | 'supplies_delivery'
  | 'tip';

/** The price list (Product2 + its standard price book entry). */
export const brssProducts = tenantTable(
  'brss_products',
  {
    sfId: text('sf_id'),
    name: text('name').notNull(),
    code: text('code'),
    family: text('family').$type<ProductFamily>().notNull().default('Other'),
    description: text('description'),
    priceCents: integer('price_cents').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    /** A non-boxed item the crew can pick (couch, mini fridge …): priced per month. */
    nonBoxed: boolean('non_boxed').notNull().default(false),
    prearrival: boolean('prearrival').notNull().default(false),
    role: text('role').$type<ProductRole>(),
  },
  (t) => [sfUnique('brss_products', t), index('brss_products_family_idx').on(t.businessId, t.environment, t.family)],
);

/** Which per-pound storage product applies to a storage term (BRSS_StorageTermProduct__c). */
export const brssStorageTermProducts = tenantTable(
  'brss_storage_term_products',
  {
    sfId: text('sf_id'),
    termMonths: integer('term_months').notNull(),
    isOverweight: boolean('is_overweight').notNull().default(false),
    productId: uuid('product_id').notNull(),
  },
  (t) => [sfUnique('brss_storage_term_products', t), sameTenant('brss_storage_term_products_product_fk', t, t.productId, brssProducts)],
);

/** A range of zip codes (5-digit or 3-digit prefix) and its FedEx zone (ZipZone__c). */
export const brssZipZones = tenantTable(
  'brss_zip_zones',
  {
    sfId: text('sf_id'),
    zipLow: text('zip_low').notNull(),
    zipHigh: text('zip_high').notNull(),
    zone: integer('zone').notNull(),
  },
  (t) => [sfUnique('brss_zip_zones', t)],
);

/** The shipping price of one box by zone and billable weight (ZoneWeight__c). */
export const brssZoneRates = tenantTable(
  'brss_zone_rates',
  {
    sfId: text('sf_id'),
    zone: integer('zone').notNull(),
    weightLbs: integer('weight_lbs').notNull(),
    shipHomeCents: integer('ship_home_cents'),
    shipCornellCents: integer('ship_cornell_cents'),
  },
  (t) => [sfUnique('brss_zone_rates', t), index('brss_zone_rates_lookup_idx').on(t.businessId, t.environment, t.zone, t.weightLbs)],
);

/** Dates (or time windows on them) when no appointment can be booked (ApptNonavailability__c). */
export const brssBlockedDates = tenantTable(
  'brss_blocked_dates',
  {
    sfId: text('sf_id'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    allDay: boolean('all_day').notNull().default(true),
    /** The blocked windows when not all day, e.g. ["9 AM - 11 AM"]. */
    windows: jsonb('windows').$type<string[]>().notNull().default([]),
    /** Only these buildings; empty = everywhere. */
    buildings: jsonb('buildings').$type<string[]>().notNull().default([]),
    reason: text('reason'),
  },
  (t) => [sfUnique('brss_blocked_dates', t), index('brss_blocked_dates_range_idx').on(t.businessId, t.environment, t.startDate, t.endDate)],
);

/** A truck and the crew usually on it (Truck__c). */
export const brssTrucks = tenantTable(
  'brss_trucks',
  {
    sfId: text('sf_id'),
    name: text('name').notNull(),
    crew: text('crew'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [sfUnique('brss_trucks', t)],
);

/** Website content kept for the later customer site: FAQ__c and About_Us__c records. */
export const brssContent = tenantTable(
  'brss_content',
  {
    sfId: text('sf_id'),
    kind: text('kind').$type<'faq' | 'about'>().notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    category: text('category'),
    displayOnWebsite: boolean('display_on_website').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [sfUnique('brss_content', t)],
);

// ---- customers ---------------------------------------------------------------------------------

/**
 * BRSS's own details of a customer. The person (name, email, phone) is a core `customers` row
 * of this business; this table adds what only BRSS keeps. sfId is the Salesforce User id (the
 * record orders point at); account and contact ids are kept as references too.
 */
export const brssCustomerProfiles = tenantTable(
  'brss_customer_profiles',
  {
    customerId: uuid('customer_id').notNull(),
    sfId: text('sf_id'),
    sfAccountId: text('sf_account_id'),
    sfContactId: text('sf_contact_id'),
    netId: text('net_id'),
    classYear: text('class_year'),
    major: text('major'),
    college: text('college'),
    affiliation: text('affiliation'),
    /** Asked on the website's sign-up page, as in Salesforce. */
    gender: text('gender'),
    /** "How did you hear about us?" */
    referrer: text('referrer'),
    /** Opt-in only: false unless the customer ticked the box. */
    smsMarketingOptIn: boolean('sms_marketing_opt_in').notNull().default(false),
    smsConsentAt: timestamp('sms_consent_at', { withTimezone: true }),
    smsConsentSource: text('sms_consent_source'),
    smsConsentPhone: text('sms_consent_phone'),
    /** The card processor's customer reference from the old system (never a card number). */
    stripeCustomerRef: text('stripe_customer_ref'),
    sfCreatedAt: timestamp('sf_created_at', { withTimezone: true }),
  },
  (t) => [
    sfUnique('brss_customer_profiles', t),
    uniqueIndex('brss_customer_profiles_customer').on(t.businessId, t.environment, t.customerId),
    sameTenant('brss_customer_profiles_customer_fk', t, t.customerId, customers),
    index('brss_customer_profiles_netid_idx').on(t.businessId, t.environment, t.netId),
  ],
);

// ---- orders --------------------------------------------------------------------------------------

export type OrderType = 'storage' | 'ship_to_home' | 'ship_to_cornell' | 'supplies' | 'packing';
export type OrderStatus = 'open' | 'activated' | 'closed' | 'cancelled';

export const brssOrders = tenantTable(
  'brss_orders',
  {
    sfId: text('sf_id'),
    orderNumber: text('order_number').notNull(),
    customerId: uuid('customer_id'),
    /** An order can carry several services (Storage + Ship to Home). */
    types: jsonb('types').$type<OrderType[]>().notNull().default([]),
    status: text('status').$type<OrderStatus>().notNull().default('open'),
    /** The day the order was placed (Salesforce "Order Start Date"). */
    orderDate: date('order_date').notNull(),
    storageTermMonths: integer('storage_term_months'),
    /** Storage starts the day the pickup is completed. */
    storageEffectiveDate: date('storage_effective_date'),
    /** Effective date + term. Kept in step by the services. */
    storageExpirationDate: date('storage_expiration_date'),
    /** Free text: where the whole order sits in the warehouse. */
    orderLocation: text('order_location'),
    /** Which warehouse the order is in (Mecklenburg, Lansing, Overflow, SAI Basement). */
    warehouseNotes: text('warehouse_notes'),
    largeItems: text('large_items'),
    deliveredOn: date('delivered_on'),
    itemsDiscardedOn: date('items_discarded_on'),
    /** Left out of every report and dashboard number. */
    isTest: boolean('is_test').notNull().default(false),
    campusCategory: text('campus_category'),
    counter: boolean('counter').notNull().default(false),
    prearrival: boolean('prearrival').notNull().default(false),
    netId: text('net_id'),
    /** From the August housing import: where the customer lives now. */
    currentBuilding: text('current_building'),
    currentRoom: text('current_room'),
    housingUpdatedAt: timestamp('housing_updated_at', { withTimezone: true }),
    shipHomeName: text('ship_home_name'),
    shipHomeAddress1: text('ship_home_address1'),
    shipHomeAddress2: text('ship_home_address2'),
    shipHomeCity: text('ship_home_city'),
    shipHomeState: text('ship_home_state'),
    shipHomeZip: text('ship_home_zip'),
    shipHomePhone: text('ship_home_phone'),
    shipHomeDate: date('ship_home_date'),
    /** FedEx zone from the ship-home zip; a hand-typed one stays until the zip changes. */
    shipHomeZone: integer('ship_home_zone'),
    shipToCornellPackages: integer('ship_to_cornell_packages'),
    /** Extra cover per item chosen at booking, above the included $100 (cents). */
    insuranceExtraCoverCents: integer('insurance_extra_cover_cents').notNull().default(0),
    discountCents: integer('discount_cents').notNull().default(0),
    tipCents: integer('tip_cents').notNull().default(0),
    /** Kept in step with the lines and payments by the services (orders.ts › recalc). */
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    paidCents: integer('paid_cents').notNull().default(0),
    unpaidItems: integer('unpaid_items').notNull().default(0),
    /** A manager removed the peak fee: it does not come back. */
    peakFeeWaived: boolean('peak_fee_waived').notNull().default(false),
    /** Placed by the customer on the website, not typed in by the office. */
    placedOnline: boolean('placed_online').notNull().default(false),
    /**
     * Saved by the website, waiting for the card to go through (seconds, normally). Until then it is
     * also marked as a test order, so no list, calendar or report shows an order nobody has paid
     * for; site/checkout.ts clears both, or takes the order away when the card is refused (one that was
     * paid and refunded is kept for the books, cancelled, and stays hidden).
     */
    awaitingPayment: boolean('awaiting_payment').notNull().default(false),
    overdueMonthlyFeeCents: integer('overdue_monthly_fee_cents'),
    overdueMonthsCharged: integer('overdue_months_charged').notNull().default(0),
    notes: text('notes'),
    sfCreatedAt: timestamp('sf_created_at', { withTimezone: true }),
  },
  (t) => [
    sfUnique('brss_orders', t),
    sameTenant('brss_orders_customer_fk', t, t.customerId, customers),
    index('brss_orders_number_idx').on(t.businessId, t.environment, t.orderNumber),
    index('brss_orders_customer_idx').on(t.businessId, t.environment, t.customerId),
    index('brss_orders_status_idx').on(t.businessId, t.environment, t.status),
  ],
);

export type ArticleType = 'standard_box' | 'flat_rate_box' | 'non_boxed';
export type ArticleStatus =
  | 'on_truck_to_warehouse'
  | 'in_warehouse'
  | 'stored'
  | 'ready_for_delivery'
  | 'on_truck_to_delivery'
  | 'delivered'
  | 'ready_for_shipment'
  | 'shipped';

/** One physical item: a box or a non-boxed item (Article__c). */
export const brssArticles = tenantTable(
  'brss_articles',
  {
    sfId: text('sf_id'),
    articleNumber: text('article_number').notNull(),
    customerId: uuid('customer_id'),
    type: text('type').$type<ArticleType>().notNull(),
    /** The price-list product: the flat-rate box or the non-boxed item ("Couch", "Other"). */
    productId: uuid('product_id'),
    description: text('description'),
    status: text('status').$type<ArticleStatus>(),
    weightLbs: doublePrecision('weight_lbs'),
    lengthIn: doublePrecision('length_in'),
    widthIn: doublePrecision('width_in'),
    heightIn: doublePrecision('height_in'),
    /** Round-up of the larger of weight and L×W×H÷139. */
    billableWeight: integer('billable_weight'),
    /** "Other" items: the price for the whole term, typed by the crew (never × term). */
    otherStoragePriceCents: integer('other_storage_price_cents'),
    additionalInsuranceCents: integer('additional_insurance_cents'),
    warehouse: text('warehouse'),
    section: text('section'),
    row: text('row'),
    pallet: text('pallet'),
    sfCreatedAt: timestamp('sf_created_at', { withTimezone: true }),
  },
  (t) => [
    sfUnique('brss_articles', t),
    sameTenant('brss_articles_customer_fk', t, t.customerId, customers),
    sameTenant('brss_articles_product_fk', t, t.productId, brssProducts),
    index('brss_articles_customer_idx').on(t.businessId, t.environment, t.customerId),
    index('brss_articles_status_idx').on(t.businessId, t.environment, t.status),
  ],
);

/** An item on an order (OrderArticle__c): the same item can be on a later order too. */
export const brssOrderArticles = tenantTable(
  'brss_order_articles',
  {
    sfId: text('sf_id'),
    orderId: uuid('order_id').notNull(),
    articleId: uuid('article_id').notNull(),
    cornellShippingAccount: boolean('cornell_shipping_account').notNull().default(false),
    receivedFromZip: text('received_from_zip'),
  },
  (t) => [
    sfUnique('brss_order_articles', t),
    sameTenant('brss_order_articles_order_fk', t, t.orderId, brssOrders),
    sameTenant('brss_order_articles_article_fk', t, t.articleId, brssArticles),
    index('brss_order_articles_order_idx').on(t.businessId, t.environment, t.orderId),
    index('brss_order_articles_article_idx').on(t.businessId, t.environment, t.articleId),
  ],
);

export type LineKind =
  | 'storage'
  | 'ship_home'
  | 'ship_cornell'
  | 'flat_rate_shipping'
  | 'peak_fee'
  | 'packing'
  | 'insurance'
  | 'late_reschedule'
  | 'late_cancel'
  | 'no_show'
  | 'supplies'
  | 'supplies_delivery'
  | 'overdue_storage'
  | 'prearrival'
  | 'manual';

/** A line on an order: a charge (OrderItem). */
export const brssOrderItems = tenantTable(
  'brss_order_items',
  {
    sfId: text('sf_id'),
    orderId: uuid('order_id').notNull(),
    productId: uuid('product_id'),
    articleId: uuid('article_id'),
    /** The product's name when the line was made, plus any note. */
    description: text('description').notNull().default(''),
    unitPriceCents: integer('unit_price_cents').notNull().default(0),
    /** Quantity × 100, so packing can be 1.5 hours. */
    quantityHundredths: integer('quantity_hundredths').notNull().default(100),
    totalCents: integer('total_cents').notNull().default(0),
    status: text('status').$type<'new' | 'paid'>().notNull().default('new'),
    /** What the line is for; the pricing rules use it to find the lines they own. */
    kind: text('kind').$type<LineKind>().notNull().default('manual'),
    /** Made by the pricing rules (storage, shipping, peak fee, packing, late fees), not by hand. */
    automatic: boolean('automatic').notNull().default(false),
    serviceDate: date('service_date'),
    /** The visit this line was added on, when there was one. */
    appointmentId: uuid('appointment_id'),
    sfCreatedAt: timestamp('sf_created_at', { withTimezone: true }),
  },
  (t) => [
    sfUnique('brss_order_items', t),
    sameTenant('brss_order_items_order_fk', t, t.orderId, brssOrders),
    sameTenant('brss_order_items_product_fk', t, t.productId, brssProducts),
    sameTenant('brss_order_items_article_fk', t, t.articleId, brssArticles),
    index('brss_order_items_order_idx').on(t.businessId, t.environment, t.orderId),
  ],
);

// ---- appointments -------------------------------------------------------------------------------

export type AppointmentType = 'pickup' | 'delivery' | 'supplies' | 'packing';
export type AppointmentStatus = 'unconfirmed' | 'confirmed' | 'truck_en_route' | 'completed' | 'cancelled' | 'no_show';

export const brssAppointments = tenantTable(
  'brss_appointments',
  {
    sfId: text('sf_id'),
    appointmentNumber: text('appointment_number').notNull(),
    orderId: uuid('order_id'),
    customerId: uuid('customer_id'),
    type: text('type').$type<AppointmentType>().notNull(),
    status: text('status').$type<AppointmentStatus>().notNull().default('unconfirmed'),
    day: date('day'),
    /** One of the 2-hour windows, as text ("9 AM - 11 AM"). */
    timeWindow: text('time_window'),
    region: text('region'),
    building: text('building'),
    room: text('room'),
    address1: text('address1'),
    address2: text('address2'),
    city: text('city'),
    state: text('state'),
    zip: text('zip'),
    elevator: boolean('elevator').notNull().default(false),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    contactPhone: text('contact_phone'),
    netId: text('net_id'),
    classYear: text('class_year'),
    estimatedBoxes: integer('estimated_boxes'),
    estimatedNonBoxed: integer('estimated_non_boxed'),
    packingEstimateHours: doublePrecision('packing_estimate_hours'),
    notes: text('notes'),
    truckId: uuid('truck_id'),
    /**
     * The people (console accounts, members of this business) sent on this visit. A crew member
     * sees and works on a visit only when they are on this list (docs/brss/field-crew.md).
     */
    crewUserIds: uuid('crew_user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Did the crew pack for the customer? Answered on the visit: 'yes' | 'no'. */
    packingAnswer: text('packing_answer').$type<'yes' | 'no'>(),
    packingHours: doublePrecision('packing_hours'),
    /** Set when the visit is finished (Complete, payment recorded, Delivered, no-show): crews can no longer change it. */
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    lastReminderSentAt: timestamp('last_reminder_sent_at', { withTimezone: true }),
    lastReminderType: text('last_reminder_type'),
    sfCreatedAt: timestamp('sf_created_at', { withTimezone: true }),
  },
  (t) => [
    sfUnique('brss_appointments', t),
    sameTenant('brss_appointments_order_fk', t, t.orderId, brssOrders),
    sameTenant('brss_appointments_customer_fk', t, t.customerId, customers),
    sameTenant('brss_appointments_truck_fk', t, t.truckId, brssTrucks),
    index('brss_appointments_day_idx').on(t.businessId, t.environment, t.day),
    index('brss_appointments_order_idx').on(t.businessId, t.environment, t.orderId),
    index('brss_appointments_crew_idx').using('gin', t.crewUserIds),
  ],
);

// ---- payments (records only: no card processor is connected in this phase) -------------------

export const brssPayments = tenantTable(
  'brss_payments',
  {
    sfId: text('sf_id'),
    orderId: uuid('order_id'),
    customerId: uuid('customer_id'),
    appointmentId: uuid('appointment_id'),
    amountCents: integer('amount_cents').notNull(),
    /** charge = money received; authorize = a $1 card check from the old system (never money); zero = a $0 checkout. */
    kind: text('kind').$type<'charge' | 'authorize' | 'zero'>().notNull().default('charge'),
    method: text('method').$type<'card' | 'cash' | 'check' | 'other'>().notNull().default('card'),
    /** Check number, terminal slip, or a note of how it was paid. */
    reference: text('reference'),
    /** "Subtotal = … Discount = … Tax = … Tip = … Total = …" as recorded at the time. */
    amountDescription: text('amount_description'),
    subtotalCents: integer('subtotal_cents'),
    discountCents: integer('discount_cents'),
    taxCents: integer('tax_cents'),
    tipCents: integer('tip_cents'),
    cardBrand: text('card_brand'),
    /** Last four digits only. A full card number is never stored. */
    cardLast4: text('card_last4'),
    /** The old card processor's charge and card references (ids, not card data). */
    stripeChargeRef: text('stripe_charge_ref'),
    stripeCardRef: text('stripe_card_ref'),
    refundedCents: integer('refunded_cents').notNull().default(0),
    refundNotes: text('refund_notes'),
    /**
     * The card processor that took this payment through the console, when one did ('stripe' is
     * test mode only). Null: recorded by hand, or imported from Salesforce. Only a payment with a
     * processor can be refunded from here.
     */
    provider: text('provider').$type<CardProvider>(),
    /** The order lines this payment paid for (the itemised receipt). Null on older payments. */
    lineIds: jsonb('line_ids').$type<string[]>(),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull().defaultNow(),
    /** One payment per key: a double tap or a retry on a weak connection records it once. */
    idempotencyKey: text('idempotency_key'),
  },
  (t) => [
    sfUnique('brss_payments', t),
    sameTenant('brss_payments_order_fk', t, t.orderId, brssOrders),
    sameTenant('brss_payments_customer_fk', t, t.customerId, customers),
    sameTenant('brss_payments_appointment_fk', t, t.appointmentId, brssAppointments),
    index('brss_payments_order_idx').on(t.businessId, t.environment, t.orderId),
    index('brss_payments_paid_idx').on(t.businessId, t.environment, t.paidAt),
    uniqueIndex('brss_payments_idempotency_key').on(t.businessId, t.environment, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
  ],
);

// ---- card payments -------------------------------------------------------------------------------

/** 'stripe' runs in Stripe's test mode only; 'simulator' is pretend money for development and tests. */
export type CardProvider = 'stripe' | 'simulator';

/**
 * The customer at the card processor this console charges through (Stripe test mode for now).
 * Kept apart from Salesforce's own reference (brss_customer_profiles.stripe_customer_ref), which
 * belongs to the live Stripe account.
 */
export const brssCardCustomers = tenantTable(
  'brss_card_customers',
  {
    customerId: uuid('customer_id').notNull(),
    provider: text('provider').$type<CardProvider>().notNull(),
    customerRef: text('customer_ref').notNull(),
  },
  (t) => [
    sameTenant('brss_card_customers_customer_fk', t, t.customerId, customers),
    uniqueIndex('brss_card_customers_one').on(t.businessId, t.environment, t.customerId, t.provider),
  ],
);

/**
 * A customer's saved card: the processor's reference and what is printed on it (brand, last four
 * digits, expiry). Never a card number: the card is typed on the processor's own page.
 */
export const brssSavedCards = tenantTable(
  'brss_saved_cards',
  {
    customerId: uuid('customer_id').notNull(),
    provider: text('provider').$type<CardProvider>().notNull(),
    methodRef: text('method_ref').notNull(),
    brand: text('brand').notNull().default('Card'),
    last4: text('last4').notNull().default(''),
    expMonth: integer('exp_month'),
    expYear: integer('exp_year'),
  },
  (t) => [
    sameTenant('brss_saved_cards_customer_fk', t, t.customerId, customers),
    uniqueIndex('brss_saved_cards_method').on(t.businessId, t.environment, t.provider, t.methodRef),
    index('brss_saved_cards_customer_idx').on(t.businessId, t.environment, t.customerId),
  ],
);

export type CardAttemptStatus = 'created' | 'waiting' | 'succeeded' | 'failed' | 'cancelled';
export type CardAttemptPurpose = 'payment' | 'fee' | 'overdue_storage' | 'save_card';

/**
 * One try at charging a card (or saving one), written down BEFORE the processor is asked, so
 * nothing is ever charged without a record of it. Lines are marked paid and the payment row is
 * written only once the processor says the money was taken (docs/brss/payments.md).
 *   created   → we are asking the processor (a saved card), or about to send them to its page
 *   waiting   → on the processor's own page, where the card is typed
 *   succeeded → charged: paymentId is the payment it made · failed / cancelled → nothing charged
 */
export const brssCardAttempts = tenantTable(
  'brss_card_attempts',
  {
    purpose: text('purpose').$type<CardAttemptPurpose>().notNull().default('payment'),
    status: text('status').$type<CardAttemptStatus>().notNull().default('created'),
    provider: text('provider').$type<CardProvider>().notNull(),
    orderId: uuid('order_id'),
    customerId: uuid('customer_id').notNull(),
    appointmentId: uuid('appointment_id'),
    /** The order lines this charge pays, fixed when it starts. */
    lineIds: jsonb('line_ids').$type<string[]>().notNull().default([]),
    amountCents: integer('amount_cents').notNull().default(0),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    discountCents: integer('discount_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    tipCents: integer('tip_cents').notNull().default(0),
    /** The saved card charged, or null for a card typed on the processor's page. */
    savedCardId: uuid('saved_card_id'),
    /** Keep a card typed on the processor's page for later charges (fees, overdue storage). */
    saveCard: boolean('save_card').notNull().default(false),
    /** The processor's page (Checkout session) and charge (payment intent) references. */
    checkoutRef: text('checkout_ref'),
    providerRef: text('provider_ref'),
    failureReason: text('failure_reason'),
    paymentId: uuid('payment_id'),
    /** One attempt per key: the form's one-time key, so a double tap starts one charge. */
    idempotencyKey: text('idempotency_key').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    sameTenant('brss_card_attempts_order_fk', t, t.orderId, brssOrders),
    sameTenant('brss_card_attempts_customer_fk', t, t.customerId, customers),
    sameTenant('brss_card_attempts_appointment_fk', t, t.appointmentId, brssAppointments),
    sameTenant('brss_card_attempts_payment_fk', t, t.paymentId, brssPayments),
    uniqueIndex('brss_card_attempts_key').on(t.businessId, t.environment, t.idempotencyKey),
    index('brss_card_attempts_order_idx').on(t.businessId, t.environment, t.orderId, t.status),
    index('brss_card_attempts_open_idx').on(t.businessId, t.environment, t.status, t.createdAt),
  ],
);

/** News from the card processor (webhooks), each event stored once by its id. */
export const brssCardEvents = tenantTable(
  'brss_card_events',
  {
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    result: text('result'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('brss_card_events_event').on(t.businessId, t.environment, t.eventId)],
);

// ---- manager tools -------------------------------------------------------------------------------

/** A customer asking for help moving between campus buildings (taken by phone, text or email today). */
export const brssMoveRequests = tenantTable(
  'brss_move_requests',
  {
    sfId: text('sf_id'),
    requestNumber: text('request_number').notNull(),
    customerId: uuid('customer_id'),
    contactName: text('contact_name').notNull(),
    contactEmail: text('contact_email'),
    contactPhone: text('contact_phone'),
    fromBuilding: text('from_building'),
    toBuilding: text('to_building'),
    moveDate: date('move_date'),
    whatIsMoving: text('what_is_moving'),
    quoteCents: integer('quote_cents'),
    status: text('status').$type<'new' | 'quoted' | 'scheduled' | 'done' | 'declined'>().notNull().default('new'),
    notes: text('notes'),
  },
  (t) => [sfUnique('brss_move_requests', t), sameTenant('brss_move_requests_customer_fk', t, t.customerId, customers)],
);

/** The error and issue log (BRSS_ErrorLog__c, plus issues staff write down here). */
export const brssIssues = tenantTable(
  'brss_issues',
  {
    sfId: text('sf_id'),
    issueNumber: text('issue_number').notNull(),
    area: text('area').notNull().default('General'),
    message: text('message').notNull(),
    details: text('details'),
    recordRef: text('record_ref'),
    resolved: boolean('resolved').notNull().default(false),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [sfUnique('brss_issues', t)],
);

/**
 * The outbox: every email or text the app WOULD send. Nothing is sent in this phase; a row
 * here is the preview that was saved. A later phase delivers rows with status 'logged'.
 */
/**
 * Where an email stands. "scheduled": waiting for its send time (managers may edit or skip it);
 * "sending": handed to Microsoft 365, answer not back yet; "sent"; "failed" (with the reason);
 * "held": could not go (email not set up here, or no test inbox), kept so it can be sent later;
 * "skipped": a manager stopped it; "logged": saved by an earlier phase or the import, never sent.
 */
export type OutboxStatus = 'scheduled' | 'sending' | 'sent' | 'failed' | 'held' | 'skipped' | 'logged';

export const brssOutbox = tenantTable(
  'brss_outbox',
  {
    channel: text('channel').$type<'email' | 'sms'>().notNull().default('email'),
    template: text('template').notNull(),
    /** The customer's address (who the email is for). */
    toAddress: text('to_address').notNull().default(''),
    subject: text('subject').notNull().default(''),
    body: text('body').notNull().default(''),
    orderId: uuid('order_id'),
    appointmentId: uuid('appointment_id'),
    status: text('status').$type<OutboxStatus>().notNull().default('logged'),
    /** "auto" (made by an event or a reminder rule) or "custom" (written by a manager). */
    origin: text('origin').$type<'auto' | 'custom'>().notNull().default('auto'),
    /** When it goes out (scheduled emails). */
    sendAt: timestamp('send_at', { withTimezone: true }),
    /** Makes a reminder rule queue its email once (e.g. "reminder-week:<visit>:<day>"). */
    dedupeKey: text('dedupe_key'),
    /** Where it really went: the customer, or the test inbox while customers are not emailed. */
    sentTo: text('sent_to'),
    /** True when it went to the test inbox instead of the customer. */
    testCopy: boolean('test_copy').notNull().default(false),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    provider: text('provider'),
    trackingId: text('tracking_id'),
    messageId: text('message_id'),
    /** Why it failed, was held or was skipped. */
    note: text('note'),
  },
  (t) => [
    sameTenant('brss_outbox_order_fk', t, t.orderId, brssOrders),
    sameTenant('brss_outbox_appointment_fk', t, t.appointmentId, brssAppointments),
    index('brss_outbox_order_idx').on(t.businessId, t.environment, t.orderId),
    index('brss_outbox_due_idx').on(t.businessId, t.environment, t.status, t.sendAt),
    uniqueIndex('brss_outbox_dedupe').on(t.businessId, t.environment, t.dedupeKey),
  ],
);

// ---- the customer website (site/, docs/brss/customer-site.md) --------------------------------------

/**
 * A customer's login on the website. The username is the email they signed up with and stays the
 * same when they change their email, as it did in Salesforce. Passwords are kept as scrypt hashes.
 */
export const brssSiteAccounts = tenantTable(
  'brss_site_accounts',
  {
    customerId: uuid('customer_id').notNull(),
    username: text('username').notNull(),
    /** Null until the customer has set one (people brought over from Salesforce set it by email). */
    passwordHash: text('password_hash'),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastSignInAt: timestamp('last_sign_in_at', { withTimezone: true }),
  },
  (t) => [
    sameTenant('brss_site_accounts_customer_fk', t, t.customerId, customers),
    uniqueIndex('brss_site_accounts_username').on(t.businessId, t.environment, t.username),
    uniqueIndex('brss_site_accounts_customer').on(t.businessId, t.environment, t.customerId),
  ],
);

export type SiteCodePurpose = 'sign_up' | 'change_email' | 'reset';

/** An emailed code (sign-up, change of email) or password link. Only its hash is kept. */
export const brssSiteCodes = tenantTable(
  'brss_site_codes',
  {
    purpose: text('purpose').$type<SiteCodePurpose>().notNull(),
    email: text('email').notNull(),
    customerId: uuid('customer_id'),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    sameTenant('brss_site_codes_customer_fk', t, t.customerId, customers),
    index('brss_site_codes_email_idx').on(t.businessId, t.environment, t.email, t.createdAt),
    index('brss_site_codes_hash_idx').on(t.businessId, t.environment, t.codeHash),
  ],
);

export const brssSiteSessions = tenantTable(
  'brss_site_sessions',
  {
    accountId: uuid('account_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [sameTenant('brss_site_sessions_account_fk', t, t.accountId, brssSiteAccounts), uniqueIndex('brss_site_sessions_token').on(t.businessId, t.environment, t.tokenHash)],
);

export type SiteCheckoutKind = 'order' | 'extend' | 'ship_home' | 'reschedule' | 'cancel';
export type SiteCheckoutStatus = 'open' | 'done' | 'failed';

/**
 * One thing a customer did on the website that a card pays for: placing an order, extending storage,
 * shipping stored items, a late change. Written down with its orders and charge lines BEFORE the
 * card is charged; finished (or undone) once the processor has answered, at once or by the scheduled
 * sweep. `key` is the form's one-time key, so a double click does it once.
 */
export const brssSiteCheckouts = tenantTable(
  'brss_site_checkouts',
  {
    customerId: uuid('customer_id').notNull(),
    key: text('key').notNull(),
    kind: text('kind').$type<SiteCheckoutKind>().notNull(),
    status: text('status').$type<SiteCheckoutStatus>().notNull().default('open'),
    /** What is charged: the lines of each order, in the order they are charged. */
    charges: jsonb('charges').$type<{ orderId: string; lineIds: string[] }[]>().notNull().default([]),
    /** What to do once it is paid (the new date, the extra months, the address). */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    reason: text('reason'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    sameTenant('brss_site_checkouts_customer_fk', t, t.customerId, customers),
    uniqueIndex('brss_site_checkouts_key').on(t.businessId, t.environment, t.key),
    index('brss_site_checkouts_open_idx').on(t.businessId, t.environment, t.status, t.createdAt),
  ],
);

/** "Questions? Send us an email" on the website's Contact page (a Case in Salesforce). */
export const brssMessages = tenantTable(
  'brss_messages',
  {
    messageNumber: text('message_number').notNull(),
    customerId: uuid('customer_id'),
    name: text('name').notNull(),
    email: text('email').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    status: text('status').$type<'new' | 'answered' | 'closed'>().notNull().default('new'),
    notes: text('notes'),
  },
  (t) => [sameTenant('brss_messages_customer_fk', t, t.customerId, customers), index('brss_messages_status_idx').on(t.businessId, t.environment, t.status, t.createdAt)],
);

// ---- orders sent from the website, waiting for a manager ---------------------------------------

/** "new": waiting for a manager; "accepted": an order was made from it; "turned_down". */
export type WebsiteOrderStatus = 'new' | 'accepted' | 'turned_down';

/** The visit the customer asked for on the website (checked again when the order is made). */
export type WebsiteVisitRequest = {
  type: string;
  day: string;
  timeWindow: string;
  region?: string;
  building?: string;
  room?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  zip?: string;
  estimatedBoxes?: number;
  estimatedNonBoxed?: number;
  notes?: string;
};

/**
 * An order sent in by the website's order form (docs/brss/website-orders.md). Nothing is booked
 * or charged: a manager reads it and makes the order from it, or turns it down. Switched off
 * until the managers approve it.
 */
export const brssWebsiteOrders = tenantTable(
  'brss_website_orders',
  {
    /** The website's own id for the request: sending it twice saves it once. */
    requestKey: text('request_key').notNull(),
    status: text('status').$type<WebsiteOrderStatus>().notNull().default('new'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    netId: text('net_id'),
    classYear: text('class_year'),
    referrer: text('referrer'),
    types: jsonb('types').$type<OrderType[]>().notNull().default([]),
    storageTermMonths: integer('storage_term_months'),
    insuranceExtraCents: integer('insurance_extra_cents'),
    shipHome: jsonb('ship_home').$type<{ name?: string; address1?: string; address2?: string; city?: string; state?: string; zip?: string; phone?: string } | null>(),
    visit: jsonb('visit').$type<WebsiteVisitRequest | null>(),
    supplies: jsonb('supplies').$type<{ name: string; quantity: number }[]>().notNull().default([]),
    notes: text('notes'),
    /** The order made from it. */
    orderId: uuid('order_id'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** Why it was turned down, or what could not be copied onto the order. */
    reviewNote: text('review_note'),
  },
  (t) => [
    sameTenant('brss_website_orders_order_fk', t, t.orderId, brssOrders),
    uniqueIndex('brss_website_orders_request').on(t.businessId, t.environment, t.requestKey),
    index('brss_website_orders_status_idx').on(t.businessId, t.environment, t.status, t.receivedAt),
  ],
);
