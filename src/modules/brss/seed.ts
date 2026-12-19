/**
 * Fake BRSS data for test mode and the local demo database: a working price list and
 * settings, and a spread of orders in every state, with visits for today so the crew screen
 * has work. Clearly fake people (example.com emails, 555 phones). Dates are relative to today.
 */
import type { Scope } from '@/core/db/scope';
import { activeMembers } from '@/core/people/member-names';
import { customerEntity } from '@/core/records/core-entities';
import { fakePerson, pick, seedRecords, seededRandom } from '@/core/sandbox/seeding';
import { DEMO_PRODUCTS, DEMO_TERMS, DEMO_ZIP_ZONES } from './catalog-defaults';
import { BUILDINGS, TIME_WINDOWS } from './constants';
import {
  appointmentEntity,
  articleEntity,
  cardAttemptEntity,
  cardCustomerEntity,
  cardEventEntity,
  savedCardEntity,
  blockedDateEntity,
  contentEntity,
  customerProfileEntity,
  issueEntity,
  messageEntity,
  moveRequestEntity,
  orderArticleEntity,
  orderEntity,
  orderItemEntity,
  outboxEntity,
  websiteOrderEntity,
  paymentEntity,
  productEntity,
  settingsEntity,
  siteAccountEntity,
  siteCheckoutEntity,
  siteCodeEntity,
  siteSessionEntity,
  storageTermProductEntity,
  truckEntity,
  zipZoneEntity,
  zoneRateEntity,
} from './entities';
import { addDays, addMonths, amountDescription, computeAmounts, dayInZone } from './rules';
import type { AppointmentStatus, AppointmentType, ArticleStatus, OrderStatus, OrderType } from './schema';
import { P } from './permissions';
import { DEFAULT_SETTINGS } from './settings';
import { hashToken, newToken } from './site/crypto';

const cents = (dollars: number) => Math.round(dollars * 100);

