/**
 * BRSS business rules (src/modules/brss/rules.ts): one case per rule, with the same numbers
 * as the Salesforce tests (docs/brss/feature-parity.md lists the rules; the worked examples
 * are numbered as in the rules analysis, "#1" to "#50"). Pure functions: no database.
 * The Salesforce tests ran at 10% tax; production is 8%. Both are used here, as labelled.
 */
import { describe, expect, it } from 'vitest';
import {
  BILLABLE_WEIGHT_ERROR,
  QUANTITY_ERROR,
  addDays,
  addMonths,
  amountDescription,
  applySuggestedTip,
  appointmentStart,
  billableWeight,
  blockedDateError,
  bookedOnlineNote,
  campusCategory,
  computeAmounts,
  dayInZone,
  daysBetween,
  deliveryAfterPickupError,
  estimateBucket,
  feeWithTaxCents,
  hasLocation,
  hasStarted,
  holdEnd,
  inPeakWindow,
  insuranceCoverText,
  insurancePriceCents,
  isLateChange,
  isOverdue,
  isOverweight,
  isPackingPeak,
  isStillStored,
  isTestOrder,
  lateChangeFor,
  lineTotalCents,
  locationText,
  matchBuilding,
  maxExtraCoverCents,
  minNoticeError,
  missingLocationWarning,
  overdueMonthlyFeeCents,
  packingQuantityHundredths,
  parseAmountDescription,
  parseCount,
  parseHousingCsv,
  parseItemQuantity,
  pickTermProduct,
  roundCents,
  shipHomeLines,
  shipHomeRateCents,
  splitCsvLine,
  statusFromLocation,
  storageEndDue,
  storageExpiration,
  storageLine,
  suggestedTipCents,
  suppliesOrder,
  windowStartMinutes,
  zoneForZip,
  type StorageState,
  type TermProduct,
  type ZipZoneRow,
  type ZoneRate,
} from '@/modules/brss/rules';
import { DEFAULT_SETTINGS } from '@/modules/brss/settings';

const INS = DEFAULT_SETTINGS;

// ---- money -------------------------------------------------------------------------------------

describe('BRSS rules: amounts, tax and tip', () => {
  it('rounds half up to the cent', () => {
    expect(roundCents(0.5)).toBe(1);
    expect(roundCents(1.4)).toBe(1);
    expect(roundCents(2.5)).toBe(3);
    expect(lineTotalCents(12500, 150)).toBe(18750); // $125 × 1.5 h
    expect(lineTotalCents(769, 100)).toBe(769); // Bubble Wrap $7.69
  });

  it('tax is 8% in production: $100 of charges is $108', () => {
    expect(DEFAULT_SETTINGS.taxPercent).toBe(8);
    expect(computeAmounts({ subtotalCents: 10000, taxPercent: 8 })).toEqual({ subtotalCents: 10000, discountCents: 0, taxCents: 800, tipCents: 0, totalCents: 10800 });
    // Bubble Wrap $7.69 + 8% = $8.31 (61.52¢ of tax rounds to 62¢).
    expect(computeAmounts({ subtotalCents: 769, taxPercent: 8 }).totalCents).toBe(831);
  });

  it('#27 suggested tip: subtotal 100, tax 10%, tip 12% → 122; tip 5 → 115; tip 0 → 110', () => {
    const tip = suggestedTipCents(10000, 12);
    expect(tip).toBe(1200);
    expect(computeAmounts({ subtotalCents: 10000, taxPercent: 10, tipCents: tip })).toEqual({ subtotalCents: 10000, discountCents: 0, taxCents: 1000, tipCents: 1200, totalCents: 12200 });
    expect(computeAmounts({ subtotalCents: 10000, taxPercent: 10, tipCents: 500 }).totalCents).toBe(11500);
    expect(computeAmounts({ subtotalCents: 10000, taxPercent: 10, tipCents: 0 }).totalCents).toBe(11000);
  });

  it('the tip is never taxed, and the suggestion is on the subtotal BEFORE the discount', () => {
    const withTip = computeAmounts({ subtotalCents: 10000, taxPercent: 8, tipCents: 5000 });
    expect(withTip.taxCents).toBe(800);
    // A $20 discount does not shrink the suggested tip (12% of 200, not of 180).
    expect(suggestedTipCents(20000, DEFAULT_SETTINGS.minTipPercent)).toBe(2400);
  });

  it('#28 the tip is re-suggested only when the subtotal changes and the tip is below the suggestion', () => {
    expect(applySuggestedTip({ subtotalCents: 10000, tipCents: 0, lastPrefillSubtotalCents: null, minTipPercent: 12 })).toBe(1200);
    expect(applySuggestedTip({ subtotalCents: 10000, tipCents: 300, lastPrefillSubtotalCents: 10000, minTipPercent: 12 })).toBe(300);
    expect(applySuggestedTip({ subtotalCents: 20000, tipCents: 300, lastPrefillSubtotalCents: 10000, minTipPercent: 12 })).toBe(2400);
    expect(applySuggestedTip({ subtotalCents: 25000, tipCents: 5000, lastPrefillSubtotalCents: 20000, minTipPercent: 12 })).toBe(5000);
  });

  it('#29 a fee plus tax at 8%: no-show / late cancel $65 → $70.20; late reschedule / peak $25 → $27.00', () => {
    expect(feeWithTaxCents(6500, 8)).toBe(7020);
    expect(feeWithTaxCents(2500, 8)).toBe(2700);
  });

  it('#30 subtotal 200, discount 20, tax 8%, tip 24 → tax 14.40, total 218.40', () => {
    expect(computeAmounts({ subtotalCents: 20000, discountCents: 2000, maxDiscountPercent: 100, taxPercent: 8, tipCents: 2400 })).toEqual({ subtotalCents: 20000, discountCents: 2000, taxCents: 1440, tipCents: 2400, totalCents: 21840 });
  });

  it('crew discounts are capped (40% of the subtotal); with no cap given there is no discount', () => {
    expect(DEFAULT_SETTINGS.maxDiscountPercentStaff).toBe(40);
    expect(computeAmounts({ subtotalCents: 10000, discountCents: 9000, maxDiscountPercent: 40, taxPercent: 8 }).discountCents).toBe(4000);
    expect(computeAmounts({ subtotalCents: 10000, discountCents: 9000, taxPercent: 8 }).discountCents).toBe(0);
  });

  it('the $1 card authorization is not taxed', () => {
    expect(computeAmounts({ subtotalCents: 100, taxPercent: 8, taxed: false }).totalCents).toBe(100);
  });

  it('the amount description on a payment reads back', () => {
    const amounts = computeAmounts({ subtotalCents: 20000, discountCents: 2000, maxDiscountPercent: 100, taxPercent: 8, tipCents: 2400 });
    const text = amountDescription(amounts);
    expect(text).toContain('Subtotal = 200.00');
    expect(text).toContain('Total = 218.40');
    expect(parseAmountDescription(text)).toEqual(amounts);
    expect(parseAmountDescription('Subtotal = $1,234.50 Tax = 98.76')).toMatchObject({ subtotalCents: 123450, taxCents: 9876 });
    expect(parseAmountDescription(null)).toEqual({});
  });
});

