/**
 * Fake portal data beside the demo building (../seed.ts): accounts, a saved bank, messages, news and
 * documents. Every table gets at least two rows (the automatic tests archive one and compare it with
 * another). It changes no balance: the payments here are ones that failed.
 *
 * The fuller demo, with people to sign in as, is scripts/portal-demo.ts.
 */
import { PdfDocument } from '@/core/documents/pdf-writer';
import type { Scope } from '@/core/db/scope';
import { saveFile } from '@/core/files/files';
import { seedRecords } from '@/core/sandbox/seeding';
import type { Lease } from '../services/portfolio';
import type { sareLedgerEntries, sareUnits } from '../schema';
import type { Person } from './access';
import {
  announcementEntity, autopayEntity, conversationEntity, documentEntity, emergencyContactEntity, messageEntity, paymentAllocationEntity, paymentMethodEntity, portalAccountEntity, portalCodeEntity, portalSessionEntity,
  payoutEntity, payoutItemEntity, providerEventEntity, renewalOfferEntity, rentPaymentEntity, residentNoticeEntity,
} from './entities';

type Seeded = { people: Person[]; leases: Lease[]; units: (typeof sareUnits.$inferSelect)[]; ledger: (typeof sareLedgerEntries.$inferSelect)[]; propertyId: string };

const DAY = 86_400_000;

/** A one-page PDF with a title and some text, for documents that are clearly samples. */
export function samplePdf(title: string, paragraphs: string[]): Uint8Array {
  const doc = new PdfDocument({ title, author: 'Student Agencies Real Estate' });
  const page = doc.addPage();
  page.text(54, 60, title, { font: 'bold', size: 18 });
  page.text(54, 86, 'Sample document for testing. Not a real agreement.', { size: 9, color: [120, 113, 108] });
  let y = 120;
  for (const paragraph of paragraphs) {
    for (const line of paragraph.split('\n')) {
      page.text(54, y, line, { size: 11 });
      y += 16;
    }
    y += 10;
  }
  return doc.toBytes();
}