export async function seedDemoData(s: Scope): Promise<void> {
  const random = seededRandom(`${s.ctx.business.code}:${s.ctx.environment}`);
  const today = dayInZone(new Date());
  // The crew app shows a crew member only the visits they are on: put the staff on most of
  // today's visits and the next two days' (two of today's are left for nobody, to show that).
  const crewMembers = (await activeMembers(s.ctx, { role: 'business_staff', permission: P.crewUse })).slice(0, 8);
  const crewFor = (index: number, offset: number): string[] =>
    offset >= 0 && offset <= 2 && index !== 1 && index !== 3 ? crewMembers.map((m) => m.userId) : [];

  await seedRecords(s, settingsEntity, Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })));
  const products = await seedRecords(s, productEntity, DEMO_PRODUCTS.map((p) => ({ name: p.name, family: p.family, priceCents: cents(p.price), nonBoxed: !!p.nonBoxed, role: p.role ?? null, description: p.description ?? null })));
  const product = (name: string) => products.find((p) => p.name === name)!;
  await seedRecords(s, storageTermProductEntity, DEMO_TERMS.flatMap((t) => [
    { termMonths: t.months, isOverweight: false, productId: product(t.standard).id },
    { termMonths: t.months, isOverweight: true, productId: product(t.overweight).id },
  ]));
  await seedRecords(s, zipZoneEntity, DEMO_ZIP_ZONES.map((z) => ({ zipLow: z.low, zipHigh: z.high, zone: z.zone })));
  // Fake shipping rates: a base per zone plus so much a pound (the real table is imported).
  await seedRecords(s, zoneRateEntity, [2, 3, 4, 5, 6, 7, 8].flatMap((zone) => Array.from({ length: 150 }, (_, i) => ({ zone, weightLbs: i + 1, shipHomeCents: 900 + zone * 150 + (i + 1) * (40 + zone * 6), shipCornellCents: 800 + zone * 140 + (i + 1) * (38 + zone * 6) }))));
  await seedRecords(s, blockedDateEntity, [
    { startDate: addDays(today, 40), endDate: addDays(today, 40), allDay: true, reason: 'Crew training day' },
    { startDate: addDays(today, 47), endDate: addDays(today, 48), allDay: false, windows: ['5 PM - 7 PM'], buildings: ['Risley', 'Balch'], reason: 'North Campus road closure' },
  ]);
  const trucks = await seedRecords(s, truckEntity, [{ name: 'Truck 1', crew: 'Demo Crew A' }, { name: 'Truck 2', crew: 'Demo Crew B' }, { name: 'Van', crew: null, isActive: false }]);
  await seedRecords(s, contentEntity, [
    { kind: 'faq', title: 'How does storage work?', body: 'We pick up from your room, store over the break and deliver back when you return.', category: 'Storage', sortOrder: 1 },
    { kind: 'faq', title: 'How is insurance handled?', body: 'Every item is covered up to $100. Extra cover is $10 for each extra $100.', category: 'Insurance', sortOrder: 2 },
    { kind: 'about', title: 'About Big Red Shipping & Storage', body: 'A student-run business of Student Agencies.', sortOrder: 1 },
  ]);

  const people = await seedRecords(s, customerEntity, Array.from({ length: 14 }, (_, i) => ({ ...fakePerson(random, i + 1), kind: 'person' as const })));
  const referrers = ['Cornell', 'Facebook', 'Friend Referral', 'Google', 'Returning Customer'];
  await seedRecords(s, customerProfileEntity, people.map((person, i) => ({
    customerId: person.id,
    netId: `demo${100 + i}`,
    classYear: String(2027 + (i % 4)),
    major: pick(random, ['Computer Science', 'Hotel Administration', 'Biology', 'Economics', 'Mechanical Engineering']),
    college: pick(random, ['Engineering', 'A&S', 'CALS', 'Hotel', 'ILR']),
    affiliation: 'Undergrad',
    referrer: referrers[i % referrers.length],
    smsMarketingOptIn: i % 5 === 0,
    smsConsentAt: i % 5 === 0 ? new Date() : null,
    smsConsentSource: i % 5 === 0 ? 'Sign-up page: opted in' : null,
  })));

  type Plan = {
    types: OrderType[];
    status: OrderStatus;
    term?: number;
    /** Days from today the storage started (negative = in the past). */
    effective?: number;
    visits: { type: AppointmentType; status: AppointmentStatus; offset: number; window?: number }[];
    items: { kind: 'box' | 'couch' | 'fridge' | 'other' | 'flat'; weight?: number; located?: boolean; status?: ArticleStatus }[];
    paid: boolean;
    extra?: { name: string; paid: boolean }[];
    zip?: string;
    zone?: number;
    delivered?: number;
    test?: boolean;
    orderLocation?: string;
  };
  const plans: Plan[] = [
    // Today's work for the crew screen.
    { types: ['storage'], status: 'open', term: 4, visits: [{ type: 'pickup', status: 'confirmed', offset: 0, window: 0 }], items: [], paid: false },
    { types: ['storage'], status: 'open', term: 4, visits: [{ type: 'pickup', status: 'unconfirmed', offset: 0, window: 1 }], items: [], paid: false },
    { types: ['storage'], status: 'activated', term: 4, effective: -120, visits: [{ type: 'pickup', status: 'completed', offset: -120 }, { type: 'delivery', status: 'confirmed', offset: 0, window: 2 }], items: [{ kind: 'box', weight: 32, located: true }, { kind: 'box', weight: 41, located: true }, { kind: 'fridge', located: true }], paid: true, orderLocation: 'M-C-12' },
    { types: ['storage'], status: 'activated', term: 4, effective: -118, visits: [{ type: 'pickup', status: 'completed', offset: -118 }, { type: 'delivery', status: 'unconfirmed', offset: 0, window: 3 }], items: [{ kind: 'box', weight: 28, located: true }, { kind: 'couch', located: false }], paid: true },
    { types: ['ship_to_home'], status: 'open', zip: '94110', zone: 8, visits: [{ type: 'pickup', status: 'confirmed', offset: 0, window: 2 }], items: [], paid: false },
    // This week and later.
    { types: ['storage'], status: 'open', term: 4, visits: [{ type: 'pickup', status: 'unconfirmed', offset: 2, window: 0 }], items: [], paid: false },
    { types: ['storage', 'packing'], status: 'open', term: 6, visits: [{ type: 'pickup', status: 'confirmed', offset: 3, window: 1 }], items: [], paid: false },
    { types: ['supplies'], status: 'open', visits: [{ type: 'supplies', status: 'confirmed', offset: 1, window: 0 }], items: [], paid: false, extra: [{ name: 'Large Box (Supplies)', paid: false }, { name: '* Supplies Delivery', paid: false }] },
    // In storage.
    { types: ['storage'], status: 'activated', term: 4, effective: -60, visits: [{ type: 'pickup', status: 'completed', offset: -60 }], items: [{ kind: 'box', weight: 35, located: true }, { kind: 'box', weight: 72, located: true }, { kind: 'other', located: true }], paid: true },
    { types: ['storage'], status: 'activated', term: 4, effective: -30, visits: [{ type: 'pickup', status: 'completed', offset: -30 }], items: [{ kind: 'box', weight: 22, located: false }, { kind: 'flat', located: false }], paid: false, extra: [{ name: 'Oversize/Overweight Charge', paid: false }] },
    { types: ['storage'], status: 'activated', term: 2, effective: -75, visits: [{ type: 'pickup', status: 'completed', offset: -75 }], items: [{ kind: 'box', weight: 30, located: true }], paid: true },
    // Finished and cancelled.
    { types: ['storage'], status: 'closed', term: 4, effective: -300, delivered: -170, visits: [{ type: 'pickup', status: 'completed', offset: -300 }, { type: 'delivery', status: 'completed', offset: -170 }], items: [{ kind: 'box', weight: 30, status: 'delivered' }, { kind: 'couch', status: 'delivered' }], paid: true },
    { types: ['ship_to_home'], status: 'closed', zip: '10011', zone: 2, visits: [{ type: 'pickup', status: 'completed', offset: -200 }], items: [{ kind: 'box', weight: 40, status: 'shipped' }], paid: true },
    { types: ['storage'], status: 'cancelled', term: 4, visits: [{ type: 'pickup', status: 'cancelled', offset: -20 }], items: [], paid: false },
    { types: ['storage'], status: 'open', term: 4, visits: [{ type: 'pickup', status: 'no_show', offset: -3 }], items: [], paid: false, extra: [{ name: 'Missed Appt/Late Cancellation (<48 hrs)', paid: false }] },
    { types: ['storage'], status: 'open', term: 4, visits: [{ type: 'pickup', status: 'unconfirmed', offset: 5, window: 2 }], items: [], paid: false, test: true },
  ];

  let articleSeq = 1;
  let appointmentSeq = 1;
  const allBuildings = [...BUILDINGS['North Campus'], ...BUILDINGS['West Campus']];
  for (const [index, plan] of plans.entries()) {
    const person = people[index % people.length];
    const effective = plan.effective != null ? addDays(today, plan.effective) : null;
    // Prices first, so the order is stored with the totals the services would have left on it.
    const units = [...plan.items.map((item) => ({ unit: unitFor(item), paid: plan.paid })), ...(plan.extra ?? []).map((extra) => ({ unit: product(extra.name).priceCents * (extra.name.startsWith('Large Box') ? 4 : 1), paid: extra.paid }))];
    const subtotal = units.reduce((sum, u) => sum + u.unit, 0);
    const paidSubtotal = units.filter((u) => u.paid).reduce((sum, u) => sum + u.unit, 0);
    const tip = paidSubtotal > 0 ? Math.round(paidSubtotal * 0.12) : 0;
    const paidAmounts = computeAmounts({ subtotalCents: paidSubtotal, taxPercent: DEFAULT_SETTINGS.taxPercent, tipCents: tip });
    const tax = computeAmounts({ subtotalCents: subtotal, taxPercent: DEFAULT_SETTINGS.taxPercent }).taxCents;
    function unitFor(item: Plan['items'][number]): number {
      const term = plan.term ?? 4;
      if (item.kind === 'box') {
        const billable = Math.max(item.weight ?? 30, 38);
        if (!plan.types.includes('storage')) return 900 + (plan.zone ?? 2) * 150 + billable * (40 + (plan.zone ?? 2) * 6);
        return product(DEMO_TERMS.filter((t) => t.months <= term).pop()![billable >= 70 ? 'overweight' : 'standard']).priceCents * billable;
      }
      if (item.kind === 'other') return 4000;
      return product(item.kind === 'couch' ? 'Couch' : item.kind === 'fridge' ? 'Mini Fridge' : 'Big Red Box').priceCents * term;
    }
    const [order] = await seedRecords(s, orderEntity, [{
      subtotalCents: subtotal,
      taxCents: tax,
      tipCents: tip,
      totalCents: subtotal + tax + tip,
      paidCents: paidSubtotal > 0 ? paidAmounts.totalCents : 0,
      unpaidItems: units.filter((u) => !u.paid).length,
      orderNumber: String(90000001 + index).padStart(8, '0'),
      customerId: person.id,
      types: plan.types,
      status: plan.status,
      orderDate: addDays(today, Math.min(plan.visits[0]?.offset ?? 0, 0) - 10),
      storageTermMonths: plan.term ?? null,
      storageEffectiveDate: effective,
      storageExpirationDate: effective && plan.term ? addMonths(effective, plan.term) : null,
      orderLocation: plan.orderLocation ?? null,
      warehouseNotes: plan.items.some((item) => item.located) ? 'Mecklenburg' : null,
      deliveredOn: plan.delivered != null ? addDays(today, plan.delivered) : null,
      isTest: !!plan.test,
      campusCategory: 'On-Campus',
      netId: `demo${100 + (index % people.length)}`,
      shipHomeZip: plan.zip ?? null,
      shipHomeZone: plan.zone ?? null,
      shipHomeCity: plan.zip ? 'Demo City' : null,
      notes: plan.test ? 'SIM-TEST demo order' : null,
    }]);
    const building = allBuildings[index % allBuildings.length];
    const visits = await seedRecords(s, appointmentEntity, plan.visits.map((visit) => ({
      appointmentNumber: `AP-${String(appointmentSeq++).padStart(6, '0')}`,
      orderId: order.id,
      customerId: person.id,
      type: visit.type,
      status: visit.status,
      day: addDays(today, visit.offset),
      timeWindow: TIME_WINDOWS[visit.window ?? index % TIME_WINDOWS.length],
      region: BUILDINGS['North Campus'].includes(building) ? 'North Campus' : 'West Campus',
      building,
      room: String(100 + index * 7),
      contactName: `${person.firstName} ${person.lastName}`,
      contactEmail: person.email,
      contactPhone: person.phone,
      netId: order.netId,
      estimatedBoxes: 3 + (index % 5),
      estimatedNonBoxed: index % 3,
      notes: `Booked online: ${3 + (index % 5)} boxes, ${index % 3} non-boxed ${index % 3 === 1 ? 'item' : 'items'}.`,
      truckId: trucks[index % 2].id,
      elevator: index % 2 === 0,
      lockedAt: ['completed', 'cancelled', 'no_show'].includes(visit.status) ? new Date() : null,
      completedAt: visit.status === 'completed' ? new Date() : null,
      packingAnswer: visit.status === 'completed' && visit.type === 'pickup' ? ('no' as const) : null,
      lastReminderSentAt: visit.offset >= 0 && visit.offset <= 1 ? new Date(Date.now() - 86400000) : null,
      lastReminderType: visit.offset >= 0 && visit.offset <= 1 ? 'Email: tomorrow' : null,
      crewUserIds: crewFor(index, visit.offset),
    })));
    const lines: { productId: string; articleId: string | null; description: string; unit: number; kind: 'storage' | 'ship_home' | 'manual' | 'supplies' | 'supplies_delivery' | 'no_show'; paid: boolean }[] = [];
    for (const item of plan.items) {
      const number = `A-${String(900000 + articleSeq++).padStart(6, '0')}`;
      const term = plan.term ?? 4;
      const base = { articleNumber: number, customerId: person.id, status: item.status ?? (item.located ? ('stored' as const) : ('in_warehouse' as const)), warehouse: item.located ? 'Mecklenburg' : null, section: item.located ? (item.kind === 'box' ? 'Boxes' : 'Furniture') : null, row: item.located ? 'ABCDEFG'[articleSeq % 7] : null, pallet: item.located ? String(articleSeq % 40) : null };
      if (item.kind === 'box') {
        const weight = item.weight ?? 30;
        const [article] = await seedRecords(s, articleEntity, [{ ...base, type: 'standard_box', description: 'Box', weightLbs: weight, lengthIn: 18, widthIn: 18, heightIn: 16, billableWeight: Math.max(weight, 38) }]);
        if (plan.types.includes('storage')) {
          const termProduct = product(DEMO_TERMS.filter((t) => t.months <= term).pop()![Math.max(weight, 38) >= 70 ? 'overweight' : 'standard']);
          lines.push({ productId: termProduct.id, articleId: article.id, description: `${number}: ${termProduct.name} (${Math.max(weight, 38)} lb)`, unit: unitFor(item), kind: 'storage', paid: plan.paid });
        } else lines.push({ productId: product('Ship to Home (per box)').id, articleId: article.id, description: `${number}: Ship to Home, zone ${plan.zone}, ${Math.max(weight, 38)} lb`, unit: unitFor(item), kind: 'ship_home', paid: plan.paid });
        await seedRecords(s, orderArticleEntity, [{ orderId: order.id, articleId: article.id }]);
      } else {
        const name = item.kind === 'couch' ? 'Couch' : item.kind === 'fridge' ? 'Mini Fridge' : item.kind === 'flat' ? 'Big Red Box' : 'Other';
        const p = product(name);
        const [article] = await seedRecords(s, articleEntity, [{ ...base, type: item.kind === 'flat' ? 'flat_rate_box' : 'non_boxed', productId: p.id, description: item.kind === 'other' ? 'Standing lamp and shade' : name, otherStoragePriceCents: item.kind === 'other' ? 4000 : null, weightLbs: 0, billableWeight: 0 }]);
        lines.push({ productId: p.id, articleId: article.id, description: `${number}: ${name}`, unit: unitFor(item), kind: 'storage', paid: plan.paid });
        await seedRecords(s, orderArticleEntity, [{ orderId: order.id, articleId: article.id }]);
      }
    }
    for (const extra of plan.extra ?? []) {
      const p = product(extra.name);
      lines.push({ productId: p.id, articleId: null, description: p.name.replace(/^\*\s*/, ''), unit: p.priceCents * (extra.name.startsWith('Large Box') ? 4 : 1), kind: extra.name.includes('Supplies Delivery') ? 'supplies_delivery' : p.family === 'Supplies' ? 'supplies' : extra.name.startsWith('Missed') ? 'no_show' : 'manual', paid: extra.paid });
    }
    if (lines.length > 0)
      await seedRecords(s, orderItemEntity, lines.map((line) => ({ orderId: order.id, productId: line.productId, articleId: line.articleId, description: line.description, unitPriceCents: line.unit, quantityHundredths: 100, totalCents: line.unit, status: line.paid ? ('paid' as const) : ('new' as const), kind: line.kind, automatic: line.kind !== 'manual', serviceDate: addDays(today, plan.visits[0]?.offset ?? 0), appointmentId: visits[0]?.id ?? null })));
    if (paidSubtotal > 0)
      await seedRecords(s, paymentEntity, [{ orderId: order.id, customerId: person.id, appointmentId: visits[0]?.id ?? null, amountCents: paidAmounts.totalCents, kind: 'charge', method: index % 3 === 0 ? 'cash' : 'card', cardBrand: index % 3 === 0 ? null : 'Visa', cardLast4: index % 3 === 0 ? null : '4242', amountDescription: amountDescription(paidAmounts), subtotalCents: paidAmounts.subtotalCents, discountCents: 0, taxCents: paidAmounts.taxCents, tipCents: tip, paidAt: new Date(Date.parse(`${addDays(today, plan.visits[0]?.offset ?? 0)}T16:00:00Z`)) }]);
    else if (index < 2)
      // A $1 card check from booking in the old system: never money.
      await seedRecords(s, paymentEntity, [{ orderId: order.id, customerId: person.id, amountCents: 100, kind: 'authorize', method: 'card', cardBrand: 'Visa', cardLast4: '1111' }]);
    await seedRecords(s, outboxEntity, [{ channel: 'email', template: 'Appointment booked', toAddress: person.email ?? '', subject: `We received your ${plan.visits[0].type} request`, body: `Hi ${person.firstName},\n\nWe have your ${plan.visits[0].type} request for order ${order.orderNumber}.\n\nBig Red Shipping & Storage`, orderId: order.id, appointmentId: visits[0]?.id ?? null, status: 'logged' }]);
  }

  // Two customers with a card saved through the simulator (pretend cards: card payments run in
  // Test mode only, and the simulator charges nothing real).
  for (const [i, person] of people.slice(0, 2).entries()) {
    const ref = `sim_${s.ctx.environment}_demo_${i + 1}`;
    await seedRecords(s, cardCustomerEntity, [{ customerId: person.id, provider: 'simulator', customerRef: `sim_cus_${ref}` }]);
    const [card] = await seedRecords(s, savedCardEntity, [{ customerId: person.id, provider: 'simulator', methodRef: `sim_pm_${ref}`, brand: i === 0 ? 'Visa' : 'Mastercard', last4: i === 0 ? '4242' : '4444', expMonth: 12, expYear: 2030 }]);
    await seedRecords(s, cardAttemptEntity, [{ purpose: 'save_card', status: 'succeeded', provider: 'simulator', customerId: person.id, savedCardId: card.id, saveCard: true, checkoutRef: `sim_cs_setup_${ref}`, idempotencyKey: `save:demo-${i + 1}`, submittedAt: new Date(), settledAt: new Date() }]);
    await seedRecords(s, cardEventEntity, [{ eventId: `evt_${ref}`, type: 'checkout.session.completed', result: 'succeeded', processedAt: new Date() }]);
    // A card page the customer closed without paying.
    await seedRecords(s, cardAttemptEntity, [{ purpose: 'save_card', status: 'cancelled', provider: 'simulator', customerId: person.id, idempotencyKey: `save:demo-closed-${i + 1}`, failureReason: 'The customer closed Stripe’s page.', submittedAt: new Date(), settledAt: new Date() }]);
  }

  await seedRecords(s, moveRequestEntity, [
    { requestNumber: 'MR-000001', contactName: `${people[0].firstName} ${people[0].lastName}`, contactEmail: people[0].email, contactPhone: people[0].phone, fromBuilding: 'Risley', toBuilding: 'Alice H. Cook House', moveDate: addDays(today, 9), whatIsMoving: '6 boxes, a mini fridge and a desk chair', status: 'new' },
    { requestNumber: 'MR-000002', contactName: `${people[1].firstName} ${people[1].lastName}`, contactEmail: people[1].email, contactPhone: people[1].phone, fromBuilding: 'Balch', toBuilding: 'Cascadilla Hall', moveDate: addDays(today, 15), whatIsMoving: 'Whole room', quoteCents: 18000, status: 'quoted' },
    { requestNumber: 'MR-000003', contactName: `${people[2].firstName} ${people[2].lastName}`, fromBuilding: 'Donlon', toBuilding: 'Hans Bethe', moveDate: addDays(today, -12), whatIsMoving: '10 boxes', quoteCents: 12000, status: 'done' },
  ]);
  // Two customers with a login on the website. No password is set (this code is public): "Forgot your
  // password?" emails a link, which Test mode keeps readable on the Emails page.
  for (const [i, person] of people.slice(0, 2).entries()) {
    const hourAgo = new Date(Date.now() - 3_600_000);
    const [account] = await seedRecords(s, siteAccountEntity, [{ customerId: person.id, username: (person.email ?? `demo${i}@example.com`).toLowerCase(), lastSignInAt: hourAgo }]);
    await seedRecords(s, siteSessionEntity, [{ accountId: account.id, tokenHash: hashToken(newToken()), expiresAt: hourAgo, lastSeenAt: hourAgo, revokedAt: hourAgo }]);
    await seedRecords(s, siteCodeEntity, [{ purpose: 'reset', email: account.username, customerId: person.id, codeHash: hashToken(newToken()), expiresAt: hourAgo, usedAt: hourAgo }]);
    await seedRecords(s, siteCheckoutEntity, [{ customerId: person.id, key: `demo-checkout-${s.ctx.environment}-${i + 1}`, kind: 'order', status: 'failed', charges: [], payload: { orderIds: [] }, reason: 'The card was declined.', finishedAt: hourAgo }]);
  }
  await seedRecords(s, messageEntity, [
    { messageNumber: 'WM-000001', customerId: people[3].id, name: `${people[3].firstName} ${people[3].lastName}`, email: people[3].email ?? 'demo3@example.com', subject: 'Storing a bike', body: 'Hi, can you store my bike over the summer, and does it need a box?', status: 'new' },
    { messageNumber: 'WM-000002', customerId: people[4].id, name: `${people[4].firstName} ${people[4].lastName}`, email: people[4].email ?? 'demo4@example.com', subject: 'Receipt for last fall', body: 'Could you send me a copy of my receipt, please?', status: 'answered', notes: 'Sent the receipt by email.' },
  ]);
  await seedRecords(s, issueEntity, [
    { issueNumber: 'IS-000001', area: 'Warehouse', message: 'Pallet C-12 label is torn: re-label before the next delivery run.', resolved: false },
    { issueNumber: 'IS-000002', area: 'Crew visit', message: 'Customer was not home for a pickup window; rebooked by phone.', resolved: true },
  ]);
  // Two orders "sent from the website", to try the review screen (the form itself stays off).
  const visitFor = (offset: number, building: string) => ({ type: 'pickup', day: addDays(today, offset), timeWindow: '11 AM - 1 PM', region: 'North Campus', building, room: '214', estimatedBoxes: 8, estimatedNonBoxed: 1 });
  await seedRecords(s, websiteOrderEntity, [
    { requestKey: 'demo-website-order-1', status: 'new', firstName: 'Riley', lastName: 'Webform', email: 'riley.webform@example.com', phone: '607-555-0142', netId: 'rw123', classYear: '2028', referrer: 'Friend', types: ['storage'], storageTermMonths: 4, visit: visitFor(12, 'Risley'), supplies: [], notes: 'Can you come after 11?' },
    { requestKey: 'demo-website-order-2', status: 'turned_down', firstName: 'Casey', lastName: 'Webform', email: 'casey.webform@example.com', types: ['storage'], storageTermMonths: 4, visit: visitFor(14, 'Balch'), supplies: [], reviewedBy: 'Demo manager', reviewedAt: new Date(), reviewNote: 'Sent twice: the same order came in by phone.' },
  ]);
}