// ---- weight and storage ------------------------------------------------------------------------

describe('BRSS rules: billable weight and storage lines', () => {
  it('#50 billable weight is the larger of scale and L×W×H ÷ 139, rounded up', () => {
    expect(billableWeight({ weightLbs: 56, lengthIn: 5, widthIn: 5, heightIn: 5 })).toBe(56);
    expect(billableWeight({ weightLbs: 10, lengthIn: 20, widthIn: 20, heightIn: 20 })).toBe(58); // 8000 ÷ 139 = 57.55
    expect(billableWeight({ weightLbs: 10, lengthIn: 20, widthIn: 20, heightIn: 20 }, 166)).toBe(49); // the old screen's divisor
    expect(billableWeight({ weightLbs: 30.2 })).toBe(31);
    expect(billableWeight({})).toBe(0);
    expect(DEFAULT_SETTINGS.dimensionalDivisor).toBe(139);
    expect(BILLABLE_WEIGHT_ERROR).toBe('Billable weight must be within 1-150 lbs range.');
  });

  it('a box of 70 lb or more is overweight', () => {
    expect(isOverweight(69)).toBe(false);
    expect(isOverweight(70)).toBe(true);
    expect(isOverweight(80)).toBe(true);
  });

  // Salesforce test rates: standard $1/lb, overweight $2/lb, Couch $25/mo, Flat Rate Box L $50/mo.
  const terms = (months: number[]): (TermProduct & { name: string })[] =>
    months.flatMap((m) => [
      { termMonths: m, isOverweight: false, productId: `std-${m}`, priceCents: 100, name: 'Standard' },
      { termMonths: m, isOverweight: true, productId: `ovw-${m}`, priceCents: 200, name: 'Overweight' },
    ]);
  const couch = { id: 'couch', name: 'Couch', priceCents: 2500, isOther: false };
  const flatL = { id: 'flat-l', name: 'Flat Rate Box L', priceCents: 5000, isOther: false };
  const other = { id: 'other', name: 'Other', priceCents: 0, isOther: true };
  const line = (type: 'standard_box' | 'non_boxed' | 'flat_rate_box', extra: Partial<Parameters<typeof storageLine>[0]>, term: number | null = 4, termMonths = [4]) =>
    storageLine({ type, billableWeight: null, product: null, otherStoragePriceCents: null, termMonths: term, termProducts: terms(termMonths), ...extra });

  it('#1 standard box, 30 lb → one line, quantity 1, $30.00 on the standard product', () => {
    expect(line('standard_box', { billableWeight: 30 })).toMatchObject({ productId: 'std-4', unitPriceCents: 3000, quantityHundredths: 100 });
  });
  it('#2 standard box, 80 lb → $160.00 on the overweight product (80 × $2)', () => {
    expect(line('standard_box', { billableWeight: 80 })).toMatchObject({ productId: 'ovw-4', unitPriceCents: 16000 });
  });
  it('#3 non-boxed Couch → $100.00 (25 × 4 months)', () => {
    expect(line('non_boxed', { product: couch })).toMatchObject({ productId: 'couch', unitPriceCents: 10000, quantityHundredths: 100 });
  });
  it('#4 non-boxed "Other" at $10 → $10.00, never × the term', () => {
    expect(line('non_boxed', { product: other, otherStoragePriceCents: 1000 })).toMatchObject({ productId: 'other', unitPriceCents: 1000, quantityHundredths: 100 });
  });
  it('#5 Flat Rate Box L → $200.00 (50 × 4)', () => {
    expect(line('flat_rate_box', { product: flatL })).toMatchObject({ unitPriceCents: 20000 });
  });
  it('#6 term 5 with only a 4-month product → the nearest SHORTER term ($30.00)', () => {
    expect(line('standard_box', { billableWeight: 30 }, 5)).toMatchObject({ productId: 'std-4', unitPriceCents: 3000 });
    expect(pickTermProduct(terms([2, 4, 8]), 6, false)?.productId).toBe('std-4');
    expect(pickTermProduct(terms([4]), 2, false)).toBeNull();
  });
  it('#7 term 0 → no line', () => {
    expect(line('non_boxed', { product: couch }, 0)).toBeNull();
    expect(line('non_boxed', { product: couch }, null)).toBeNull();
  });
  it('#8 "Other" is charged once whatever the term (1, 4, 12 months)', () => {
    for (const [term, couchPrice, flatPrice] of [[1, 2500, 5000], [4, 10000, 20000], [12, 30000, 60000]] as const) {
      const months = [1, 4, 12];
      expect(line('non_boxed', { product: other, otherStoragePriceCents: 7500 }, term, months)?.unitPriceCents).toBe(7500);
      expect(line('non_boxed', { product: couch }, term, months)?.unitPriceCents).toBe(couchPrice);
      expect(line('flat_rate_box', { product: flatL }, term, months)?.unitPriceCents).toBe(flatPrice);
      expect(line('standard_box', { billableWeight: 30 }, term, months)?.unitPriceCents).toBe(3000);
      expect(line('standard_box', { billableWeight: 80 }, term, months)?.unitPriceCents).toBe(16000);
    }
  });
  it('#35 storage at $39/lb, one 10 lb box → $390', () => {
    const rows = [{ termMonths: 4, isOverweight: false, productId: 'p', priceCents: 3900, name: 'Std' }];
    expect(storageLine({ type: 'standard_box', billableWeight: 10, product: null, otherStoragePriceCents: null, termMonths: 4, termProducts: rows })?.unitPriceCents).toBe(39000);
  });
});

