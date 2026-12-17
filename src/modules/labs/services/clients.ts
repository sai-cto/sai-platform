/** Clients: the list with what we run and earn for each, one client's whole picture, and changes. */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { can } from '@/core/rbac/permissions';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { clientEntity, contactEntity, noteEntity } from '../entities';
import { P } from '../permissions';
import { CLIENT_KINDS, CLIENT_STATUSES, NOTE_KINDS, engagementMrr, isContact, lineOf, owedCents, worst } from '../rules';
import { labsAssets, labsClients, labsContacts, labsEngagements, labsInvoices, labsMonitors, labsNotes, labsVaultRefs } from '../schema';
import type { ClientStatus, MonitorState, ServiceLine } from '../types';
import { check, choice, containsPattern, dayField, findRow, linkField, requireUnchanged, requiredText, teamNames, textField, todayFor } from './common';

export type ClientRow = typeof labsClients.$inferSelect;
export type ContactRow = typeof labsContacts.$inferSelect;
export type NoteRow = typeof labsNotes.$inferSelect;

export type ClientFilter = { show?: string; q?: string; owner?: string };

const c = labsClients;

function filterWhere(s: Scope, f: ClientFilter): SQL | undefined {
  const pattern = f.q?.trim() ? containsPattern(f.q) : null;
  const show = f.show ?? 'current';
  return and(
    s.where(c),
    show === 'current' ? inArray(c.status, ['active', 'paused', 'prospect']) : show === 'all' ? undefined : show === 'unowned' ? and(inArray(c.status, ['active', 'paused']), or(isNull(c.owner), isNull(c.backup))) : CLIENT_STATUSES.some((x) => x.key === show) ? eq(c.status, show as ClientStatus) : undefined,
    f.owner ? or(eq(c.owner, f.owner), eq(c.backup, f.owner)) : undefined,
    pattern ? or(ilike(c.name, pattern), ilike(c.website, pattern), ilike(c.owner, pattern)) : undefined,
  );
}

export type ClientSummary = ClientRow & {
  assets: number;
  monitors: { state: MonitorState; down: number; warn: number; total: number };
  /** Only for people who may see money. */
  money: { mrrCents: number; owedCents: number; lines: ServiceLine[] } | null;
};

/** The list, with each client's estate size, monitor health and (for money people) revenue. */
export async function listClients(s: Scope, f: ClientFilter): Promise<ClientSummary[]> {
  const rows = await s.db.select().from(c).where(filterWhere(s, f)).orderBy(sql`case ${c.status} when 'active' then 0 when 'paused' then 1 when 'prospect' then 2 else 3 end`, asc(c.name)).limit(500);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const assets = await s.db.select({ clientId: labsAssets.clientId, n: sql<number>`count(*)::int` }).from(labsAssets).where(and(s.where(labsAssets), inArray(labsAssets.clientId, ids))).groupBy(labsAssets.clientId);
  const monitors = await s.db.select({ clientId: labsMonitors.clientId, state: labsMonitors.state, n: sql<number>`count(*)::int` }).from(labsMonitors).where(and(s.where(labsMonitors), eq(labsMonitors.enabled, true), inArray(labsMonitors.clientId, ids))).groupBy(labsMonitors.clientId, labsMonitors.state);
  const money = can(s.ctx, P.moneyRead);
  const engagements = money ? await s.db.select().from(labsEngagements).where(and(s.where(labsEngagements), inArray(labsEngagements.clientId, ids))) : [];
  const invoices = money ? await s.db.select().from(labsInvoices).where(and(s.where(labsInvoices), eq(labsInvoices.status, 'sent'), inArray(labsInvoices.clientId, ids))) : [];
  return rows.map((row) => {
    const mine = monitors.filter((m) => m.clientId === row.id);
    const states = mine.map((m) => m.state);
    const count = (state: MonitorState) => mine.filter((m) => m.state === state).reduce((n, m) => n + m.n, 0);
    const own = engagements.filter((e) => e.clientId === row.id);
    return {
      ...row,
      assets: assets.find((a) => a.clientId === row.id)?.n ?? 0,
      monitors: { state: states.length ? worst(states) : 'unknown', down: count('down'), warn: count('warn'), total: mine.reduce((n, m) => n + m.n, 0) },
      money: money
        ? {
            mrrCents: own.reduce((n, e) => n + engagementMrr(e), 0),
            owedCents: invoices.filter((i) => i.clientId === row.id).reduce((n, i) => n + owedCents(i), 0),
            lines: [...new Set(own.filter((e) => e.status === 'active').map((e) => lineOf(e.kind)))],
          }
        : null,
    };
  });
}

