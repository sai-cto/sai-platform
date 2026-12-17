import { describe, expect, test } from 'vitest';
import { hasRemoved, hasWords, isCalledOff, isSold, linkLabel, linksIn, parseCents, parseDay, parseForm, parseLocalDay, parseMark, parseMoment, parseOrders, parseSheet, splitLineName, workIn } from './import-parse';

const SHEET_HEAD = 'Order #,Paid date,Buyer name,Buyer email,Product,Size,Design help,Email sent,Form submitted,Reminder sent';

describe('dates', () => {
  test('in every way the sheet, Google Forms and Shopify write them', () => {
    expect(['2026-11-13', '2026-11-13T10:00:00-05:00', '11/13/2026 10:02:11', '11/3/26', 'Nov 13, 2026', 'Friday, November 13, 2026'].map(parseDay)).toEqual(['2026-11-13', '2026-11-13', '2026-11-13', '2026-11-03', '2026-11-13', '2026-11-13']);
    expect(['', 'soon', '13/40/2026', '2026-02-30'].map(parseDay)).toEqual([null, null, null, null]);
  });

  test('a paid time in UTC counts on its day in Ithaca', () => {
    expect(['2026-11-16T00:34:10Z', '2026-11-15T17:45:57Z', '2026-11-09'].map(parseLocalDay)).toEqual(['2026-11-15', '2026-11-15', '2026-11-09']);
  });

  test('Google’s zone names are read, so a file from summer gives the same moments', () => {
    expect(parseMoment('2026/10/03 10:52:03 PM EST')).toEqual(parseMoment('2026/10/03 11:52:03 PM EDT'));
    expect(parseMoment('2026/11/09 8:03:34 PM GMT-5')?.toISOString()).toBe('2026-11-10T01:03:34.000Z');
    expect(parseMoment('2026/11/09 8:03:34 PM GMT+5:30')?.toISOString()).toBe('2026-11-09T14:33:34.000Z');
  });

  test('the sheet’s "Yes (matched by email)" is a yes', () => {
    expect(parseMark('Yes (matched by email)')).toEqual({ done: true, on: null });
  });

  test('a time without an offset is Ithaca time, in winter and in summer', () => {
    expect(parseMoment('11/13/2026 10:02:11')?.toISOString()).toBe('2026-11-13T15:02:11.000Z');
    expect(parseMoment('7/4/2026 9:00:00 PM')?.toISOString()).toBe('2026-07-05T01:00:00.000Z');
    expect(parseMoment('2026-11-13 10:02:11 -0500')?.toISOString()).toBe('2026-11-13T15:02:11.000Z');
    expect(parseMoment('2026/11/13 10:02:11 AM EST')?.toISOString()).toBe('2026-11-13T15:02:11.000Z');
    expect(parseMoment('2026-11-13T15:02:11Z')?.toISOString()).toBe('2026-11-13T15:02:11.000Z');
    expect(parseMoment('')).toBeNull();
  });
});

describe('the Dedication Orders sheet', () => {
  test('reads every column, as a CSV and pasted from the sheet', () => {
    const cells = ['#1042', '11/13/2026', 'Ana Example', 'Ana@Example.com', 'Cornellian Yearbook Dedications', 'Half Page', 'Yes', '11/13/2026', '', '11/30/2026'];
    const csv = parseSheet(`${SHEET_HEAD}\n${cells.join(',')}`);
    const pasted = parseSheet([SHEET_HEAD.replace(/,/g, '\t'), cells.join('\t')].join('\n'));
    expect(csv.problems).toEqual([]);
    expect(csv.rows[0]).toEqual({
      row: 2, orderNumber: '1042', paidOn: '2026-11-13', buyerName: 'Ana Example', buyerEmail: 'ana@example.com', product: 'Cornellian Yearbook Dedications', size: 'half', designHelp: true,
      emailSent: true, emailSentOn: '2026-11-13', reminderSent: true, reminderSentOn: '2026-11-30', sheetSaysSubmitted: false, formSubmittedOn: null,
    });
    expect(pasted.rows).toEqual(csv.rows);
  });

  test('a row it cannot use is named, and the rest is still read', () => {
    const { rows, problems } = parseSheet(`${SHEET_HEAD}\n,11/13/2026,No Number,,,,,,,\n1043,soon,Ben Example,,Dedication,,No,,Yes,`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ row: 3, orderNumber: '1043', paidOn: null, size: null, sheetSaysSubmitted: true });
    expect(problems.map((p) => p.row)).toEqual([2, 3, 3]);
  });

  test('another file is refused in plain words', () => {
    expect(() => parseSheet('a,b\n1,2')).toThrow(/does not look like the Dedication Orders sheet/);
    expect(() => parseSheet(SHEET_HEAD)).toThrow(/no rows/);
  });
});

