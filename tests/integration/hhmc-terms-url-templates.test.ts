/**
 * SIGN-1: migration 0037 puts the Terms & Conditions link ({{termsUrl}}) in the customer emails
 * about the estimate, whatever the managers' text looks like, and every email path fills it in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asOwner } from './helpers';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../../db/migrations/0037_templates_terms_url.sql'), 'utf8');
const KEYS = ['estimate_email', 'estimate_signed', 'booked', 'drip_day2', 'lead_sorry'];

/** The bodies as a manager might have them before SIGN-1. */
const BEFORE: Record<string, string> = {
  estimate_email: 'Hi {{firstName}},\n\nSign here:\n{{link}}\n\nOur Terms & Conditions are attached too. Any questions? Just reply to this email.\n\nBest,\nThe Hired Hands Team',
  estimate_signed: 'Hi {{firstName}},\n\nThanks for signing. Your estimate is here:\n{{link}}\n',
  booked: 'Hi {{firstName}},\n\nYou are booked.\n\nThanks,\nJoe',
  drip_day2: 'Hi {{firstName}},\n\nTake another look: {{link}}\n\nTerms: {{ termsUrl }}',
  lead_sorry: 'Hi {{firstName}},\n\nSorry we missed you.',
};

const runMigration = () => asOwner(async (sql) => {
  for (const statement of MIGRATION.split('--> statement-breakpoint')) await sql.unsafe(statement);
});
const bodies = () => asOwner(async (sql) => {
  const rows = await sql<{ key: string; body: string }[]>`select key, body from hhmc_templates where environment = 'sandbox' and archived_at is null and key in ${sql(KEYS)}`;
  return Object.fromEntries(rows.map((r) => [r.key, r.body]));
});

describe('Terms & Conditions link in the estimate emails (migration 0037)', () => {
  let original: Record<string, string> = {};

  beforeAll(async () => {
    original = await bodies();
    await asOwner(async (sql) => {
      for (const [key, body] of Object.entries(BEFORE)) await sql`update hhmc_templates set body = ${body} where environment = 'sandbox' and key = ${key} and archived_at is null`;
    });
    await runMigration();
  });

  afterAll(async () => {
    await asOwner(async (sql) => {
      for (const [key, body] of Object.entries(original)) await sql`update hhmc_templates set body = ${body} where environment = 'sandbox' and key = ${key} and archived_at is null`;
    });
  });

  it('follows "are attached too" in the estimate email', async () => {
    expect((await bodies()).estimate_email).toBe(
      'Hi {{firstName}},\n\nSign here:\n{{link}}\n\nOur Terms & Conditions are attached too. Read them online: {{termsUrl}}\n\nAny questions? Just reply to this email.\n\nBest,\nThe Hired Hands Team',
    );
  });

  it('goes before the sign-off, or at the end when there is none', async () => {
    const after = await bodies();
    expect(after.booked).toBe('Hi {{firstName}},\n\nYou are booked.\n\nOur Terms & Conditions: {{termsUrl}}\n\nThanks,\nJoe');
    expect(after.estimate_signed).toBe('Hi {{firstName}},\n\nThanks for signing. Your estimate is here:\n{{link}}\n\nOur Terms & Conditions: {{termsUrl}}');
  });

  it('leaves a template that already has the link, and emails not about the estimate, alone', async () => {
    const after = await bodies();
    expect(after.drip_day2).toBe(BEFORE.drip_day2);
    expect(after.lead_sorry).toBe(BEFORE.lead_sorry);
  });

  it('running it again changes nothing', async () => {
    const once = await bodies();
    await runMigration();
    expect(await bodies()).toEqual(once);
  });
});

const SCOPE_MIGRATION = fs.readFileSync(path.join(__dirname, '../../db/migrations/0038_templates_scope_of_work.sql'), 'utf8');

describe('scope of work in the estimate email (migration 0038)', () => {
  let original = '';
  const estimateBody = () => asOwner(async (sql) => (await sql<{ body: string }[]>`select body from hhmc_templates where environment = 'sandbox' and archived_at is null and key = 'estimate_email'`)[0].body);
  const setBody = (body: string) => asOwner(async (sql) => { await sql`update hhmc_templates set body = ${body} where environment = 'sandbox' and key = 'estimate_email' and archived_at is null`; });
  const run = () => asOwner(async (sql) => {
    for (const statement of SCOPE_MIGRATION.split('--> statement-breakpoint')) await sql.unsafe(statement);
  });

  beforeAll(async () => { original = await estimateBody(); });
  afterAll(async () => { await setBody(original); });

  it('goes at the start of the paragraph with the Terms & Conditions link, once', async () => {
    await setBody('Hi {{firstName}},\n\nSign here:\n{{link}}\n\nOur Terms & Conditions are attached too. Read them online: {{termsUrl}}\n\nBest,\nJoe');
    await run();
    await run();
    expect(await estimateBody()).toBe('Hi {{firstName}},\n\nSign here:\n{{link}}\n\n{{scopeOfWork}}Our Terms & Conditions are attached too. Read them online: {{termsUrl}}\n\nBest,\nJoe');
  });

  it('otherwise follows the paragraph with the signing link', async () => {
    await setBody('Hi {{firstName}},\n\nSign here: {{link}}\n\nThanks,\nJoe');
    await run();
    expect(await estimateBody()).toBe('Hi {{firstName}},\n\nSign here: {{link}}\n\n{{scopeOfWork}}Thanks,\nJoe');
  });

  it('leaves a template that already shows the scope of work alone', async () => {
    const body = 'Hi,\n\n{{scopeOfWork}}\n\n{{link}}\n\nTerms: {{termsUrl}}';
    await setBody(body);
    await run();
    expect(await estimateBody()).toBe(body);
  });
});