export async function clientCounts(s: Scope): Promise<Record<string, number>> {
  const groups = await s.db.select({ status: c.status, n: sql<number>`count(*)::int` }).from(c).where(s.where(c)).groupBy(c.status);
  const by = Object.fromEntries(groups.map((g) => [g.status, g.n]));
  const unowned = await s.db.$count(c, and(s.where(c), inArray(c.status, ['active', 'paused']), or(isNull(c.owner), isNull(c.backup))));
  return { ...by, current: (by.active ?? 0) + (by.paused ?? 0) + (by.prospect ?? 0), all: groups.reduce((n, g) => n + g.n, 0), unowned };
}

/** Everything about one client that this person may see. */
export async function getClient(s: Scope, id: string) {
  const client = await findRow(s, c, id, 'client');
  const where = <T extends typeof labsContacts | typeof labsNotes | typeof labsAssets | typeof labsVaultRefs | typeof labsMonitors>(t: T) => and(s.where(t), eq(t.clientId, id));
  const contacts = await s.db.select().from(labsContacts).where(where(labsContacts)).orderBy(desc(labsContacts.isPrimary), asc(labsContacts.name));
  const notes = await s.db.select().from(labsNotes).where(where(labsNotes)).orderBy(desc(labsNotes.createdAt)).limit(100);
  const estate = can(s.ctx, P.estateRead);
  const assets = estate ? await s.db.select().from(labsAssets).where(where(labsAssets)).orderBy(asc(labsAssets.kind), asc(labsAssets.name)) : [];
  const monitors = estate ? await s.db.select().from(labsMonitors).where(where(labsMonitors)) : [];
  const vault = estate ? await s.db.select().from(labsVaultRefs).where(where(labsVaultRefs)).orderBy(asc(labsVaultRefs.label)) : [];
  const money = can(s.ctx, P.moneyRead);
  const engagements = money ? await s.db.select().from(labsEngagements).where(and(s.where(labsEngagements), eq(labsEngagements.clientId, id))).orderBy(sql`case ${labsEngagements.status} when 'active' then 0 when 'proposed' then 1 when 'paused' then 2 else 3 end`, asc(labsEngagements.name)) : [];
  const invoices = money ? await s.db.select().from(labsInvoices).where(and(s.where(labsInvoices), eq(labsInvoices.clientId, id))).orderBy(desc(labsInvoices.number)).limit(24) : [];
  return { client, contacts, notes, assets, monitors, vault, engagements, invoices, canSeeEstate: estate, canSeeMoney: money };
}

/** Names already used as owners anywhere in Labs, for the owner pickers. */
export async function ownerNames(s: Scope): Promise<(string | null)[]> {
  const owners = await s.db.selectDistinct({ n: c.owner }).from(c).where(s.where(c));
  const backups = await s.db.selectDistinct({ n: c.backup }).from(c).where(s.where(c));
  const assets = await s.db.selectDistinct({ n: labsAssets.owner }).from(labsAssets).where(s.where(labsAssets));
  return [...owners, ...backups, ...assets].map((r) => r.n);
}

export async function teamFor(ctx: BusinessContext): Promise<string[]> {
  return teamNames(ctx, await withScope(ctx, P.clientsRead, ownerNames));
}

// ---- changes --------------------------------------------------------------------------------------

const person = (label: string) => textField(label, 80);
const clientFields = z.object({
  name: requiredText('The client’s name', 120),
  kind: choice(CLIENT_KINDS.map((k) => k.key), 'Choose what kind of client this is.'),
  status: choice(CLIENT_STATUSES.map((k) => k.key), 'Choose a status.'),
  owner: person('The owner’s name'),
  backup: person('The backup’s name'),
  website: linkField('The website'),
  startedOn: dayField,
});
const sameName = (s: Scope, name: string, not?: string) => s.db.$count(c, and(s.where(c), sql`lower(${c.name}) = lower(${name})`, not ? sql`${c.id} <> ${not}` : undefined));

