import { describe, expect, test } from 'vitest';
import { DEDICATION_STEPS, addDays, designHelpOf, dueText, isDay, isHoodie, localDay, nextStep, orderKey, pairUnits, parseSize, parseYesNo, productKind, stepLabel, weekStart, yearEarlier } from './rules';

describe('what a Shopify product is', () => {
  test.each([
    ['Cornellian Yearbook Dedications', 'dedication'],
    ['Yearbook Dedication + Free Cornellian Hoodie', 'dedication'],
    ['Quarter Page', 'dedication'],
    ['Half Page', 'dedication'],
    ['Full Page', 'dedication'],
    ['Cornell Freshman Register Advertisements', 'ad'],
    ['The Cornell Freshman Register', 'register'],
    ['2027 Cornellian Yearbook', 'yearbook'],
    ['2026 Standard Yearbook - Limited Re-release', 'yearbook'],
    ['Previous Cornellian Yearbooks', 'past_yearbook'],
    ['1975', 'past_yearbook'],
    ['Cornellian Hoodie', 'merch'],
    ['The Cornellian Tote', 'merch'],
    ['Cornellian Yearbook Shipping Service', 'shipping'],
    ['Gift card', 'other'],
  ])('%s is %s', (title, kind) => expect(productKind(title)).toBe(kind));

  test('the bundle is a dedication, not a hoodie', () => {
    expect(isHoodie('Yearbook Dedication + Free Cornellian Hoodie')).toBe(false);
    expect(isHoodie('Cornellian Hoodie')).toBe(true);
  });

  test('size and design help come from the variant the store uses', () => {
    const variant = 'Quarter Page - 9" wide x 3" tall or 4.5" wide x 6" tall / Yes';
    expect(parseSize(variant)).toBe('quarter');
    expect(designHelpOf(variant)).toBe(true);
    expect(designHelpOf('Full Page / No')).toBe(false);
    expect(designHelpOf('Full Page')).toBeNull();
    expect(parseSize('no size')).toBeNull();
  });
});

test('yes and no as people write them', () => {
  expect(['Yes', 'yes (+$50)', 'TRUE', '✓', 'x'].map(parseYesNo)).toEqual([true, true, true, true, true]);
  expect(['No', 'n', 'false'].map(parseYesNo)).toEqual([false, false, false]);
  expect(['', null, 'maybe'].map(parseYesNo)).toEqual([null, null, null]);
});

test('the same order number however it is typed', () => {
  expect(['#1042', ' 1042 ', 'Order #1042', 'order 1042 (two pages)'].map(orderKey)).toEqual(['1042', '1042', '1042', '1042']);
  expect(orderKey('# 12')).toBe('12');
  expect([orderKey(''), orderKey('#'), orderKey(null)]).toEqual([null, null, null]);
});

describe('steps', () => {
  test('walk from paid to placed', () => {
    expect(nextStep(DEDICATION_STEPS, 'paid')?.key).toBe('form_submitted');
    expect(nextStep(DEDICATION_STEPS, 'placed')).toBeNull();
    expect(stepLabel(DEDICATION_STEPS, 'in_design')).toBe('In design');
  });
});

describe('pairing an order’s dedications', () => {
  const saved = [
    { id: 'a', ordinal: 1, size: 'quarter' as const, designHelp: false },
    { id: 'b', ordinal: 2, size: 'full' as const, designHelp: true },
  ];

  test('a re-sorted sheet keeps each dedication’s work with the right one', () => {
    const pairs = pairUnits([{ size: 'full', designHelp: true }, { size: 'quarter', designHelp: false }], saved);
    expect(pairs.map((p) => p.existing?.id)).toEqual(['b', 'a']);
  });

  test('a corrected size still finds its dedication, and an extra one is new', () => {
    const pairs = pairUnits([{ size: 'half', designHelp: false }, { size: 'full', designHelp: true }, { size: 'full', designHelp: null }], saved);
    expect(pairs.map((p) => p.existing?.id ?? null)).toEqual(['a', 'b', null]);
  });
});

describe('days', () => {
  test('arithmetic over month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(yearEarlier('2028-02-29')).toBe('2027-02-28');
    expect(yearEarlier('2026-12-16')).toBe('2025-12-16');
    expect(weekStart('2026-12-16')).toBe('2026-12-14');
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
  });

  test('an evening in Ithaca is still that day', () => {
    expect(localDay(new Date('2026-12-01T03:30:00Z'), 'America/New_York')).toBe('2026-11-30');
  });

  test('only real dates are dates', () => {
    expect(isDay('2026-12-07')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('12/07/2026')).toBe(false);
  });

  test('due dates in words', () => {
    expect(['2026-12-16', '2026-12-17', '2026-12-20', '2026-12-15', '2026-12-10'].map((d) => dueText(d, '2026-12-16'))).toEqual(['due today', 'due tomorrow', 'due in 4 days', '1 day late', '6 days late']);
  });
});