// ---- shipping ----------------------------------------------------------------------------------

describe('BRSS rules: shipping zones and rates', () => {
  const zones: ZipZoneRow[] = [
    { zipLow: '100', zipHigh: '149', zone: 2 },
    { zipLow: '600', zipHigh: '629', zone: 4 },
    { zipLow: '330', zipHigh: '349', zone: 6 },
    { zipLow: '900', zipHigh: '918', zone: 8 },
    { zipLow: '980', zipHigh: '994', zone: 8 },
  ];

  it('#16 zone from zip: 3-digit prefix, ZIP+4 accepted', () => {
    expect(zoneForZip('91011', zones)).toBe(8);
    expect(zoneForZip('10001', zones)).toBe(2);
    expect(zoneForZip('60601', zones)).toBe(4);
    expect(zoneForZip('33101', zones)).toBe(6);
    expect(zoneForZip('98101-1234', zones)).toBe(8);
    expect(zoneForZip('910', zones)).toBe(8);
  });
  it('#16 an exact 5-digit row wins over the prefix', () => {
    const withExact = [...zones, { zipLow: '91011', zipHigh: '91011', zone: 7 }];
    expect(zoneForZip('91011', withExact)).toBe(7);
    expect(zoneForZip('91012', withExact)).toBe(8);
  });
  it('#16 no zone for a missing, non-numeric, too-short or unlisted zip', () => {
    expect(zoneForZip(null, zones)).toBeNull();
    expect(zoneForZip('9A011', zones)).toBeNull();
    expect(zoneForZip('91', zones)).toBeNull();
    expect(zoneForZip('00501', zones)).toBeNull();
  });

  const rates: ZoneRate[] = [
    { zone: 8, weightLbs: 56, shipHomeCents: 7550, shipCornellCents: null },
    { zone: 8, weightLbs: 30, shipHomeCents: 4000, shipCornellCents: 2200 },
  ];
  const box = (id: string, w: number) => ({ articleId: id, billableWeight: w });
  const sum = (lines: { unitPriceCents: number }[]) => lines.reduce((t, l) => t + l.unitPriceCents, 0);

  it('zone × weight: the exact zone and whole-pound row, no fallback', () => {
    expect(shipHomeRateCents(8, 56, rates)).toBe(7550);
    expect(shipHomeRateCents(8, 57, rates)).toBeNull();
    expect(shipHomeRateCents(7, 56, rates)).toBeNull();
    expect(shipHomeRateCents(null, 56, rates)).toBeNull();
  });
  it('#10 zone 8, boxes 56, 56, 30 → 3 lines, $191.00', () => {
    const r = shipHomeLines({ zone: 8, boxes: [box('a', 56), box('b', 56), box('c', 30)], rates });
    expect(r.error).toBeNull();
    expect(r.lines).toHaveLength(3);
    expect(sum(r.lines)).toBe(19100);
  });
  it('#11 no rates: no lines and the crew is stopped', () => {
    const r = shipHomeLines({ zone: 8, boxes: [box('a', 56), box('b', 56)], rates: [] });
    expect(r.lines).toHaveLength(0);
    expect(r.error).toContain('2 standard box(es) (56, 56 lb) to zone 8');
  });
  it('#12 a $0 rate never ships a box for $0', () => {
    const r = shipHomeLines({ zone: 8, boxes: [box('a', 56)], rates: [{ zone: 8, weightLbs: 56, shipHomeCents: 0, shipCornellCents: null }] });
    expect(r.lines).toHaveLength(0);
    expect(r.error).toContain('1 standard box(es) (56 lb) to zone 8');
  });
  it('#13 one box priced, one not: one line and the error names the other', () => {
    const r = shipHomeLines({ zone: 8, boxes: [box('a', 56), box('b', 61)], rates: [{ zone: 8, weightLbs: 56, shipHomeCents: 1200, shipCornellCents: null }] });
    expect(r.lines).toEqual([{ articleId: 'a', unitPriceCents: 1200 }]);
    expect(r.error).toContain('(61 lb)');
  });
  it('#14 unknown zip (no zone): an error with a box, none without', () => {
    expect(shipHomeLines({ zone: null, boxes: [box('a', 30)], rates }).error).toMatch(/^Shipping can't be priced: there is no shipping zone/);
    expect(shipHomeLines({ zone: null, boxes: [], rates }).error).toBeNull();
  });
  it('#15 two 5×5×5 in, 56 lb boxes to zone 8 at $75.50 → $151.00', () => {
    const w = billableWeight({ weightLbs: 56, lengthIn: 5, widthIn: 5, heightIn: 5 });
    expect(sum(shipHomeLines({ zone: 8, boxes: [box('a', w), box('b', w)], rates }).lines)).toBe(15100);
  });
});

// ---- insurance ---------------------------------------------------------------------------------

describe('BRSS rules: insurance', () => {
  it('#31 $10 for each $100 of extra cover, rounded up to a step', () => {
    expect([10000, 20000, 15000, 190000, 0, null, -10000].map((extra) => insurancePriceCents(extra, INS))).toEqual([1000, 2000, 2000, 19000, 0, 0, 0]);
  });
  it('#32 $100 per item is included; up to $2,000 per item, so $1,900 extra at most', () => {
    expect(INS.insuranceBaseCoverCents).toBe(10000);
    expect(INS.insuranceMaxCoverCents).toBe(200000);
    expect(maxExtraCoverCents(INS)).toBe(190000);
    expect(maxExtraCoverCents(INS) / INS.insuranceStepCents + 1).toBe(20); // the 20 choices, $0 to $1,900
  });
  it('#33 a $500 maximum per item → $400 extra at most', () => {
    expect(maxExtraCoverCents({ ...INS, insuranceMaxCoverCents: 50000 })).toBe(40000);
  });
  it('#34 the price is for the whole order, whatever the number of items: $1,900 extra is $190 once', () => {
    expect(insurancePriceCents(190000, INS)).toBe(19000);
    expect(computeAmounts({ subtotalCents: 19000, taxPercent: 8 }).totalCents).toBe(20520);
  });
  it('#35 the cover text on the crew screen', () => {
    expect(insuranceCoverText(190000, INS)).toBe('Every item is covered up to $2,000 (+$1,900 chosen at booking).');
    expect(insuranceCoverText(0, INS)).toBe('Every item is covered up to $100 (no extra insurance).');
  });
});

// ---- packing, peak, supplies -------------------------------------------------------------------

describe('BRSS rules: packing, peak fee and supplies', () => {
  it('#24 packing hours: under an hour is one hour, then up to the next half hour', () => {
    expect([0.4, 0.25, 1, 1.1, 1.2, 2, 2.01, 0, null].map((h) => packingQuantityHundredths(h))).toEqual([100, 100, 100, 150, 150, 200, 250, null, null]);
  });
  it('#19 1.2 h at $40/h is charged as 1.5 h = $60; #25 2.2 h at $125/h = $312.50', () => {
    expect(lineTotalCents(4000, packingQuantityHundredths(1.2)!)).toBe(6000);
    expect(lineTotalCents(12500, packingQuantityHundredths(2.2)!)).toBe(31250);
    expect(lineTotalCents(12500, packingQuantityHundredths(0.4)!)).toBe(12500);
  });
  it('packing in May uses the peak packing price', () => {
    expect(isPackingPeak('2031-05-10', DEFAULT_SETTINGS.packingPeakMonths)).toBe(true);
    expect(isPackingPeak('2031-06-01', DEFAULT_SETTINGS.packingPeakMonths)).toBe(false);
    expect(isPackingPeak(null, [5])).toBe(false);
  });
  it('the peak fee window is May 8 to May 22, both ends included, any year', () => {
    const { peakFeeStart: start, peakFeeEnd: end } = DEFAULT_SETTINGS;
    expect([start, end]).toEqual(['05-08', '05-22']);
    expect(inPeakWindow('2031-05-07', start, end)).toBe(false);
    expect(inPeakWindow('2031-05-08', start, end)).toBe(true);
    expect(inPeakWindow('2032-05-15', start, end)).toBe(true);
    expect(inPeakWindow('2031-05-22', start, end)).toBe(true);
    expect(inPeakWindow('2031-05-23', start, end)).toBe(false);
    expect(inPeakWindow('2031-06-01', start, end)).toBe(false); // #23: 10 days outside
  });
  it('#26 a window that wraps New Year: Dec 20 to Jan 5', () => {
    expect(inPeakWindow('2031-12-25', '12-20', '01-05')).toBe(true);
    expect(inPeakWindow('2032-01-05', '12-20', '01-05')).toBe(true);
    expect(inPeakWindow('2032-01-06', '12-20', '01-05')).toBe(false);
    expect(inPeakWindow(null, '12-20', '01-05')).toBe(false);
  });
  it('#18 box 30 lb ($1/lb) + peak fee $25 + an unpaid $12 line → subtotal 67', () => {
    expect(3000 + 2500 + 1200).toBe(6700);
    expect(computeAmounts({ subtotalCents: 6700, taxPercent: 10 }).totalCents).toBe(7370);
  });

  const supplies = (lines: { priceCents: number; quantity: number }[]) => suppliesOrder({ lines, deliveryFeeCents: 1500, minimumCents: DEFAULT_SETTINGS.suppliesMinimumCents });
  it('#36 Tape $3 + $15 delivery = $18: refused, $20 minimum', () => {
    const r = supplies([{ priceCents: 300, quantity: 1 }]);
    expect(r.subtotalCents).toBe(1800);
    expect(r.error).toBe('Supplies orders have a $20 minimum (before tax), including the $15 delivery fee. This order comes to $18.');
  });
  it('#37 Large Box $5 + $15 = $20: accepted, $21.60 with 8% tax', () => {
    const r = supplies([{ priceCents: 500, quantity: 1 }]);
    expect(r).toEqual({ subtotalCents: 2000, deliveryFeeCents: 1500, error: null });
    expect(computeAmounts({ subtotalCents: r.subtotalCents, taxPercent: 8 }).totalCents).toBe(2160);
  });
  it('Bubble Wrap $7.69 + $15 delivery = $22.69: accepted', () => {
    expect(supplies([{ priceCents: 769, quantity: 1 }])).toEqual({ subtotalCents: 2269, deliveryFeeCents: 1500, error: null });
  });
  it('#38 nothing selected: the delivery fee alone is never charged', () => {
    expect(supplies([])).toEqual({ subtotalCents: 0, deliveryFeeCents: 0, error: 'You must select at least 1 product.' });
    expect(supplies([{ priceCents: 500, quantity: 0 }]).error).toBe('You must select at least 1 product.');
  });
});

// ---- dates -------------------------------------------------------------------------------------

describe('BRSS rules: dates, windows and late changes', () => {
  it('date helpers', () => {
    expect(addDays('2031-12-31', 1)).toBe('2032-01-01');
    expect(addDays('2031-03-01', -1)).toBe('2031-02-28');
    expect(daysBetween('2031-05-01', '2031-05-15')).toBe(14);
    expect(dayInZone(new Date('2031-07-02T03:30:00Z'))).toBe('2031-07-01'); // still July 1 in New York
  });
  it('adding months clamps to the end of the month (as Salesforce ADDMONTHS)', () => {
    expect(addMonths('2031-05-10', 4)).toBe('2031-09-10');
    expect(addMonths('2031-01-31', 1)).toBe('2031-02-28');
    expect(addMonths('2031-02-28', 1)).toBe('2031-03-31');
    expect(addMonths('2031-11-15', 3)).toBe('2032-02-15');
  });
  it('storage starts at the pickup and ends term months later', () => {
    expect(storageExpiration('2031-05-10', 4)).toBe('2031-09-10');
    expect(storageExpiration(null, 4)).toBeNull();
    expect(storageExpiration('2031-05-10', null)).toBeNull();
  });
  it('#39 the start of a 2-hour window', () => {
    const hhmm = (w: string | null) => { const m = windowStartMinutes(w); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
    expect(['9 AM - 11 AM', '1 PM - 3 PM', '12 PM - 2 PM', '12 AM', '5:30 pm', null].map(hhmm)).toEqual(['09:00', '13:00', '12:00', '00:00', '17:30', '00:00']);
  });
  it('#40 9 AM in New York is 13:00 GMT in summer and 14:00 GMT in winter', () => {
    expect(appointmentStart('2031-07-01', '9 AM - 11 AM')?.toISOString()).toBe('2031-07-01T13:00:00.000Z');
    expect(appointmentStart('2031-01-15', '9 AM - 11 AM')?.toISOString()).toBe('2031-01-15T14:00:00.000Z');
    expect(appointmentStart(null, '9 AM - 11 AM')).toBeNull();
  });
  it('#41 late = from exactly 48 hours before the start until the start', () => {
    const start = appointmentStart('2031-05-10', '9 AM - 11 AM')!;
    const at = (ms: number) => new Date(start.getTime() + ms);
    const H = 3600000;
    expect(isLateChange(at(-49 * H), start, 48)).toBe(false);
    expect(isLateChange(at(-48 * H), start, 48)).toBe(true);
    expect(isLateChange(at(-60000), start, 48)).toBe(true);
    expect(hasStarted(at(-60000), start)).toBe(false);
    expect(isLateChange(at(0), start, 48)).toBe(false);
    expect(hasStarted(at(0), start)).toBe(true);
    expect(DEFAULT_SETTINGS.lateChangeHours).toBe(48);
  });
  it('late reschedule $25 and late cancel / no-show $65 apply only inside the window', () => {
    const start = appointmentStart('2031-05-10', '1 PM - 3 PM')!;
    const input = { day: '2031-05-10', window: '1 PM - 3 PM', lateHours: 48 };
    expect(lateChangeFor({ ...input, now: new Date(start.getTime() - 49 * 3600000), feeCents: 2500 })).toEqual({ late: false, started: false, feeCents: 0 });
    expect(lateChangeFor({ ...input, now: new Date(start.getTime() - 48 * 3600000), feeCents: 2500 })).toEqual({ late: true, started: false, feeCents: 2500 });
    expect(lateChangeFor({ ...input, now: new Date(start.getTime() - 3600000), feeCents: 6500 })).toEqual({ late: true, started: false, feeCents: 6500 });
    expect(lateChangeFor({ ...input, now: start, feeCents: 6500 })).toEqual({ late: false, started: true, feeCents: 0 });
  });

  const visit = (type: 'pickup' | 'delivery', day: string, status: 'unconfirmed' | 'completed' | 'cancelled' = 'unconfirmed', id = `${type}-${day}`) => ({ id, type, status, day });
  it('#46 storage: a delivery must be AFTER the pickup', () => {
    const others = [visit('pickup', '2031-05-10', 'completed')];
    expect(deliveryAfterPickupError({ orderTypes: ['storage'], visit: visit('delivery', '2031-05-10'), others })).toBe('Your delivery has to be after your pickup on Sat, May 10, 2031. Please pick a later date.');
    expect(deliveryAfterPickupError({ orderTypes: ['storage'], visit: visit('delivery', '2031-05-11'), others })).toBeNull();
  });
  it('#47 storage: a pickup cannot move to or past a pending delivery', () => {
    const others = [visit('delivery', '2031-08-20')];
    expect(deliveryAfterPickupError({ orderTypes: ['storage'], visit: visit('pickup', '2031-08-20'), others })).toMatch(/^The pickup has to be before the delivery on Wed, Aug 20, 2031/);
    expect(deliveryAfterPickupError({ orderTypes: ['storage'], visit: visit('pickup', '2031-08-19'), others })).toBeNull();
  });
  it('the delivery-after-pickup rule is for storage only, and cancelled visits do not count', () => {
    expect(deliveryAfterPickupError({ orderTypes: ['ship_to_home'], visit: visit('delivery', '2031-05-10'), others: [visit('pickup', '2031-05-10')] })).toBeNull();
    expect(deliveryAfterPickupError({ orderTypes: ['storage'], visit: visit('delivery', '2031-05-10'), others: [visit('pickup', '2031-05-12', 'cancelled')] })).toBeNull();
    expect(deliveryAfterPickupError({ orderTypes: ['storage'], visit: visit('pickup', '2031-09-01'), others: [visit('delivery', '2031-08-20', 'completed')] })).toBeNull();
  });

  it('blocked dates: a whole day, or some windows for some buildings', () => {
    const blocked = [
      { startDate: '2031-05-25', endDate: '2031-05-26', allDay: true, windows: [], buildings: [], reason: 'Memorial Day' },
      { startDate: '2031-06-01', endDate: '2031-06-01', allDay: false, windows: ['5 PM - 7 PM'], buildings: ['Risley'], reason: null },
    ];
    expect(blockedDateError({ day: '2031-05-26', window: '9 AM - 11 AM', building: null, blocked })).toBe('Mon, May 26, 2031 is blocked (Memorial Day): no appointments that day.');
    expect(blockedDateError({ day: '2031-05-27', window: '9 AM - 11 AM', building: null, blocked })).toBeNull();
    expect(blockedDateError({ day: '2031-06-01', window: '5 PM - 7 PM', building: 'Risley', blocked })).toBe('5 PM - 7 PM on Sun, Jun 1, 2031 is blocked.');
    expect(blockedDateError({ day: '2031-06-01', window: '3 PM - 5 PM', building: 'Risley', blocked })).toBeNull();
    expect(blockedDateError({ day: '2031-06-01', window: '5 PM - 7 PM', building: 'Balch', blocked })).toBeNull();
  });
  it('minimum notice: 2 days', () => {
    expect(DEFAULT_SETTINGS.minNoticeDays).toBe(2);
    expect(minNoticeError({ day: '2031-05-02', today: '2031-05-01', minNoticeDays: 2 })).toBe('Appointments need 2 days of notice: the earliest date is Sat, May 3, 2031.');
    expect(minNoticeError({ day: '2031-05-03', today: '2031-05-01', minNoticeDays: 2 })).toBeNull();
    expect(minNoticeError({ day: '2031-05-01', today: '2031-05-01', minNoticeDays: 0 })).toBeNull();
  });
});

// ---- storage end -------------------------------------------------------------------------------

describe('BRSS rules: storage end and overdue', () => {
  const E = '2031-09-10';
  const order: StorageState = { types: ['storage'], status: 'activated', storageExpirationDate: E, deliveredOn: null, itemsDiscardedOn: null, prearrival: false };
  const due = (today: string, extra: Partial<Parameters<typeof storageEndDue>[0]> = {}) =>
    storageEndDue({ order, today, graceDays: 14, deliveryArranged: false, monthsCharged: 0, chargeOverdueStorage: true, sendStorageEndEmails: true, ...extra });

  it('#42 notice 14 to 8 days before the end; final warning on the last 2 days', () => {
    const got = [-15, -14, -8, -7, -3, -2, -1, 0, 13].map((d) => due(addDays(E, d)));
    expect(got).toEqual([null, 'notice', 'notice', null, null, 'final_warning', 'final_warning', null, null]);
  });
  it('#43 a monthly charge from the end of the 14-day grace', () => {
    expect(DEFAULT_SETTINGS.storageGraceDays).toBe(14);
    expect(due(addDays(E, 14))).toBe('charge');
    expect(due(addDays(E, 20), { monthsCharged: 1 })).toBeNull();
    expect(due(addMonths(addDays(E, 14), 1), { monthsCharged: 1 })).toBe('charge');
  });
  it('#44 the charge is due for 7 days from each due date', () => {
    expect(due(addDays(E, 14 + 6))).toBe('charge');
    expect(due(addDays(E, 14 + 7))).toBeNull();
  });
  it('the overdue switch is OFF by default: nothing is ever charged', () => {
    expect(DEFAULT_SETTINGS.chargeOverdueStorage).toBe(false);
    expect(due(addDays(E, 14), { chargeOverdueStorage: false })).toBeNull();
  });
  it('no notice once a delivery is arranged, already sent, emails off, delivered or discarded', () => {
    const day = addDays(E, -10);
    expect(due(day, { deliveryArranged: true })).toBeNull();
    expect(due(day, { noticeSentFor: E })).toBeNull();
    expect(due(day, { sendStorageEndEmails: false })).toBeNull();
    expect(due(day, { order: { ...order, deliveredOn: '2031-08-01' } })).toBeNull();
    expect(due(day, { order: { ...order, itemsDiscardedOn: '2031-08-01' } })).toBeNull();
    expect(due(addDays(E, -1), { finalWarningSentFor: E })).toBeNull();
    expect(due(addDays(E, 14), { order: { ...order, types: ['storage', 'ship_to_home'] } })).toBeNull();
  });
  it('#45 the monthly fee is a quarter of what was paid ($200 → $50); items are held 3 months', () => {
    expect(overdueMonthlyFeeCents(20000)).toBe(5000);
    expect(holdEnd(E)).toBe('2031-12-10');
  });
  it('overdue = storage ended and the items are still with us', () => {
    expect(isStillStored(order)).toBe(true);
    expect(isOverdue(order, addDays(E, 1))).toBe(true);
    expect(isOverdue(order, E)).toBe(false);
    expect(isOverdue({ ...order, deliveredOn: E }, addDays(E, 30))).toBe(false);
    expect(isStillStored({ ...order, status: 'closed' })).toBe(false);
    expect(isStillStored({ ...order, types: ['ship_to_home'] })).toBe(false);
  });
});

// ---- items, notes, housing, test orders --------------------------------------------------------

describe('BRSS rules: items, booking notes, housing import and test orders', () => {
  const full = { warehouse: 'Mecklenburg', section: 'Boxes', row: 'C', pallet: '12' };
  const none = { warehouse: null, section: null, row: null, pallet: null };

  it('an item with warehouse, section, row and pallet becomes Stored', () => {
    expect(statusFromLocation({ status: 'in_warehouse', ...full })).toBe('stored');
    expect(statusFromLocation({ status: 'on_truck_to_warehouse', ...full })).toBe('stored');
    expect(statusFromLocation({ status: null, ...full })).toBe('stored');
    expect(statusFromLocation({ status: 'in_warehouse', ...full, pallet: null })).toBe('in_warehouse');
    expect(statusFromLocation({ status: 'delivered', ...full })).toBe('delivered');
  });
  it('location text and the missing-location flags', () => {
    expect(locationText(full)).toBe('Mecklenburg, Boxes, row C, pallet 12');
    expect(locationText(none)).toBe('NO LOCATION RECORDED');
    expect(locationText(none, 'M-C-12')).toBe('with the order (M-C-12)');
    expect(hasLocation(none)).toBe(false);
    expect(hasLocation({ ...none, warehouse: 'Lansing' })).toBe(true);
    expect(missingLocationWarning(0)).toBeNull();
    expect(missingLocationWarning(2)).toBe('Warning: 2 item(s) have no warehouse location recorded. Call a manager before you search.');
  });
  it('item quantity: a whole number from 1 to 50 (blank is 1)', () => {
    expect(parseItemQuantity('')).toBe(1);
    expect(parseItemQuantity(null)).toBe(1);
    expect(parseItemQuantity('50')).toBe(50);
    for (const bad of ['0', '51', '1.5', 'abc', '-2']) expect(() => parseItemQuantity(bad)).toThrow(QUANTITY_ERROR);
    expect(QUANTITY_ERROR).toBe('Quantity must be a whole number from 1 to 50.');
  });
  it('#48 "Booked online: N boxes, M non-boxed items."', () => {
    expect(parseCount('15+')).toBe(15);
    expect(bookedOnlineNote(parseCount('15+'), parseCount('1'), null)).toBe('Booked online: 15 boxes, 1 non-boxed item.');
    expect(bookedOnlineNote(1, 2, 'Third floor')).toBe('Booked online: 1 box, 2 non-boxed items. Third floor');
    expect(bookedOnlineNote(3, 0, 'Booked online: 15 boxes, 1 non-boxed item.')).toBe('Booked online: 15 boxes, 1 non-boxed item.'); // never twice
    expect(bookedOnlineNote(3, 0, 'x'.repeat(400))).toHaveLength(255);
    expect([16, 3, 4, 7, 8, 11, 12].map(estimateBucket)).toEqual(['12+', '1-3', '4-7', '4-7', '8-11', '8-11', '12+']);
  });
  it('on-campus or off-campus from the first visit', () => {
    expect(campusCategory('Risley')).toBe('On-Campus');
    expect(campusCategory(null, 'Other Address')).toBe('Off-Campus');
    expect(campusCategory(null, 'Ithaca College')).toBe('Off-Campus');
    expect(campusCategory(null, 'North Campus')).toBe('On-Campus');
    expect(campusCategory(null, null)).toBeNull();
  });
  it('test orders: the tick box or a marker in any text', () => {
    expect(isTestOrder(true)).toBe(true);
    expect(isTestOrder(false, 'BRSS-GOLIVE-TEST order')).toBe(true);
    expect(isTestOrder(null, null, 'pickup sim-test 3')).toBe(true);
    expect(isTestOrder(false, 'A real order', null)).toBe(false);
  });
  it('#49 the housing list: NetID (or email), building and room, in any column order', () => {
    expect(splitCsvLine('a,"b, c","d ""e"""')).toEqual(['a', 'b, c', 'd "e"']);
    const parsed = parseHousingCsv('Room,Email,Hall\n101,ABC12@cornell.example,Risley\n"12, A",xy9,"Balch"\n');
    expect(parsed.error).toBeNull();
    expect(parsed.rows).toEqual([
      { line: 2, netId: 'abc12', building: 'Risley', room: '101' },
      { line: 3, netId: 'xy9', building: 'Balch', room: '12, A' },
    ]);
    expect(parseHousingCsv('NetID,Building').error).toMatch(/header row/);
    expect(parseHousingCsv('Name,Room\nx,1').error).toMatch(/must name the columns/);
    expect(parseHousingCsv('NetID,Building\na,b\nc,d', 1).error).toMatch(/more than 1 rows/);
  });
  it('#49 a building matches by its name or by a prefix only one building has', () => {
    const buildings = ['Risley', 'Balch', 'Clara Dickson', 'Clara Barton'];
    expect(matchBuilding('risley', buildings)).toEqual({ building: 'Risley', problem: null });
    expect(matchBuilding('Bal', buildings)).toEqual({ building: 'Balch', problem: null });
    expect(matchBuilding('Clara', buildings).problem).toBe('Building "Clara" matches 2 buildings.');
    expect(matchBuilding('Hogwarts', buildings).problem).toBe('Building "Hogwarts" is not on the building list.');
    expect(matchBuilding('Risley?', buildings).problem).toMatch(/question mark/);
    expect(matchBuilding('', buildings)).toEqual({ building: null, problem: null });
  });
});
