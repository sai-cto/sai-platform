/**
 * Live's Today page starts fresh on a date from Settings (CTO, Dec 16, 2026): older website leads
 * and to-dos are left out, money still at risk is not, and test mode lists everything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLead, untouchedWebsiteLeads } from '@/modules/hhmc/services/leads';
import { isBeforeStart, todayFor, type ExceptionKind } from '@/modules/hhmc/services/today';
import { DEFAULT_TERMS_URL, settingsDefaults, settingsSchema } from '@/modules/hhmc/settings';
import { asOwner } from './helpers';
import { dayFromNow, gm, tag } from './hhmc-helpers';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../../db/migrations/0039_today_fresh_start_terms_link.sql'), 'utf8');

type Settings = Record<string, unknown>;
const savedSettings = () => asOwner(async (sql) => (await sql<{ settings: Settings }[]>`select settings from business_modules where module_key = 'hhmc'`)[0].settings);
const saveSettings = (settings: Settings) => asOwner(async (sql) => { await sql`update business_modules set settings = ${sql.json(settings as never)} where module_key = 'hhmc'`; });
const migrate = () => asOwner(async (sql) => {
  for (const statement of MIGRATION.split('--> statement-breakpoint')) await sql.unsafe(statement);
});

const original = await savedSettings();
afterEach(() => saveSettings(original));

const websiteLead = async (environment: 'live' | 'sandbox') => {
  const t = tag();
  return createLead(await gm(environment), { firstName: 'Fresh', lastName: `Start${t}`, email: `fresh.${t}@example.com`, source: 'Website' });
};
const listed = async (environment: 'live' | 'sandbox') => (await untouchedWebsiteLeads(await gm(environment), 1000)).rows.map((r) => r.id);

describe("Live's Today page starts from a date", () => {
  it('leaves out website leads from before the date, in Live only', async () => {
    const live = await websiteLead('live');
    const practice = await websiteLead('sandbox');
    await saveSettings({ ...original, todayStartDate: dayFromNow(2) });
    expect(await listed('live')).not.toContain(live.id);
    expect(await listed('sandbox')).toContain(practice.id);
    await saveSettings({ ...original, todayStartDate: dayFromNow(-1) });
    expect(await listed('live')).toContain(live.id);
  });

  it('says which date the list starts from', async () => {
    const date = dayFromNow(-1);
    await saveSettings({ ...original, todayStartDate: date });
    expect((await todayFor(await gm('live'))).since).toBe(date);
    expect((await todayFor(await gm('sandbox'))).since).toBeNull();
  });

  it('leaves out old to-dos but never money still at risk', () => {
    const before = (kind: ExceptionKind, when: string | null) => isBeforeStart({ kind, when }, '2026-12-16');
    expect(before('missing_hours', '2026-12-10')).toBe(true);
    expect(before('estimate_prepared', '2026-12-15')).toBe(true);
    expect(before('paid_needs_scheduling', '2026-11-01')).toBe(true);
    expect(before('missing_hours', '2026-12-16')).toBe(false);
    expect(before('paid_needs_scheduling', '2027-01-05')).toBe(false);
    expect(before('paid_needs_scheduling', null)).toBe(false);
    expect(before('refund_pending', '2026-12-01')).toBe(false);
    expect(before('payment_check_stale', '2026-12-01')).toBe(false);
    expect(isBeforeStart({ kind: 'missing_hours', when: '2020-01-01' }, null)).toBe(false);
  });

  it('accepts a real date or nothing', () => {
    const parse = (todayStartDate: string) => settingsSchema.safeParse({ ...settingsDefaults, todayStartDate }).success;
    expect(parse('')).toBe(true);
    expect(parse('2026-12-16')).toBe(true);
    expect(parse('12/16/2026')).toBe(false);
    expect(parse('2026-13-01')).toBe(false);
  });
});

describe('migration 0039', () => {
  it('sets the start date and replaces the saved broken Terms & Conditions link', async () => {
    await saveSettings({ depositPercent: 25, termsUrl: 'https://hiredhandsmoving.com/moving-contract' });
    await migrate();
    expect(await savedSettings()).toEqual({ depositPercent: 25, termsUrl: DEFAULT_TERMS_URL, todayStartDate: '2026-12-16' });
  });

  it('leaves a date and a link someone chose alone', async () => {
    const chosen = { termsUrl: 'https://example.com/terms', todayStartDate: '2027-01-01' };
    await saveSettings(chosen);
    await migrate();
    expect(await savedSettings()).toEqual(chosen);
  });
});
