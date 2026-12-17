/**
 * Fake data for test mode (the sandbox) and the local demo database: a few weeks of dedication
 * orders at every step, a handful of ads, a book half laid out, and two years of small sales.
 * Dates are counted from today, so Today and the Calendar always have something on them. Never real
 * names, emails or phone numbers. Every table gets at least two rows (the automatic tests archive
 * one and compare it with another).
 */
import type { Scope } from '@/core/db/scope';
import { customerEntity } from '@/core/records/core-entities';
import { fakePerson, seedRecords, seededRandom } from '@/core/sandbox/seeding';
import { adEntity, deadlineEntity, dedicationEntity, formResponseEntity, importEntity, noteEntity, orderEntity, pageEntity, sectionEntity } from './entities';
import { addDays, localDay, productKind, yearEarlier } from './rules';
import type { AdStage, DedicationStage, PageSize, PageStatus } from './schema';
import type { OrderLine } from './types';

const PRICES: Record<PageSize, number> = { quarter: 30000, half: 50000, full: 95000 };
const SIZE_WORD: Record<PageSize, string> = { quarter: 'Quarter Page', half: 'Half Page', full: 'Full Page' };
const FORM_MESSAGES = ['Congratulations! We are so proud of everything you did in Ithaca.', 'Four years, one hill, and a thousand memories. We love you.', 'From your first day at Example Hall to this one: well done.'];

type SeedDedication = { paidDaysAgo: number; size: PageSize; help: boolean; stage: DedicationStage; assignee?: string; dueIn?: number; hoodie?: boolean; placedPage?: string };
// prettier-ignore
const DEDICATIONS: SeedDedication[] = [
  { paidDaysAgo: 1, size: 'full', help: true, stage: 'paid', hoodie: true },
  { paidDaysAgo: 2, size: 'quarter', help: false, stage: 'paid' },
  { paidDaysAgo: 4, size: 'half', help: false, stage: 'form_submitted' },
  { paidDaysAgo: 12, size: 'half', help: true, stage: 'paid' },
  { paidDaysAgo: 20, size: 'quarter', help: false, stage: 'form_submitted', assignee: 'Example Designer', dueIn: 3 },
  { paidDaysAgo: 24, size: 'full', help: true, stage: 'in_design', assignee: 'Example Designer', dueIn: -2 },
  { paidDaysAgo: 30, size: 'half', help: false, stage: 'proof_sent', assignee: 'Example Editor', dueIn: 5 },
  { paidDaysAgo: 35, size: 'quarter', help: true, stage: 'approved', assignee: 'Example Editor', dueIn: 9 },
  { paidDaysAgo: 41, size: 'full', help: false, stage: 'placed', assignee: 'Example Designer', placedPage: '214' },
];
const ADS: { name: string; pack: string; cents: number; stage: AdStage; paidDaysAgo: number; dueIn?: number }[] = [
  { name: 'Example Coffee', pack: 'Campus Starter', cents: 35000, stage: 'paid', paidDaysAgo: 6, dueIn: 4 },
  { name: 'Example Books', pack: 'Big Red Growth', cents: 75000, stage: 'files_received', paidDaysAgo: 15, dueIn: 12 },
  { name: 'Example Bank', pack: 'Cornell Premium Partner', cents: 140000, stage: 'placed', paidDaysAgo: 40 },
];
// prettier-ignore
const BOOK: { name: string; pages: { title: string; number: string; status: PageStatus; need?: number; have?: number; content?: string; assignee?: string; dueIn?: number }[] }[] = [
  { name: 'Opening', pages: [
    { title: 'Title page', number: '1', status: 'done', assignee: 'Example Editor' },
    { title: 'Letter from the editor', number: '2–3', status: 'in_design', content: 'Final text', assignee: 'Example Editor', dueIn: 2 },
  ] },
  { name: 'Student life', pages: [
    { title: 'Move-in day', number: '12–13', status: 'proof', need: 8, have: 8, assignee: 'Example Designer', dueIn: 6 },
    { title: 'First snow', number: '14', status: 'collecting', need: 6, have: 2, assignee: 'Example Designer', dueIn: -1 },
    { title: 'A day on the hill', number: '15', status: 'not_started', need: 10, content: 'Captions', dueIn: 20 },
  ] },
  { name: 'Athletics', pages: [
    { title: 'Season in review', number: '80–81', status: 'not_started', need: 12, dueIn: 25 },
    { title: 'Hockey', number: '82', status: 'collecting', need: 5, have: 3, content: 'Quote from a player', dueIn: 14 },
  ] },
  // Nothing in these yet (the automatic tests also archive an empty section).
  { name: 'Organizations', pages: [] },
  { name: 'Closing', pages: [] },
];

