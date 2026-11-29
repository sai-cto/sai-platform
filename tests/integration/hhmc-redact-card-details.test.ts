/**
 * Card details never stay in our database (DECISIONS PAY-10): the importer removes them from
 * every Movegistics cell, and the database function used by migration 0019 removes them from
 * text already stored. MADE-UP data only: Stripe's published test card numbers.
 */
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../scripts/hhmc-import/movegistics';
import { passesLuhn, scrubCardDetails } from '../../scripts/hhmc-import/scrub';
import { asOwner } from './helpers';

const SHAPE_ONE = 'Card on file: 4242 4242 4242 4242, 4/29 Pat Example, 123 | call 607-555-0100 first';
const SHAPE_TWO = 'CC: 5555-5555-5555-4444 12/2030 4567, 1 Main Street, 14850 | deposit $120.00';
const CLEAN_ONE = 'Card on file: [card number removed], [expiry removed] Pat Example, [security code removed] | call 607-555-0100 first';
const CLEAN_TWO = 'CC: [card number removed] [expiry removed] [security code removed], 1 Main Street, 14850 | deposit $120.00';

describe('the importer removes card details from Movegistics text', () => {
  it('replaces the number, expiry and security code and keeps everything else', () => {
    expect(scrubCardDetails(SHAPE_ONE)).toBe(CLEAN_ONE);
    expect(scrubCardDetails(SHAPE_TWO)).toBe(CLEAN_TWO);
  });

  it('removes a card number that stands on its own, grouped or not', () => {
    expect(scrubCardDetails('Visa 4242424242424242 on file')).toBe('Visa [card number removed] on file');
    expect(scrubCardDetails('Amex 3782 822463 10005 ok')).toBe('Amex [card number removed] ok');
  });

  it('leaves phone numbers, amounts, ids and 16 digits that are not a card alone', () => {
    const plain = 'Call 607-555-0100 or (607) 555 0199. Paid $1,234.50 on 11/20/2026. Ref 1234 5678 9012 3456.';
    expect(scrubCardDetails(plain)).toBe(plain);
    expect(scrubCardDetails('4242424242424242')).toBe('4242424242424242');
    expect(scrubCardDetails('')).toBe('');
  });

  it('knows the card check digit', () => {
    expect(passesLuhn('4242424242424242')).toBe(true);
    expect(passesLuhn('1234567890123456')).toBe(false);
  });

  it('is applied to every cell the importer reads', () => {
    const rows = parseCsv(`"Work Request ID","Notes"\n"WR1","${SHAPE_ONE}"\n`);
    expect(rows).toEqual([{ 'Work Request ID': 'WR1', Notes: CLEAN_ONE }]);
  });
});

describe('the database redaction used by migration 0019', () => {
  it('gives the same result as the importer for both shapes, and leaves other text alone', async () => {
    const plain = 'Call 607-555-0100. Paid $1,234.50 on 11/20/2026.';
    const [row] = await asOwner(
      (sql) => sql`select hhmc_redact_card_details(${SHAPE_ONE}) as one, hhmc_redact_card_details(${SHAPE_TWO}) as two, hhmc_redact_card_details(${plain}) as plain`,
    );
    expect(row.one).toBe(CLEAN_ONE);
    expect(row.two).toBe(CLEAN_TWO);
    expect(row.plain).toBe(plain);
  });

  it('keeps stored JSON valid when it is redacted as text', async () => {
    const stored = JSON.stringify({ Notes: `${SHAPE_ONE}\n"quoted"`, 'Work Request ID': 'WR1' });
    const [row] = await asOwner((sql) => sql`select hhmc_redact_card_details(${stored}::text::jsonb::text)::jsonb as data`);
    expect(row.data).toEqual({ Notes: `${CLEAN_ONE}\n"quoted"`, 'Work Request ID': 'WR1' });
  });

  it('leaves the activity log guard switched on', async () => {
    const [guard] = await asOwner((sql) => sql`select tgenabled from pg_trigger where tgname = 'activity_log_no_update_or_delete'`);
    expect(guard.tgenabled).toBe('O');
  });
});