describe('the form’s answers', () => {
  const head = 'Timestamp,Order Number,Parent/Guardian Email,Dedication text,Photos';
  test('keeps every answer, with line breaks and photo links', () => {
    const { rows } = parseForm(`${head}\n"2026/11/14 9:30:00 AM EST",#1042,Ana@example.com,"Well done,\nAna!","https://drive.google.com/open?id=a1, https://drive.google.com/open?id=b2"`);
    expect(rows[0]).toMatchObject({ orderNumber: '1042', orderNumberTyped: '#1042', email: 'ana@example.com' });
    expect(rows[0].answers.map((a) => a.question)).toEqual(['Parent/Guardian Email', 'Dedication text', 'Photos']);
    expect(rows[0].answers[1].answer).toBe('Well done,\nAna!');
    expect(linksIn(rows[0].answers[2].answer)).toEqual(['https://drive.google.com/open?id=a1', 'https://drive.google.com/open?id=b2']);
  });

  test('the same answer always gets the same key, a later one another', () => {
    const one = parseForm(`${head}\n11/14/2026 9:30:00,1042,a@example.com,x,`).rows[0].responseKey;
    expect(parseForm(`${head}\n11/14/2026 9:30:00,1042,a@example.com,x,`).rows[0].responseKey).toBe(one);
    expect(parseForm(`${head}\n11/15/2026 9:30:00,1042,a@example.com,x,`).rows[0].responseKey).not.toBe(one);
  });

  test('only https links are links', () => {
    expect(linksIn('javascript:alert(1) http://example.com')).toEqual([]);
  });

  test('a link is called by the site it really goes to', () => {
    expect(linkLabel('https://drive.google.com/open?id=a1', 2)).toBe('Open file 2 in Google Drive');
    expect(linkLabel('https://evil.example/?x=drive.google.com/a', 1)).toBe('Open evil.example');
  });

  test('words next to a link are not lost', () => {
    expect(hasWords('https://drive.google.com/a, https://drive.google.com/b')).toBe(false);
    expect(hasWords('Please use the second one: https://drive.google.com/b')).toBe(true);
    expect(linksIn('(see https://drive.google.com/b).')).toEqual(['https://drive.google.com/b']);
  });

  test('a strange answer cannot hold the server up, and is cut to a sensible length', () => {
    const started = Date.now();
    linksIn(`https://${')'.repeat(200_000)}x`);
    expect(Date.now() - started).toBeLessThan(500);
    expect(parseForm(`${head}\n11/14/2026 9:30:00,1042,a@example.com,${'x'.repeat(20_000)},`).rows[0].answers[1].answer).toHaveLength(10_000);
  });
});

describe('Shopify’s order file', () => {
  const head = 'Name,Email,Financial Status,Paid at,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price,Lineitem discount,Billing Name,Cancelled at,Id,Refunded Amount';
  const file = [
    head,
    '#1050,ana@example.com,paid,2026-11-13 10:00:00 -0500,550.00,2026-11-13 10:00:00 -0500,1,"Yearbook Dedication + Free Cornellian Hoodie - Half Page / Yes",550.00,0.00,Ana Example,,6001,0.00',
    '#1050,ana@example.com,,,,2026-11-13 10:00:00 -0500,1,Cornellian Hoodie - M,45.00,45.00,,,,',
    '#1051,ben@example.com,refunded,,350.00,2026-11-14 10:00:00 -0500,1,Cornell Freshman Register Advertisements - Campus Starter,350.00,0.00,Ben Example,,6002,350.00',
  ].join('\n');

  test('one order per number, with all its lines', () => {
    const { rows, problems } = parseOrders(file);
    expect(problems).toEqual([]);
    expect(rows.map((o) => [o.orderNumber, o.shopifyId, o.totalCents, o.refundedCents, o.lines.length])).toEqual([['1050', '6001', 55000, 0, 2], ['1051', '6002', 35000, 35000, 1]]);
    expect(rows[0].lines[1]).toEqual({ kind: 'merch', title: 'Cornellian Hoodie', variant: 'M', netCents: 0, quantity: 1, productId: null });
  });

  test('the work inside: one dedication, and the ad with its package', () => {
    const [dedication, ad] = parseOrders(file).rows;
    expect(workIn(dedication)).toEqual({ dedications: [{ product: 'Yearbook Dedication + Free Cornellian Hoodie', size: 'half', designHelp: true }], ads: [] });
    expect(workIn(ad).ads).toEqual([{ packageName: 'Campus Starter' }]);
    expect([isSold(dedication), isSold(ad), isCalledOff(ad)]).toEqual([true, false, true]);
  });

  test('an unpaid order is neither sold nor called off', () => {
    const pending = { financialStatus: 'pending', canceledAt: null };
    expect([isSold(pending), isCalledOff(pending)]).toEqual([false, false]);
  });

  test('one refunded unit is noticed only for its own kind', () => {
    const order = { ...parseOrders(file).rows[0], currentQuantities: [0, 1] };
    expect([hasRemoved(order, 'dedication'), hasRemoved(order, 'merch')]).toEqual([true, false]);
    expect(workIn(order).dedications).toEqual([]);
  });

  test('a title with its own dash stays whole', () => {
    expect(splitLineName('2026 Standard Yearbook - Limited Re-release')).toEqual({ title: '2026 Standard Yearbook - Limited Re-release', variant: null });
  });

  test('money', () => expect(['$1,400.00', '0.1', '', 'free'].map(parseCents)).toEqual([140000, 10, null, null]));
});