export async function seedPortalData(s: Scope, d: Seeded): Promise<void> {
  const now = Date.now();
  const at = (days: number) => new Date(now - days * DAY);
  const residents = [1, 3].map((i) => ({ person: d.people[i], lease: d.leases[i] }));

  const accounts = await seedRecords(s, portalAccountEntity, residents.map(({ person }) => ({ email: person.email!, lastSignInAt: at(2) })));
  await seedRecords(s, portalCodeEntity, accounts.map((a, i) => ({ email: a.email, codeHash: `seed-${i}`, expiresAt: at(2), usedAt: at(2) })));
  await seedRecords(s, portalSessionEntity, accounts.map((a, i) => ({ accountId: a.id, tokenHash: `seed-${i}`, expiresAt: at(1), lastSeenAt: at(2), revokedAt: at(1), device: 'Chrome on Mac' })));
  await seedRecords(s, emergencyContactEntity, residents.map(({ person }, i) => ({ personId: person.id, name: `Example Parent ${i + 1}`, relationship: 'Parent', phone: `607-555-018${i}`, email: `parent${i + 1}@example.com` })));

  const methods = await seedRecords(s, paymentMethodEntity, accounts.map((a, i) => ({ accountId: a.id, kind: 'bank' as const, provider: 'simulator' as const, methodRef: `sim_bank-short_seed-${i}`, label: 'Example Savings Bank', last4: '1111', isDefault: true, authorizedAt: at(40) })));
  const payer = (i: number) => ({ leaseId: residents[i].lease.id, personId: residents[i].person.id, accountId: accounts[i].id, methodId: methods[i].id });
  await seedRecords(s, rentPaymentEntity, [0, 1].map((i) => ({ ...payer(i), number: `R-00000${i + 1}`, methodKind: 'bank' as const, methodLabel: 'Example Savings Bank ••1111', amountCents: 50000, status: 'failed' as const, failureReason: 'Not enough money in the account', provider: 'simulator' as const, providerRef: `sim_pay_seed-${i}`, idempotencyKey: `seed-${i}`, submittedAt: at(35) })));
  await seedRecords(s, autopayEntity, [0, 1].map((i) => ({ ...payer(i), dayOfMonth: 1, status: 'paused' as const, pausedReason: 'Not enough money in the account', authorizedAt: at(40) })));
  await seedRecords(s, providerEventEntity, [0, 1].map((i) => ({ eventId: `sim_evt_seed-${i}`, type: 'simulator.returned', result: 'failed', processedAt: at(33) })));
  const payouts = await seedRecords(s, payoutEntity, [0, 1].map((i) => ({ provider: 'simulator' as const, payoutRef: `sim_po_seed-${i}`, amountCents: 49600, status: 'failed' as const, sentAt: at(35 + i), arrivesOn: at(34 + i).toISOString().slice(0, 10), failureReason: 'Sample: the bank account was closed' })));
  await seedRecords(s, payoutItemEntity, payouts.map((p, i) => ({ payoutId: p.id, itemRef: `sim_txn_seed-${i}`, kind: 'other' as const, grossCents: 50000, feeCents: 400, netCents: 49600, description: 'Sample line' })));
  const paid = d.ledger.filter((e) => e.kind === 'payment').slice(0, 2);
  await seedRecords(s, paymentAllocationEntity, paid.map((p) => {
    const charge = d.ledger.find((e) => e.kind === 'charge' && e.leaseId === p.leaseId && e.day === p.day)!;
    return { paymentEntryId: p.id, chargeEntryId: charge.id, amountCents: charge.amountCents };
  }));

  await seedRecords(s, announcementEntity, [
    { title: 'Office closed for the holidays', body: 'The office is closed December 24 to January 1. For an emergency, call the after-hours line.', kind: 'general', publishedAt: at(3) },
    { title: 'Water off Tuesday morning', body: 'Water will be off from 9 to 11 AM on Tuesday while we replace a valve.', kind: 'maintenance', propertyId: d.propertyId, publishedAt: at(6) },
  ]);
  const conversations = await seedRecords(s, conversationEntity, residents.map(({ person }, i) => ({ personId: person.id, subject: i === 0 ? 'Bike storage' : 'Guest parking', lastMessageAt: at(1), residentReadAt: at(1) })));
  await seedRecords(s, messageEntity, conversations.flatMap((c, i) => [
    { conversationId: c.id, author: 'resident' as const, authorName: `${residents[i].person.firstName} ${residents[i].person.lastName}`, body: i === 0 ? 'Is there somewhere indoors to keep a bike over the winter?' : 'Can my parents park behind the building this weekend?', createdAt: at(2) },
  ]));
  await seedRecords(s, residentNoticeEntity, residents.map(({ person }) => ({ personId: person.id, kind: 'announcement' as const, title: 'Office closed for the holidays', path: 'messages/news', createdAt: at(3) })));

  const policy = await saveFile(s, { filename: 'house-rules.pdf', contentType: 'application/pdf', bytes: samplePdf('House rules', ['Quiet hours are 11 PM to 8 AM.', 'Please keep hallways clear.']), subjectType: documentEntity.key });
  const lease = await saveFile(s, { filename: 'lease.pdf', contentType: 'application/pdf', bytes: samplePdf(`Lease for ${d.units[3].name}`, ['This is a sample lease.']), subjectType: documentEntity.key });
  await seedRecords(s, documentEntity, [
    { title: 'House rules', kind: 'policy', fileId: policy.id, propertyId: d.propertyId },
    { title: `Lease for ${d.units[3].name}`, kind: 'lease', fileId: lease.id, leaseId: d.leases[3].id },
  ]);
  const year = Number(d.leases[3].endDate!.slice(0, 4));
  await seedRecords(s, renewalOfferEntity, [3, 4].map((i) => ({ leaseId: d.leases[i].id, unitId: d.leases[i].unitId, startDate: `${year}-06-01`, endDate: `${year + 1}-05-31`, rentCents: d.leases[i].rentCents + 10000, respondBy: `${year}-02-01` })));
}
