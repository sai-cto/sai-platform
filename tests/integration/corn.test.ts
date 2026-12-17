/**
 * The Cornellian (src/modules/corn): bringing in the sheet, the form's answers and Shopify orders;
 * the steps of dedications, ads and pages; who may do what. Made-up people only.
 */
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { withScope } from '@/core/db/scope';
import { archiveRecord, purgeRecord } from '@/core/records/records';
import { listAccessibleBusinesses, type BusinessContext } from '@/core/tenancy/context';
import { cornModule } from '@/modules/corn/manifest';
import { dedicationEntity } from '@/modules/corn/entities';
import { P } from '@/modules/corn/permissions';
import { cornAds, cornDedications, cornFormResponses, cornImports, cornOrders, cornPages } from '@/modules/corn/schema';
import { addAd, adCounts, advanceAd, updateAd } from '@/modules/corn/services/ads';
import { addDeadline, datedItems, setDeadlineDone } from '@/modules/corn/services/calendar';
import { advanceDedication, dedicationCounts, getDedication, listDedications, markBuyerContacted, matchByHand, placeDedication, takeDedication, unmatchedResponses, unmatchResponse, updateDedication } from '@/modules/corn/services/dedications';
import { importText } from '@/modules/corn/services/imports';
import { addNote } from '@/modules/corn/services/notes';
import { addPages, addSection, addStarterSections, advancePage, listPages, listSections, removePage, removeSection, updatePage } from '@/modules/corn/services/production';
import { loadSales } from '@/modules/corn/services/sales';
import { searchCorn } from '@/modules/corn/services/search';
import { syncShopifyInScope, syncShopifyNow } from '@/modules/corn/services/shopify';
import { loadToday } from '@/modules/corn/services/today';
import { activityLog } from '@/core/db/schema';
import { ctxFor, systemContext, userId, USERS } from './helpers';

let manager: BusinessContext;
let editor: BusinessContext;

const SHEET_HEAD = 'Order #,Paid date,Buyer name,Buyer email,Product,Size,Design help,Email sent,Form submitted,Reminder sent';
const FORM_HEAD = 'Timestamp,Order Number,Parent/Guardian Email,Dedication text,Photos';
const sheet = (...rows: string[]) => [SHEET_HEAD, ...rows].join('\n');
const form = (...rows: string[]) => [FORM_HEAD, ...rows].join('\n');

const byOrder = (orderNumber: string) => withScope(manager, P.dedicationsRead, (s) => s.db.select().from(cornDedications).where(and(s.where(cornDedications, 'include'), eq(cornDedications.orderNumber, orderNumber))).orderBy(cornDedications.ordinal));

beforeAll(async () => {
  [manager, editor] = [await ctxFor(USERS.cornAdmin, 'corn'), await ctxFor(USERS.cornStaff, 'corn')];
});