export async function createClient(ctx: BusinessContext, raw: unknown): Promise<ClientRow> {
  const input = check(clientFields, raw);
  return withScope(ctx, P.clientsWrite, async (s) => {
    if (await sameName(s, input.name)) throw new ValidationError('There is already a client with that name.');
    if (input.owner && input.owner === input.backup) throw new ValidationError('The backup must be someone other than the owner.');
    return createRecord(s, clientEntity, { ...input, startedOn: input.startedOn ?? (input.status === 'active' ? todayFor(ctx) : null) });
  });
}

export async function updateClient(ctx: BusinessContext, id: string, raw: unknown): Promise<ClientRow> {
  const { seenAt, ...input } = check(clientFields.extend({ seenAt: z.string().optional() }), raw);
  return withScope(ctx, P.clientsWrite, async (s) => {
    const row = await findRow(s, c, id, 'client');
    requireUnchanged(row, seenAt);
    if (await sameName(s, input.name, id)) throw new ValidationError('There is already a client with that name.');
    if (input.owner && input.owner === input.backup) throw new ValidationError('The backup must be someone other than the owner.');
    return updateRecord(s, clientEntity, id, input);
  });
}

export async function updateReadme(ctx: BusinessContext, id: string, raw: unknown): Promise<void> {
  const { readme, seenAt } = check(z.object({ readme: textField('The README', 20000), seenAt: z.string().optional() }), raw);
  await withScope(ctx, P.clientsWrite, async (s) => {
    const row = await findRow(s, c, id, 'client');
    requireUnchanged(row, seenAt);
    await updateRecord(s, clientEntity, id, { readme });
  });
}

/** A call, meeting or email also moves the client's "last contact" to today. */
export async function addNote(ctx: BusinessContext, clientId: string, raw: unknown): Promise<void> {
  const input = check(z.object({ kind: choice(NOTE_KINDS.map((k) => k.key), 'Choose what kind of entry this is.'), body: requiredText('The note', 4000) }), raw);
  await withScope(ctx, P.clientsWrite, async (s) => {
    const client = await findRow(s, c, clientId, 'client');
    await createRecord(s, noteEntity, { clientId, kind: input.kind, body: input.body, authorName: ctx.actor.name });
    const today = todayFor(ctx);
    if (isContact(input.kind) && (client.lastContactOn ?? '') < today) await updateRecord(s, clientEntity, clientId, { lastContactOn: today });
  });
}

const contactFields = z.object({
  name: requiredText('The contact’s name', 120),
  role: textField('The role', 120),
  email: z.string().trim().max(200).refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'That email address does not look right.').transform((v) => v.toLowerCase() || null),
  phone: textField('The phone number', 40),
  isPrimary: z.string().optional().transform((v) => v === 'on'),
  isBilling: z.string().optional().transform((v) => v === 'on'),
  endsOn: dayField,
});

/** One primary contact per client: marking a new one takes the mark from the old one. */
async function clearPrimary(s: Scope, clientId: string, not?: string): Promise<void> {
  const others = await s.db.select({ id: labsContacts.id }).from(labsContacts).where(and(s.where(labsContacts), eq(labsContacts.clientId, clientId), eq(labsContacts.isPrimary, true)));
  for (const o of others) if (o.id !== not) await updateRecord(s, contactEntity, o.id, { isPrimary: false });
}

export async function addContact(ctx: BusinessContext, clientId: string, raw: unknown): Promise<void> {
  const input = check(contactFields, raw);
  await withScope(ctx, P.clientsWrite, async (s) => {
    await findRow(s, c, clientId, 'client');
    if (input.isPrimary) await clearPrimary(s, clientId);
    await createRecord(s, contactEntity, { ...input, clientId });
  });
}

export async function updateContact(ctx: BusinessContext, id: string, raw: unknown): Promise<void> {
  const input = check(contactFields, raw);
  await withScope(ctx, P.clientsWrite, async (s) => {
    const row = await findRow(s, labsContacts, id, 'contact');
    if (input.isPrimary) await clearPrimary(s, row.clientId, id);
    await updateRecord(s, contactEntity, id, input);
  });
}

export async function removeContact(ctx: BusinessContext, id: string): Promise<void> {
  await withScope(ctx, P.clientsWrite, async (s) => {
    await findRow(s, labsContacts, id, 'contact');
    await archiveRecord(s, contactEntity, id);
  });
}