const line = (title: string, variant: string | null, netCents: number, quantity = 1): OrderLine => ({ kind: productKind(title), title, variant, netCents, quantity, productId: null });

export async function seedDemoData(s: Scope): Promise<void> {
  const random = seededRandom(`${s.ctx.business.code}:${s.ctx.environment}`);
  const today = localDay(new Date(), s.ctx.business.timeZone);
  const at = (day: string) => new Date(`${day}T16:00:00Z`);

  // The console's shared Customers list expects a few fake people in every business.
  await seedRecords(s, customerEntity, Array.from({ length: 5 }, (_, i) => ({ ...fakePerson(random, 101 + i), kind: 'person' as const })));

  const buyers = [...DEDICATIONS, ...ADS].map((_, i) => fakePerson(random, i + 1));
  const name = (i: number) => `${buyers[i].firstName} ${buyers[i].lastName}`;
  const dedicationDays = DEDICATIONS.map((d) => addDays(today, -d.paidDaysAgo));
  const orders = await seedRecords(s, orderEntity, [
    ...DEDICATIONS.map((d, i) => {
      const lines = [line('Cornellian Yearbook Dedications', `${SIZE_WORD[d.size]} / ${d.help ? 'Yes' : 'No'}`, PRICES[d.size]), ...(d.hoodie ? [line('Cornellian Hoodie', 'M', 0)] : [])];
      return { orderNumber: String(2001 + i), placedAt: at(dedicationDays[i]), totalCents: PRICES[d.size], lines };
    }),
    ...ADS.map((a, i) => ({ orderNumber: String(2101 + i), placedAt: at(addDays(today, -a.paidDaysAgo)), totalCents: a.cents, lines: [line('Cornell Freshman Register Advertisements', a.pack, a.cents)] })),
    // Books and merch, this year and the same days last year.
    ...Array.from({ length: 8 }, (_, i) => ({ orderNumber: String(2201 + i), placedAt: at(addDays(today, -3 * (i + 1))), totalCents: 16000, lines: [line('2027 Cornellian Yearbook', 'Standard', 16000)] })),
    ...Array.from({ length: 5 }, (_, i) => ({ orderNumber: String(1201 + i), placedAt: at(addDays(yearEarlier(today), -3 * (i + 1))), totalCents: 15000, lines: [line('2026 Cornellian Yearbook', 'Standard', 15000)] })),
    { orderNumber: '2301', placedAt: at(addDays(today, -9)), totalCents: 9000, refundedCents: 4500, financialStatus: 'partially_refunded', lines: [line('The Cornellian Tote', null, 9000, 3)] },
  ]);

  const dedications = await seedRecords(s, dedicationEntity, DEDICATIONS.map((d, i) => {
    const submitted = d.stage !== 'paid';
    const submittedOn = submitted ? addDays(dedicationDays[i], 2) : null;
    return {
      orderNumber: orders[i].orderNumber, orderId: orders[i].id, paidOn: dedicationDays[i], buyerName: name(i), buyerEmail: buyers[i].email, product: 'Cornellian Yearbook Dedications', size: d.size, designHelp: d.help,
      withHoodie: d.hoodie ?? false, emailSent: true, emailSentOn: dedicationDays[i], sheetSaysSubmitted: submitted, formSubmitted: submitted, formSubmittedOn: submittedOn, stage: d.stage,
      assignee: d.assignee ?? null, dueOn: d.dueIn === undefined ? null : addDays(today, d.dueIn), placedPage: d.placedPage ?? null,
    };
  }));

  const answers = (i: number, orderNumber: string) => [
    { answer: orderNumber, question: 'Order Number' },
    { answer: buyers[i].email, question: 'Parent/Guardian Email' },
    { answer: FORM_MESSAGES[i % FORM_MESSAGES.length], question: 'Dedication text' },
    { answer: `https://drive.google.com/open?id=example-photo-${i + 1}`, question: 'Photos' },
  ];
  const withForm = dedications.map((d, i) => ({ d, i })).filter(({ d }) => d.formSubmitted);
  await seedRecords(s, formResponseEntity, [
    ...withForm.map(({ d, i }) => ({ responseKey: `example-${i + 1}`, submittedAt: at(d.formSubmittedOn!), orderNumberTyped: d.orderNumber, orderNumber: d.orderNumber, email: buyers[i].email, answers: answers(i, d.orderNumber), dedicationId: d.id, matchedBy: 'order' as const })),
    // One buyer typed the wrong number: something to match by hand.
    { responseKey: 'example-unmatched', submittedAt: at(addDays(today, -1)), orderNumberTyped: '20O4', orderNumber: '20O4', email: 'someone.else@example.com', answers: answers(3, '20O4') },
  ]);

  const firstAd = DEDICATIONS.length;
  const ads = await seedRecords(s, adEntity, ADS.map((a, i) => ({
    orderNumber: orders[firstAd + i].orderNumber, orderId: orders[firstAd + i].id, paidOn: addDays(today, -a.paidDaysAgo), buyerName: name(firstAd + i), buyerEmail: buyers[firstAd + i].email, packageName: a.pack, advertiser: a.name, stage: a.stage,
    dueOn: a.dueIn === undefined ? null : addDays(today, a.dueIn), fileLink: a.stage === 'paid' ? null : 'https://drive.google.com/open?id=example-ad', placedPage: a.stage === 'placed' ? '18' : null,
  })));

  const sections = await seedRecords(s, sectionEntity, BOOK.map((b, i) => ({ name: b.name, position: i + 1, editor: i === 0 ? 'Example Editor' : null, dueOn: addDays(today, 15 + i * 10) })));
  const pages = await seedRecords(s, pageEntity, BOOK.flatMap((b, i) => b.pages.map((p, n) => ({
    sectionId: sections[i].id, title: p.title, pageNumber: p.number, position: n + 1, status: p.status, assignee: p.assignee ?? null, dueOn: p.dueIn === undefined ? null : addDays(today, p.dueIn), photosNeeded: p.need ?? 0, photosReceived: p.have ?? 0, contentNeeded: p.content ?? null,
  }))));

  await seedRecords(s, deadlineEntity, [
    { title: 'First 40 pages to the printer', dueOn: addDays(today, 5), area: 'production' },
    { title: 'Ask for senior portraits', dueOn: addDays(today, -3), area: 'production', assignee: 'Example Editor' },
    { title: 'Register ad artwork due', dueOn: addDays(today, 10), area: 'ads' },
    { title: 'Plan the cover', dueOn: addDays(today, -8), area: 'general', doneOn: addDays(today, -9) },
  ]);
  await seedRecords(s, noteEntity, [
    { dedicationId: dedications[5].id, body: 'Family would like the baby photo next to the graduation photo.', authorName: 'Example Designer' },
    { adId: ads[0].id, body: 'Said the artwork is coming on Friday.', authorName: 'Example Editor' },
    { pageId: pages[3].id, body: 'Two photographers are out this week.', authorName: 'Example Editor' },
  ]);
  await seedRecords(s, importEntity, [
    { kind: 'sheet', byName: 'Example Manager', rowsRead: DEDICATIONS.length, created: DEDICATIONS.length },
    { kind: 'form', byName: 'Example Manager', rowsRead: withForm.length + 1, created: withForm.length + 1, problems: [{ row: withForm.length + 2, message: 'Order number “20O4” matches no dedication. Match it by hand.' }] },
  ]);
}