describe('bringing in the Dedication Orders sheet', () => {
  const rows = ['#7001,11/13/2026,Ana Example,ana@example.com,Cornellian Yearbook Dedications,Half Page,Yes,11/13/2026,,11/30/2026', '#7002,11/14/2026,Ben Example,ben@example.com,Cornellian Yearbook Dedications,Full Page,No,11/14/2026,11/16/2026,'];

  test('each row is a dedication, with its status from the sheet', async () => {
    const result = await importText(manager, 'sheet', sheet(...rows));
    expect(result).toMatchObject({ rowsRead: 2, created: 2, updated: 0, unchanged: 0, problems: [] });
    expect((await byOrder('7001'))[0]).toMatchObject({ stage: 'paid', formSubmitted: false, size: 'half', designHelp: true, reminderSentOn: '2026-11-30' });
    expect((await byOrder('7002'))[0]).toMatchObject({ stage: 'form_submitted', formSubmitted: true, formSubmittedOn: '2026-11-16' });
  });

  test('the same sheet again changes nothing', async () => {
    expect(await importText(manager, 'sheet', sheet(...rows))).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
  });

  test('a changed sheet never touches people’s work', async () => {
    const [d] = await byOrder('7002');
    await updateDedication(manager, d.id, { stage: 'proof_sent', assignee: manager.actor.name, dueOn: '2027-01-15', placedPage: '' });
    const result = await importText(manager, 'sheet', sheet(rows[0], '#7002,11/14/2026,Benjamin Example,ben@example.com,Cornellian Yearbook Dedications,Full Page,No,11/14/2026,11/16/2026,'));
    expect(result).toMatchObject({ updated: 1, unchanged: 1 });
    expect((await byOrder('7002'))[0]).toMatchObject({ buyerName: 'Benjamin Example', stage: 'proof_sent', assignee: manager.actor.name, dueOn: '2027-01-15' });
  });

  test('two dedications on one order are two rows, however the sheet is sorted', async () => {
    const quarter = '7003,11/15/2026,Cy Example,cy@example.com,Dedication,Quarter Page,No,,,';
    const full = '7003,11/15/2026,Cy Example,cy@example.com,Dedication,Full Page,No,,,';
    await importText(manager, 'sheet', sheet(quarter, full));
    expect(await importText(manager, 'sheet', sheet(full, quarter))).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    expect((await byOrder('7003')).map((d) => [d.ordinal, d.size])).toEqual([[1, 'quarter'], [2, 'full']]);
  });

  test('a dedication removed here stays removed', async () => {
    await importText(manager, 'sheet', sheet('7004,11/15/2026,Di Example,,Dedication,Quarter Page,No,,,'));
    const [d] = await byOrder('7004');
    await withScope(manager, P.dedicationsWrite, (s) => archiveRecord(s, dedicationEntity, d.id));
    await importText(manager, 'sheet', sheet('7004,11/15/2026,Di Example,,Dedication,Quarter Page,No,,yes,'));
    expect(await byOrder('7004')).toHaveLength(1);
    expect((await byOrder('7004'))[0].archivedAt).not.toBeNull();
  });

  test('only managers may bring data in, and only they see sales', async () => {
    await expect(importText(editor, 'sheet', sheet(...rows))).rejects.toThrow();
    await expect(withScope(editor, P.salesRead, (s) => loadSales(s, 'year', '2026-12-16'))).rejects.toThrow();
  });
});

describe('form answers', () => {
  test('are matched by order number and move the dedication on', async () => {
    const result = await importText(manager, 'form', form('11/20/2026 9:30:00,#7001,ana@example.com,"Well done, Ana!",https://drive.google.com/open?id=a1'));
    expect(result).toMatchObject({ created: 1, matched: 1 });
    const [d] = await byOrder('7001');
    expect(d).toMatchObject({ stage: 'form_submitted', formSubmitted: true, formSubmittedOn: '2026-11-20' });
    const detail = await withScope(editor, P.dedicationsRead, (s) => getDedication(s, d.id));
    expect(detail.responses[0].answers.find((a) => a.question === 'Dedication text')?.answer).toBe('Well done, Ana!');
  });

  test('the sheet may still say "not submitted" without undoing it', async () => {
    await importText(manager, 'sheet', sheet('#7001,11/13/2026,Ana Example,ana@example.com,Cornellian Yearbook Dedications,Half Page,Yes,11/13/2026,,11/30/2026'));
    expect((await byOrder('7001'))[0]).toMatchObject({ formSubmitted: true, stage: 'form_submitted' });
  });

  test('an answer that arrives before its order waits for it', async () => {
    expect((await importText(manager, 'form', form('11/21/2026 9:30:00,7010,eve@example.com,Hello,'))).matched).toBe(0);
    expect((await importText(manager, 'sheet', sheet('7010,11/21/2026,Eve Example,eve@example.com,Dedication,Quarter Page,No,,,'))).matched).toBe(1);
    expect((await byOrder('7010'))[0].stage).toBe('form_submitted');
  });

  test('a wrong number is matched by hand, and can be taken off again for good', async () => {
    await importText(manager, 'sheet', sheet('7011,11/21/2026,Flo Example,flo@example.com,Dedication,Quarter Page,No,,,'));
    await importText(manager, 'form', form('11/22/2026 9:30:00,99999,unknown@example.com,Hello,'));
    const waiting = (await withScope(manager, P.dedicationsRead, unmatchedResponses)).find((r) => r.orderNumberTyped === '99999')!;
    const [d] = await byOrder('7011');
    await matchByHand(editor, waiting.id, d.id);
    expect((await byOrder('7011'))[0]).toMatchObject({ formSubmitted: true, stage: 'form_submitted' });
    await unmatchResponse(editor, waiting.id);
    expect((await byOrder('7011'))[0]).toMatchObject({ formSubmitted: false, formSubmittedOn: null, stage: 'paid' });
    await importText(manager, 'form', form('11/22/2026 9:30:00,99999,unknown@example.com,Hello,'));
    const [again] = await withScope(manager, P.dedicationsRead, (s) => s.db.select().from(cornFormResponses).where(and(s.where(cornFormResponses), eq(cornFormResponses.id, waiting.id))));
    expect(again.dedicationId).toBeNull();
  });
});

