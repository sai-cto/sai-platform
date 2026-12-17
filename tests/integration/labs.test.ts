/**
 * SAI Labs (src/modules/labs): who may see and change what, the secret blocker on every save,
 * monitor runs with a fake network (incidents open and close; a healthy run writes nothing),
 * invoice drafting that is safe to press twice, and the archive guards. Made-up data only; fake
 * secrets are put together at run time so this file holds nothing shaped like a real key.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, test } from 'vitest';
import { activityLog } from '@/core/db/schema';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, ValidationError } from '@/core/errors';
import { archiveRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { assetEntity, clientEntity, invoiceEntity } from '@/modules/labs/entities';
import type { Probe } from '@/modules/labs/net';
import { P } from '@/modules/labs/permissions';
import { labsClients, labsIncidents, labsInvoices, labsMonitors, labsSweeps } from '@/modules/labs/schema';
import { addContact, createClient, getClient, listClients, updateReadme } from '@/modules/labs/services/clients';
import { addAsset, addVaultRef } from '@/modules/labs/services/estate';
import { addEngagement, addInvoice, draftRecurringInvoices, markSent, moneySummary, recordPayment } from '@/modules/labs/services/money';
import { addMonitor, addStandardMonitors, checkNow, scheduledSweep, sweepMonitors } from '@/modules/labs/services/monitors';
import { searchLabs } from '@/modules/labs/services/search';
import { loadToday } from '@/modules/labs/services/today';
import { ctxFor, USERS } from './helpers';

let tech: BusinessContext;
let techSandbox: BusinessContext;
let staff: BusinessContext;
let executive: BusinessContext;
let stranger: BusinessContext | null;

const run = `${Date.now()}`;
const fakeKey = () => `${'AK' + 'IA'}${'Q'.repeat(16)}`;
const client = (name: string, extra: Record<string, string> = {}) => ({ name, kind: 'business', status: 'active', owner: 'Example Engineer', backup: 'Example Developer', website: '', startedOn: '', ...extra });
const asset = (extra: Record<string, string>) => ({ kind: 'site', name: '', hostname: '', provider: '', accountOwner: 'client', url: '', vaultRefId: '', renewsOn: '', costCents: '', costInterval: '', owner: '', notes: '', ...extra });

beforeAll(async () => {
  tech = await ctxFor(USERS.tech, 'labs');
  techSandbox = await ctxFor(USERS.tech, 'labs', 'sandbox');
  staff = await ctxFor(USERS.labsStaff, 'labs');
  executive = await ctxFor(USERS.executive, 'labs');
  stranger = await ctxFor(USERS.cornStaff, 'labs').catch(() => null);
});

describe('who may do what', () => {
  test('the tech team can see everything, money included', async () => {
    await withScope(tech, P.moneyRead, (s) => moneySummary(s, '2026-12-17'));
    expect((await withScope(tech, P.clientsRead, (s) => listClients(s, {}))).length).toBeGreaterThan(0);
  });

  test('Labs staff run clients and the estate, but do not see money unless granted', async () => {
    const rows = await withScope(staff, P.clientsRead, (s) => listClients(s, { show: 'all' }));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.money === null)).toBe(true);
    await expect(withScope(staff, P.moneyRead, (s) => moneySummary(s, '2026-12-17'))).rejects.toBeInstanceOf(ForbiddenError);
    const detail = await withScope(staff, P.clientsRead, (s) => getClient(s, rows[0].id));
    expect(detail.canSeeMoney).toBe(false);
    expect(detail.engagements).toEqual([]);
    const today = await loadToday(staff);
    expect(today.can.money).toBe(false);
    expect(today.overdue).toEqual([]);
  });

  test('executives read everything and change nothing', async () => {
    await withScope(executive, P.moneyRead, (s) => moneySummary(s, '2026-12-17'));
    await expect(createClient(executive, client(`Exec ${run}`))).rejects.toBeInstanceOf(ForbiddenError);
  });

  test('people of another business have no way in', async () => {
    if (!stranger) return; // no membership at all: refused before a context exists
    await expect(withScope(stranger, P.clientsRead, (s) => listClients(s, {}))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('no secrets are ever stored', () => {
  test('a key in a README is refused, and the message does not repeat it', async () => {
    const c = await createClient(tech, client(`Readme ${run}`));
    const before = await withScope(tech, P.clientsRead, (s) => s.db.$count(activityLog, and(eq(activityLog.entityType, clientEntity.key), eq(activityLog.entityId, c.id))));
    const error = await updateReadme(tech, c.id, { readme: `Deploy key ${fakeKey()}` }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as Error).message).toContain('Dashlane');
    expect((error as Error).message).not.toContain(fakeKey());
    // Nothing reached the record or its permanent history.
    const after = await withScope(tech, P.clientsRead, (s) => s.db.$count(activityLog, and(eq(activityLog.entityType, clientEntity.key), eq(activityLog.entityId, c.id))));
    expect(after).toBe(before);
    expect((await withScope(tech, P.clientsRead, (s) => getClient(s, c.id))).client.readme).toBeNull();
  });

  test('a labelled password is refused anywhere a person types', async () => {
    await expect(createClient(tech, client(`Pw ${run}`, { website: 'https://example.com/?password=Hunter2Hunter2' }))).rejects.toBeInstanceOf(ValidationError);
    const c = await createClient(tech, client(`Contact ${run}`));
    await expect(addContact(tech, c.id, { name: 'Example Person', role: 'password: Hunter2!', email: '', phone: '', endsOn: '' })).rejects.toBeInstanceOf(ValidationError);
  });

  test('a Dashlane reference holds a pointer, never the login', async () => {
    const base = { clientId: '', label: 'Hosting', dashlaneCollection: 'Clients', heldBy: 'sai', sharedWith: '', owner: '', rotateEveryDays: '90', lastRotatedOn: '' };
    await expect(addVaultRef(tech, { ...base, dashlaneItem: fakeKey() })).rejects.toBeInstanceOf(ValidationError);
    await expect(addVaultRef(tech, { ...base, dashlaneItem: `Hosting ${run}`, sharedWith: 'pw: Tr0ub4dor&3' })).rejects.toBeInstanceOf(ValidationError);
    const ok = await addVaultRef(tech, { ...base, dashlaneItem: `Example · Hosting ${run}`, sharedWith: 'Password is in Dashlane, shared with the tech team' });
    expect(ok.dashlaneItem).toBe(`Example · Hosting ${run}`);
  });

  test('a monitor target with a login in it is refused', async () => {
    const c = await createClient(tech, client(`Mon ${run}`));
    const a = await addAsset(tech, c.id, asset({ name: `m${run}.example.com`, hostname: `m${run}.example.com` }));
    await expect(addMonitor(tech, a.id, { kind: 'http', target: `https://admin:hunter2@m${run}.example.com/`, path: '', contains: '' })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('monitors', () => {
  const host = `watch${run}.example.com`;
  let answer = 200;
  const probe: Probe = {
    http: async (url) => (url.includes(host) ? { status: answer, ms: 120, body: 'Example Domain' } : { status: 200, ms: 100, body: 'Example Domain' }),
    tls: async () => ({ validTo: '2030-01-01', authorized: true }),
    dns: async (name, type) => ({ values: type === 'TXT' && name.startsWith('_dmarc.') ? ['v=DMARC1; p=reject'] : type === 'TXT' ? ['v=spf1 -all'] : type === 'MX' ? ['10 mx.example.com'] : ['93.184.216.34'] }),
    rdap: async () => ({ expiresOn: '2030-01-01' }),
  };
  let monitorId = '';
  const monitor = () => withScope(techSandbox, P.estateRead, async (s) => (await s.db.select().from(labsMonitors).where(and(s.where(labsMonitors), eq(labsMonitors.id, monitorId))))[0]);
  const sweep = (at: Date) => withScope(techSandbox, P.estateWrite, (s) => sweepMonitors(s, at, probe));
  const incidents = () => withScope(techSandbox, P.estateRead, (s) => s.db.select().from(labsIncidents).where(and(s.where(labsIncidents), eq(labsIncidents.monitorId, monitorId))));

  beforeAll(async () => {
    const c = await createClient(techSandbox, client(`Watched ${run}`));
    const a = await addAsset(techSandbox, c.id, asset({ name: host, hostname: host }));
    expect(await addStandardMonitors(techSandbox, a.id)).toBe(2);
    await expect(addStandardMonitors(techSandbox, a.id)).rejects.toBeInstanceOf(ValidationError);
    monitorId = (await withScope(techSandbox, P.estateRead, (s) => s.db.select().from(labsMonitors).where(and(s.where(labsMonitors), eq(labsMonitors.assetId, a.id), eq(labsMonitors.kind, 'http')))))[0].id;
  });

  test('one failure is a warning; the second is down and opens an incident; recovery closes it', async () => {
    await sweep(new Date());
    expect((await monitor()).state).toBe('up');
    answer = 503;
    await sweep(new Date());
    expect(await monitor()).toMatchObject({ state: 'warn', failures: 1 });
    expect(await incidents()).toHaveLength(0);
    await sweep(new Date());
    expect(await monitor()).toMatchObject({ state: 'down', failures: 2, detail: 'Answered 503' });
    expect((await incidents()).filter((i) => !i.endedAt)).toHaveLength(1);
    answer = 200;
    await sweep(new Date());
    expect(await monitor()).toMatchObject({ state: 'up', failures: 0 });
    expect((await incidents()).filter((i) => !i.endedAt)).toHaveLength(0);
  });

  test('a healthy run changes nothing and writes nothing to the activity log', async () => {
    await sweep(new Date());
    const count = () => withScope(techSandbox, P.estateRead, (s) => s.db.$count(activityLog, eq(activityLog.entityId, monitorId)));
    const before = await count();
    const sweepsBefore = await withScope(techSandbox, P.estateRead, (s) => s.db.$count(labsSweeps, s.where(labsSweeps)));
    await sweep(new Date());
    expect(await count()).toBe(before);
    // No change and the last run is recent: no new run row either.
    expect(await withScope(techSandbox, P.estateRead, (s) => s.db.$count(labsSweeps, s.where(labsSweeps)))).toBe(sweepsBefore);
  });

  test('test mode never reaches the internet', async () => {
    await expect(checkNow(techSandbox, monitorId)).rejects.toBeInstanceOf(ValidationError);
    expect(await withScope(techSandbox, P.estateWrite, (s) => scheduledSweep(s, new Date()))).toBe('live only');
    // With a fake network, "check now" works and saves the result.
    expect(await checkNow(techSandbox, monitorId, probe)).toBe('up');
  });

  test('an asset with monitors cannot be removed', async () => {
    const row = await monitor();
    await expect(withScope(techSandbox, P.estateWrite, (s) => archiveRecord(s, assetEntity, row.assetId))).rejects.toThrow(/monitor/);
  });
});

describe('money', () => {
  test('drafting this month’s invoices is safe to press twice', async () => {
    const c = await createClient(techSandbox, client(`Plan ${run}`));
    await addEngagement(techSandbox, c.id, { kind: 'care_plan', name: 'Care plan', status: 'active', startedOn: '2026-01-01', endsOn: '', renewsOn: '', oneTimeCents: '', recurringCents: '75', interval: 'month', includedHours: '', hourlyRateCents: '' });
    const first = await draftRecurringInvoices(techSandbox);
    expect(first).toBeGreaterThanOrEqual(1);
    expect(await draftRecurringInvoices(techSandbox)).toBe(0);
    const mine = await withScope(techSandbox, P.moneyRead, (s) => s.db.select().from(labsInvoices).where(and(s.where(labsInvoices), eq(labsInvoices.clientId, c.id))));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ amountCents: 7500, status: 'draft' });
  });

  test('a yearly plan needs its renewal day; hourly work needs its rate', async () => {
    const c = await createClient(techSandbox, client(`Prices ${run}`));
    const base = { name: 'X', status: 'active', startedOn: '', endsOn: '', renewsOn: '', oneTimeCents: '', recurringCents: '', interval: '', includedHours: '', hourlyRateCents: '' };
    await expect(addEngagement(techSandbox, c.id, { ...base, kind: 'license', recurringCents: '600', interval: 'year' })).rejects.toBeInstanceOf(ValidationError);
    await expect(addEngagement(techSandbox, c.id, { ...base, kind: 'hourly' })).rejects.toBeInstanceOf(ValidationError);
  });

  test('sent, part paid, paid in full; a paid invoice stays', async () => {
    const c = await createClient(techSandbox, client(`Pay ${run}`));
    const inv = await addInvoice(techSandbox, c.id, { description: 'Security checkup', amountCents: '1200', externalRef: '' });
    expect(inv.number).toMatch(/^INV-\d{6}$/);
    await expect(recordPayment(techSandbox, inv.id, { amountCents: '', paidOn: '' })).rejects.toBeInstanceOf(ValidationError);
    await markSent(techSandbox, inv.id, { externalRef: 'BILL-1', seenStatus: 'draft' });
    await expect(markSent(techSandbox, inv.id, { externalRef: '', seenStatus: 'draft' })).rejects.toBeInstanceOf(ValidationError);
    expect(await recordPayment(techSandbox, inv.id, { amountCents: '200', paidOn: '' })).toBe('Part payment recorded.');
    await expect(recordPayment(techSandbox, inv.id, { amountCents: '5000', paidOn: '' })).rejects.toBeInstanceOf(ValidationError);
    expect(await recordPayment(techSandbox, inv.id, { amountCents: '', paidOn: '' })).toBe('Paid in full.');
    await expect(withScope(techSandbox, P.moneyWrite, (s) => archiveRecord(s, invoiceEntity, inv.id))).rejects.toThrow(/paid/);
  });
});

describe('clients', () => {
  test('names are unique, and the backup is not the owner', async () => {
    await createClient(tech, client(`Unique ${run}`));
    await expect(createClient(tech, client(`unique ${run}`))).rejects.toBeInstanceOf(ValidationError);
    await expect(createClient(tech, client(`Same ${run}`, { backup: 'Example Engineer' }))).rejects.toBeInstanceOf(ValidationError);
  });

  test('a client with assets in the estate cannot be archived', async () => {
    const c = await createClient(tech, client(`Keep ${run}`));
    await addAsset(tech, c.id, asset({ kind: 'domain', name: `keep${run}.example.com`, hostname: `keep${run}.example.com` }));
    await expect(withScope(tech, P.clientsWrite, (s) => archiveRecord(s, clientEntity, c.id))).rejects.toThrow(/asset/);
    const [row] = await withScope(tech, P.clientsRead, (s) => s.db.select().from(labsClients).where(and(s.where(labsClients), eq(labsClients.id, c.id))));
    expect(row.archivedAt).toBeNull();
  });

  test('search finds clients and estate by host', async () => {
    const hits = await searchLabs(tech, `keep${run}`, '/console/labs');
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe('a seeded database picks up a new business', () => {
  test('seedNewBusinesses adds nothing when every business is there, and runs again safely', async () => {
    const { seedNewBusinesses } = await import('@/seed/run');
    expect(await seedNewBusinesses({ demoEnvironments: ['sandbox'] })).toEqual([]);
    expect(await seedNewBusinesses({ demoEnvironments: ['sandbox'] })).toEqual([]);
  });
});