describe('Shopify orders from a file', () => {
  const head = 'Name,Email,Financial Status,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price,Lineitem discount,Billing Name,Cancelled at,Id,Refunded Amount';
  const ad = (status: string, refunded = '0.00') => `#7101,shop@example.com,${status},350.00,2026-11-14 10:00:00 -0500,1,Cornell Freshman Register Advertisements - Campus Starter,350.00,0.00,Gia Example,,9101,${refunded}`;
  const bundle = ['#7102,hal@example.com,paid,550.00,2026-11-15 10:00:00 -0500,1,Yearbook Dedication + Free Cornellian Hoodie - Half Page / Yes,550.00,0.00,Hal Example,,9102,0.00', '#7102,hal@example.com,,,2026-11-15 10:00:00 -0500,1,Cornellian Hoodie - M,45.00,45.00,,,,'];
  const old = '#6001,ivy@example.com,paid,300.00,2025-11-15 10:00:00 -0500,1,Cornellian Yearbook Dedications - Quarter Page / No,300.00,0.00,Ivy Example,,9001,0.00';

  test('bring the ads, the bundle and the add-ons, and keep last year as sales only', async () => {
    const addOn = '#7103,jo@example.com,paid,499.50,2026-11-16 10:00:00 -0500,2,Quarter Page,249.75,0.00,Jo Example,,9103,0.00';
    expect(await importText(manager, 'orders', [head, ad('paid'), ...bundle, addOn, old].join('\n'))).toMatchObject({ created: 4 });
    const [a] = await withScope(manager, P.adsRead, (s) => s.db.select().from(cornAds).where(and(s.where(cornAds), eq(cornAds.orderNumber, '7101'))));
    expect(a).toMatchObject({ stage: 'paid', packageName: 'Campus Starter', buyerName: 'Gia Example', paidOn: '2026-11-14' });
    expect((await byOrder('7102')).map((d) => [d.size, d.designHelp, d.withHoodie])).toEqual([['half', true, true]]);
    expect(await byOrder('7103')).toHaveLength(2);
    expect(await byOrder('6001')).toHaveLength(0);
  });

  test('the sheet’s row for the same order is the same dedication', async () => {
    await importText(manager, 'sheet', sheet('7102,11/15/2026,Hal Example,hal@example.com,Yearbook Dedication + Free Cornellian Hoodie,Half Page,Yes,11/15/2026,,'));
    expect(await byOrder('7102')).toHaveLength(1);
  });

  test('a refund takes the ad off the list without removing it', async () => {
    await importText(manager, 'orders', [head, ad('refunded', '350.00')].join('\n'));
    const [a] = await withScope(manager, P.adsRead, (s) => s.db.select().from(cornAds).where(and(s.where(cornAds), eq(cornAds.orderNumber, '7101'))));
    expect(a).toMatchObject({ canceledInShopify: true, archivedAt: null });
    await expect(advanceAd(manager, a.id, 'paid')).rejects.toThrow(/cancelled or refunded/);
  });

  test('a file from before a refund does not bring the ad back', async () => {
    expect(await importText(manager, 'orders', [head, ad('paid')].join('\n'))).toMatchObject({ updated: 0, unchanged: 1 });
    const [a] = await withScope(manager, P.adsRead, (s) => s.db.select().from(cornAds).where(and(s.where(cornAds), eq(cornAds.orderNumber, '7101'))));
    expect(a.canceledInShopify).toBe(true);
  });

  test('a file whose quotation mark never closes is refused as a whole', async () => {
    await expect(importText(manager, 'form', form('11/20/2026 9:30:00,#7001,ana@example.com,"never closed,', '11/21/2026 9:30:00,#7002,ben@example.com,fine,'))).rejects.toThrow(/quotation mark never closes/);
  });

  test('a sheet without the "sent" columns leaves what is known about the emails', async () => {
    await importText(manager, 'sheet', ['Order #,Buyer name,Form submitted', '7001,Ana Example,11/20/2026'].join('\n'));
    expect((await byOrder('7001'))[0]).toMatchObject({ emailSent: true, reminderSent: true });
  });

  test('sales compare the same days of two years', async () => {
    const sales = await withScope(manager, P.salesRead, (s) => loadSales(s, 'year', '2026-12-16'));
    expect(sales.before.byKind.get('dedication')!.cents).toBeGreaterThanOrEqual(30000);
    expect(sales.now.byKind.get('dedication')!.cents).toBeGreaterThanOrEqual(55000 + 49950);
  });
});

describe('moving work along', () => {
  test('one button per step, and an old page cannot skip one', async () => {
    await importText(manager, 'sheet', sheet('7201,12/01/2026,Kai Example,kai@example.com,Dedication,Full Page,No,,12/02/2026,'));
    const [d] = await byOrder('7201');
    expect(await advanceDedication(editor, d.id, 'form_submitted')).toBe('In design');
    await expect(advanceDedication(editor, d.id, 'form_submitted')).rejects.toThrow(/already at "In design"/);
    await advanceDedication(editor, d.id, 'in_design');
    await advanceDedication(editor, d.id, 'proof_sent');
    await expect(advanceDedication(editor, d.id, 'approved')).rejects.toThrow(/page it is on/);
    await expect(updateDedication(editor, d.id, { stage: 'placed', assignee: '', dueOn: '', placedPage: '' })).rejects.toThrow(/page it is on/);
    expect(await updateDedication(editor, d.id, { stage: 'placed', assignee: '', dueOn: '', placedPage: '214' })).toMatchObject({ stage: 'placed', placedPage: '214' });
  });

  test('marking "form received" by hand moves it out of the missing list', async () => {
    const [d] = await byOrder('7011');
    const before = await withScope(manager, P.dedicationsRead, dedicationCounts);
    await advanceDedication(editor, d.id, 'paid');
    expect((await withScope(manager, P.dedicationsRead, dedicationCounts)).missing).toBe(before.missing - 1);
  });

  test('work goes to people on the team, and one person at a time', async () => {
    const [d] = await byOrder('7010');
    await expect(updateDedication(editor, d.id, { stage: 'paid', assignee: 'Nobody Known', dueOn: '', placedPage: '' })).rejects.toThrow(/from the list/);
    expect((await takeDedication(editor, d.id)).assignee).toBe(editor.actor.name);
    await expect(takeDedication(manager, d.id)).rejects.toThrow(/already has this one/);
    expect((await markBuyerContacted(editor, d.id)).contactedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('an ad added by hand is recognised when Shopify’s file arrives', async () => {
    const added = await addAd(manager, { orderNumber: '#7301', advertiser: 'Example Bakery', buyerName: '', buyerEmail: '', packageName: '', paidOn: '' });
    await importText(manager, 'orders', 'Name,Email,Financial Status,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price\n#7301,b@example.com,paid,750.00,2026-12-01 10:00:00 -0500,1,Cornell Freshman Register Advertisements - Big Red Growth,750.00');
    const rows = await withScope(manager, P.adsRead, (s) => s.db.select().from(cornAds).where(and(s.where(cornAds), eq(cornAds.orderNumber, '7301'))));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: added.id, advertiser: 'Example Bakery', packageName: 'Big Red Growth', stage: 'paid' });
    expect(await advanceAd(editor, added.id, 'paid')).toBe('Files received');
    const details = { stage: 'files_received', advertiser: 'Example Bakery', assignee: '', dueOn: '2027-01-10', placedPage: '' };
    await expect(updateAd(editor, added.id, { ...details, fileLink: 'javascript:alert(1)' })).rejects.toThrow(/https/);
    await expect(updateAd(editor, added.id, { ...details, dueOn: '2027-02-30', fileLink: '' })).rejects.toThrow(/real date/);
    expect(await updateAd(editor, added.id, { ...details, fileLink: 'https://drive.google.com/x' })).toMatchObject({ fileLink: 'https://drive.google.com/x', dueOn: '2027-01-10' });
    expect((await withScope(editor, P.adsRead, adCounts)).byStage.files_received).toBeGreaterThanOrEqual(1);
  });

  test('filters narrow the list', async () => {
    const list = (filter: Record<string, string>) => withScope(editor, P.dedicationsRead, (s) => listDedications(s, { page: 1, ...filter }));
    expect((await list({ q: '#7001' })).rows.map((d) => d.orderNumber)).toEqual(['7001']);
    expect((await list({ show: 'missing' })).rows.every((d) => !d.formSubmitted && d.stage === 'paid')).toBe(true);
    expect((await list({ show: 'all', size: 'full', help: 'no' })).rows.every((d) => d.size === 'full' && d.designHelp === false)).toBe(true);
    expect((await list({ show: 'placed' })).rows.map((d) => d.orderNumber)).toContain('7201');
    expect((await list({ q: '%' })).total).toBe(0);
  });
});

describe('production', () => {
  test('sections, many pages at once, and what each still needs', async () => {
    const section = await addSection(editor, { name: 'Test section', editor: '', dueOn: '2027-02-01' });
    expect(await addPages(editor, section.id, '12 Move-in day\n13-14 First snow\n\nUntitled spread')).toBe(3);
    const pages = (await withScope(editor, P.productionRead, (s) => listPages(s))).filter((p) => p.page.sectionId === section.id).map((p) => p.page);
    expect(pages.map((p) => [p.pageNumber, p.title])).toEqual([['12', 'Move-in day'], ['13–14', 'First snow'], [null, 'Untitled spread']]);
    expect(await advancePage(editor, pages[0].id, 'not_started')).toBe('Collecting content');
    const values = { title: 'Move-in day', sectionId: section.id, pageNumber: '12', status: 'in_design', assignee: '', dueOn: '', photosNeeded: '8', photosReceived: '2', contentNeeded: 'Captions' };
    expect(await updatePage(editor, pages[0].id, values)).toMatchObject({ status: 'in_design', photosNeeded: 8, photosReceived: 2 });
    await expect(updatePage(editor, pages[0].id, { ...values, photosNeeded: '-1' })).rejects.toThrow(/negative/);
    await expect(removeSection(editor, section.id)).rejects.toThrow(/still has pages/);
    await expect(addStarterSections(editor)).rejects.toThrow(/already has sections/);
  });

  test('an editor can take a page out, and nobody but the platform can erase it', async () => {
    const [section] = (await withScope(editor, P.productionRead, listSections)).filter((x) => x.name === 'Test section');
    await addPages(editor, section.id, 'Extra page');
    const page = (await withScope(editor, P.productionRead, (s) => listPages(s))).find((p) => p.page.title === 'Extra page')!.page;
    await removePage(editor, page.id);
    const [row] = await withScope(manager, P.productionRead, (s) => s.db.select().from(cornPages).where(and(s.where(cornPages, 'include'), eq(cornPages.id, page.id))));
    expect(row.archivedAt).not.toBeNull();
    expect(manager.permissions.has('business.data.purge')).toBe(false);
    await expect(withScope(manager, P.productionWrite, (s) => purgeRecord(s, cornModule.entities!.find((e) => e.key === 'corn.page')!, page.id))).rejects.toThrow();
  });
});

describe('Today, Calendar, notes and search', () => {
  test('a late deadline is on Today until it is done', async () => {
    const deadline = await addDeadline(editor, { title: 'Proofs to the printer', dueOn: '2020-01-02', area: 'production', assignee: '' });
    const late = async () => (await loadToday(editor)).late;
    expect((await late()).rows.map((i) => i.title)).toContain('Proofs to the printer');
    const before = (await late()).total;
    await setDeadlineDone(editor, deadline.id, true);
    expect((await late()).total).toBe(before - 1);
    await expect(addDeadline(editor, { title: 'x', dueOn: '', area: 'production', assignee: '' })).rejects.toThrow();
  });

  test('saving from an out-of-date page never undoes someone else’s change', async () => {
    await importText(manager, 'sheet', sheet('7202,12/02/2026,Mia Example,mia@example.com,Dedication,Half Page,No,,12/03/2026,'));
    const [seen] = await byOrder('7202');
    await advanceDedication(editor, seen.id, 'form_submitted');
    const stale = { stage: 'form_submitted', assignee: '', dueOn: '2027-01-10', placedPage: '', seenAt: seen.updatedAt.toISOString() };
    await expect(updateDedication(manager, seen.id, stale)).rejects.toThrow(/Someone changed this/);
    const [now] = await byOrder('7202');
    expect(now).toMatchObject({ stage: 'in_design', dueOn: null });
    expect(await updateDedication(manager, seen.id, { ...stale, stage: 'in_design', seenAt: now.updatedAt.toISOString() })).toMatchObject({ dueOn: '2027-01-10' });
  });

  test('placing needs the approved step and a page', async () => {
    const [d] = await byOrder('7202');
    await expect(placeDedication(editor, d.id, '88')).rejects.toThrow(/In design/);
    await advanceDedication(editor, d.id, 'in_design');
    await advanceDedication(editor, d.id, 'proof_sent');
    await expect(placeDedication(editor, d.id, ' ')).rejects.toThrow(/Type the page/);
    await placeDedication(editor, d.id, '88');
    expect((await byOrder('7202'))[0]).toMatchObject({ stage: 'placed', placedPage: '88' });
  });

  test('the calendar holds every kind of date, and the form’s last day', async () => {
    const items = await withScope(editor, P.deskRead, (s) => datedItems(s, { from: '2026-12-01', to: '2027-02-28' }));
    expect(items.map((i) => i.area)).toEqual(expect.arrayContaining(['dedications', 'ads', 'production']));
    expect(items.find((i) => i.key === 'form')?.date).toBe('2026-12-07');
    expect(items.map((i) => i.date)).toEqual([...items.map((i) => i.date)].sort());
  });

  test('notes keep their author, and an empty one is refused', async () => {
    const [d] = await byOrder('7001');
    await addNote(editor, { dedicationId: d.id }, 'Baby photo next to the graduation photo.');
    await expect(addNote(editor, { dedicationId: d.id }, '  ')).rejects.toThrow(/Write the note/);
    const { notes } = await withScope(editor, P.dedicationsRead, (s) => getDedication(s, d.id));
    expect(notes[0]).toMatchObject({ authorName: editor.actor.name });
  });

  test('a note is stored on the one thing that was checked, whatever else the request carried', async () => {
    const [d] = await byOrder('7001');
    const [ad] = await withScope(manager, P.adsRead, (s) => s.db.select().from(cornAds).where(s.where(cornAds)).limit(1));
    const note = await addNote(editor, { dedicationId: d.id, adId: ad.id } as { dedicationId: string }, 'One place only.');
    expect(note).toMatchObject({ dedicationId: d.id, adId: null, pageId: null });
  });

  test('buyers’ addresses and answers stay out of the activity log', async () => {
    const entries = await withScope(manager, P.deskRead, (s) => s.db.select().from(activityLog).where(and(eq(activityLog.businessId, manager.business.id), eq(activityLog.environment, manager.environment))));
    const about = entries.filter((e) => ['corn.dedication', 'corn.ad', 'corn.form_response'].includes(e.entityType ?? ''));
    expect(about.length).toBeGreaterThan(0);
    expect(JSON.stringify(about)).not.toMatch(/ana@example\.com|Well done, Ana/);
  });

  test('search finds orders, people, ads and pages', async () => {
    const hits = async (q: string) => (await searchCorn(editor, q, '/base')).map((h) => h.group);
    expect(await hits('#7001')).toContain('Dedications');
    expect(await hits('Example Bakery')).toContain('Ads');
    expect(await hits('Move-in')).toContain('Yearbook pages');
    expect(await hits('printer')).toContain('Deadlines');
    expect(await hits('a')).toEqual([]);
  });
});

describe('the Shopify connection', () => {
  afterEach(() => vi.unstubAllEnvs());
  const money = (amount: string) => ({ shopMoney: { amount } });
  const node = (extra: Record<string, unknown> = {}) => ({
    id: 'gid://shopify/Order/9401', legacyResourceId: '9401', name: '#7401', email: 'Lou@example.com', test: false, createdAt: '2026-12-02T15:00:00Z', updatedAt: '2026-12-02T15:05:00Z', cancelledAt: null, displayFinancialStatus: 'PAID',
    totalPriceSet: money('1000.00'), totalRefundedSet: money('0.00'), billingAddress: { name: 'Lou Example' }, shippingAddress: null,
    lineItems: { pageInfo: { hasNextPage: false }, nodes: [{ title: 'Cornellian Yearbook Dedications', variantTitle: 'Full Page / Yes', quantity: 1, currentQuantity: 1, originalTotalSet: money('1000.00'), discountAllocations: [], product: { legacyResourceId: '55' } }] },
    ...extra,
  });
  const reply = (...nodes: unknown[]) => ({ data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } });
  const shopify = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  const connect = () => vi.stubEnv('CORNELLIAN_SHOPIFY_ADMIN_TOKEN', 'test-token');
  const sync = async (fetcher: typeof fetch) => withScope(await systemContext('corn', 'live'), 'business.overview.read', (s) => syncShopifyInScope(s, new Date(), fetcher));
  const syncRows = () => withScope(manager, P.importsWrite, (s) => s.db.select().from(cornImports).where(and(s.where(cornImports), eq(cornImports.kind, 'shopify'))));

  test('does nothing until it is connected', async () => {
    const fetcher = shopify(reply());
    expect(await sync(fetcher)).toBe('not connected');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(syncShopifyNow(manager, fetcher)).rejects.toThrow(/not connected/);
  });

  test('reads new orders with plain queries only, and keeps one row about it', async () => {
    connect();
    const fetcher = shopify(reply(node()));
    expect(await sync(fetcher)).toBe('1 read, 1 changed');
    expect(await sync(fetcher)).toBe('1 read, 0 changed');
    for (const [url, init] of fetcher.mock.calls) {
      expect(String(url)).toMatch(/^https:\/\/qeapm5-gs\.myshopify\.com\/admin\/api\//);
      expect(JSON.parse(String(init?.body)).query).toMatch(/^query /);
    }
    expect((await byOrder('7401'))[0]).toMatchObject({ size: 'full', designHelp: true, buyerEmail: 'lou@example.com', stage: 'paid' });
    const [row, ...more] = await syncRows();
    expect(more).toEqual([]);
    expect(row.syncedTo?.toISOString()).toBe('2026-12-02T15:05:00.000Z');
  });

  test('one refunded dedication leaves the work list, the order stays', async () => {
    connect();
    const refunded = node({ displayFinancialStatus: 'PARTIALLY_REFUNDED', totalRefundedSet: money('1000.00'), lineItems: { pageInfo: { hasNextPage: false }, nodes: [{ ...node().lineItems.nodes[0], currentQuantity: 0 }] } });
    await sync(shopify(reply(refunded)));
    expect((await byOrder('7401'))[0].canceledInShopify).toBe(true);
    const [order] = await withScope(manager, P.salesRead, (s) => s.db.select().from(cornOrders).where(and(s.where(cornOrders), eq(cornOrders.orderNumber, '7401'))));
    expect(order.refundedCents).toBe(100000);
  });

  test('a refunded ad is the one marked, not the one that stays', async () => {
    connect();
    const adLine = (variantTitle: string, currentQuantity = 1) => ({ ...node().lineItems.nodes[0], title: 'Cornell Freshman Register Advertisements', variantTitle, currentQuantity });
    const order = (first: number) => node({ legacyResourceId: '9402', name: '#7402', lineItems: { pageInfo: { hasNextPage: false }, nodes: [adLine('Campus Starter', first), adLine('Big Red Growth')] } });
    await sync(shopify(reply(order(1))));
    await sync(shopify(reply(order(0))));
    const ads = await withScope(manager, P.adsRead, (s) => s.db.select().from(cornAds).where(and(s.where(cornAds), eq(cornAds.orderNumber, '7402'))));
    expect(Object.fromEntries(ads.map((a) => [a.packageName, a.canceledInShopify]))).toEqual({ 'Campus Starter': true, 'Big Red Growth': false });
  });

  test('an order that comes twice in one read counts once, as it was last', async () => {
    connect();
    const twice = (name: string) => node({ legacyResourceId: '9403', name: '#7403', billingAddress: { name } });
    expect(await sync(shopify(reply(twice('Old Name'), twice('New Name'))))).toBe('1 read, 1 changed');
    expect((await byOrder('7403')).map((d) => d.buyerName)).toEqual(['New Name']);
  });

  test('what was read before a failure is kept, and the failure is shown', async () => {
    connect();
    const first = { data: { orders: { pageInfo: { hasNextPage: true, endCursor: 'next' }, nodes: [node({ legacyResourceId: '9404', name: '#7404' })] } } };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(first))).mockResolvedValue(new Response('', { status: 500 }));
    expect(await sync(fetcher)).toBe('1 read, 1 changed');
    expect(await byOrder('7404')).toHaveLength(1);
    expect((await syncRows())[0].problems[0].message).toMatch(/error \(500\)/);
  });

  test('a failure is shown in plain words, never with the token', async () => {
    connect();
    expect(await sync(shopify({ errors: 'test-token is wrong' }, 401))).toBe('failed');
    const [row] = await syncRows();
    expect(row.problems[0].message).toMatch(/refused the access token/);
    expect(JSON.stringify(row)).not.toContain('test-token');
    await expect(syncShopifyNow(manager, shopify({ data: null, errors: [{ extensions: { code: 'ACCESS_DENIED' } }] }))).rejects.toThrow(/read_orders/);
    await sync(shopify(reply(node())));
    expect((await syncRows())[0].problems).toEqual([]);
  });

  test('signs in with a client ID and secret when there is no token', async () => {
    vi.stubEnv('CORNELLIAN_SHOPIFY_CLIENT_ID', 'id');
    vi.stubEnv('CORNELLIAN_SHOPIFY_CLIENT_SECRET', 'secret');
    const fetcher = vi.fn(async (url: RequestInfo | URL) => new Response(JSON.stringify(String(url).endsWith('/access_token') ? { access_token: 'short-lived' } : reply())));
    await syncShopifyNow(manager, fetcher as typeof fetch);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('where it sits in the console', () => {
  test('it runs from inside its app, with its own tabs', () => {
    expect(cornModule.adminInApp).toBe(true);
    expect(cornModule.portals.staff!.nav.map((n) => n.label)).toEqual(['Today', 'Dedications', 'Ads', 'Production', 'Calendar', 'Sales', 'Settings', 'How to test']);
  });

  test('a Cornellian manager sees only the Cornellian', async () => {
    expect((await listAccessibleBusinesses(await userId(USERS.cornAdmin))).map((b) => b.slug)).toEqual(['corn']);
    await expect(ctxFor(USERS.cornAdmin, 'hhmc')).rejects.toThrow();
    await expect(ctxFor(USERS.hhmcAdmin, 'corn')).rejects.toThrow();
  });

  test('the executives see the numbers, not the app', async () => {
    const ceo = await ctxFor(USERS.executive, 'corn');
    expect(ceo.permissions.has('business.app.use')).toBe(false);
    for (const widget of cornModule.widgets!) expect((await withScope(ceo, widget.permission, (s) => widget.load(s))).value).toBeTruthy();
  });
});
