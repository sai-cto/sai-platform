/**
 * The estate: every site, domain, DNS zone, email tenant, hosting account, repo, app and account we
 * built or manage, and the Dashlane references that say where their logins are.
 */
import { and, asc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { can } from '@/core/rbac/permissions';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { assetEntity, vaultRefEntity } from '../entities';
import { P } from '../permissions';
import { ACCOUNT_OWNERS, ASSET_KINDS, HELD_BY, addDays, monthlyCents, registrableDomain, rotationDue, worst } from '../rules';
import { labsAssets, labsClients, labsMonitors, labsVaultRefs } from '../schema';
import type { AssetKind, MonitorState } from '../types';
import { check, choice, containsPattern, countField, dayField, findRow, hostnameField, linkField, moneyField, optionalChoice, requireUnchanged, requiredText, textField, todayFor } from './common';

export type AssetRow = typeof labsAssets.$inferSelect;
export type VaultRefRow = typeof labsVaultRefs.$inferSelect;
export type AssetFilter = { kind?: string; provider?: string; owner?: string; show?: string; q?: string };

const a = labsAssets;

function assetWhere(s: Scope, f: AssetFilter, today: string): SQL | undefined {
  const pattern = f.q?.trim() ? containsPattern(f.q) : null;
  return and(
    s.where(a),
    s.where(labsClients),
    ASSET_KINDS.some((k) => k.key === f.kind) ? eq(a.kind, f.kind as AssetKind) : undefined,
    f.provider ? eq(a.provider, f.provider) : undefined,
    f.owner === 'sai' || f.owner === 'client' ? eq(a.accountOwner, f.owner) : undefined,
    f.show === 'renewing' ? and(sql`${a.renewsOn} >= ${today}`, sql`${a.renewsOn} <= ${addDays(today, 60)}`) : undefined,
    f.show === 'no-login' ? and(isNull(a.vaultRefId), inArray(a.kind, ['hosting', 'account', 'domain', 'dns', 'email', 'repo'])) : undefined,
    pattern ? or(ilike(a.name, pattern), ilike(a.hostname, pattern), ilike(a.provider, pattern), ilike(labsClients.name, pattern)) : undefined,
  );
}

export type AssetListRow = { asset: AssetRow; clientName: string; vault: string | null; monitors: { state: MonitorState; total: number } };

export async function listAssets(s: Scope, f: AssetFilter, today: string): Promise<AssetListRow[]> {
  const rows = await s.db
    .select({ asset: a, clientName: labsClients.name, vault: labsVaultRefs.dashlaneItem })
    .from(a)
    .innerJoin(labsClients, eq(labsClients.id, a.clientId))
    .leftJoin(labsVaultRefs, and(eq(labsVaultRefs.id, a.vaultRefId), isNull(labsVaultRefs.archivedAt)))
    .where(assetWhere(s, f, today))
    .orderBy(asc(labsClients.name), asc(a.kind), asc(a.name))
    .limit(1000);
  const monitors = rows.length ? await s.db.select({ assetId: labsMonitors.assetId, state: labsMonitors.state }).from(labsMonitors).where(and(s.where(labsMonitors), eq(labsMonitors.enabled, true), inArray(labsMonitors.assetId, rows.map((r) => r.asset.id)))) : [];
  return rows.map((r) => {
    const own = monitors.filter((m) => m.assetId === r.asset.id).map((m) => m.state);
    return { ...r, monitors: { state: own.length ? worst(own) : 'unknown', total: own.length } };
  });
}

/**
 * The providers we depend on, with how many assets and clients sit on each: when a provider has
 * an outage or an account problem, this is who is affected.
 */
export async function providerExposure(s: Scope) {
  const rows = await s.db
    .select({ provider: a.provider, assets: sql<number>`count(*)::int`, clients: sql<number>`count(distinct ${a.clientId})::int`, ours: sql<number>`count(*) filter (where ${a.accountOwner} = 'sai')::int` })
    .from(a)
    .innerJoin(labsClients, eq(labsClients.id, a.clientId))
    .where(and(s.where(a), s.where(labsClients), sql`${a.provider} is not null`))
    .groupBy(a.provider)
    .orderBy(sql`count(distinct ${a.clientId}) desc`, asc(a.provider));
  return rows.map((r) => ({ ...r, provider: r.provider ?? '' }));
}

export async function assetCounts(s: Scope, today: string) {
  const groups = await s.db.select({ kind: a.kind, n: sql<number>`count(*)::int` }).from(a).innerJoin(labsClients, eq(labsClients.id, a.clientId)).where(and(s.where(a), s.where(labsClients))).groupBy(a.kind);
  const by = Object.fromEntries(groups.map((g) => [g.kind, g.n])) as Record<string, number>;
  const renewing = await s.db.select({ n: sql<number>`count(*)::int` }).from(a).innerJoin(labsClients, eq(labsClients.id, a.clientId)).where(assetWhere(s, { show: 'renewing' }, today));
  const noLogin = await s.db.select({ n: sql<number>`count(*)::int` }).from(a).innerJoin(labsClients, eq(labsClients.id, a.clientId)).where(assetWhere(s, { show: 'no-login' }, today));
  return { ...by, all: groups.reduce((n, g) => n + g.n, 0), renewing: renewing[0]?.n ?? 0, 'no-login': noLogin[0]?.n ?? 0 } as Record<string, number>;
}

/** One asset, its client, its Dashlane reference, its monitors, and its relatives (same domain). */
export async function getAsset(s: Scope, id: string) {
  const asset = await findRow(s, a, id, 'asset');
  const client = await findRow(s, labsClients, asset.clientId, 'client');
  const vault = asset.vaultRefId ? ((await s.db.select().from(labsVaultRefs).where(and(s.where(labsVaultRefs), eq(labsVaultRefs.id, asset.vaultRefId))))[0] ?? null) : null;
  const monitors = await s.db.select().from(labsMonitors).where(and(s.where(labsMonitors), eq(labsMonitors.assetId, id))).orderBy(asc(labsMonitors.kind));
  const domain = registrableDomain(asset.hostname ?? asset.name);
  const others = await s.db.select().from(a).where(and(s.where(a), eq(a.clientId, asset.clientId), sql`${a.id} <> ${id}`));
  const related = domain ? others.filter((o) => registrableDomain(o.hostname ?? o.name) === domain) : [];
  return { asset, client, vault, monitors, related, domain, monthlyCostCents: monthlyCents(asset.costCents, asset.costInterval) };
}

/** The Dashlane references an asset of this client may point at: the client's own and SAI's. */
export async function vaultChoices(s: Scope, clientId: string): Promise<VaultRefRow[]> {
  return s.db.select().from(labsVaultRefs).where(and(s.where(labsVaultRefs), or(eq(labsVaultRefs.clientId, clientId), isNull(labsVaultRefs.clientId)))).orderBy(asc(labsVaultRefs.label));
}

export async function providerNames(s: Scope): Promise<string[]> {
  const rows = await s.db.selectDistinct({ p: a.provider }).from(a).where(and(s.where(a), sql`${a.provider} is not null`)).orderBy(asc(a.provider));
  return rows.map((r) => r.p ?? '').filter(Boolean);
}

// ---- changes --------------------------------------------------------------------------------------

const assetFields = z.object({
  kind: choice(ASSET_KINDS.map((k) => k.key), 'Choose what kind of asset this is.'),
  name: requiredText('The name', 160),
  hostname: hostnameField,
  provider: textField('The provider', 80),
  accountOwner: choice(ACCOUNT_OWNERS.map((k) => k.key), 'Choose whose account it is in.'),
  url: linkField('The link'),
  vaultRefId: z.string().trim().transform((v) => v || null),
  renewsOn: dayField,
  costCents: moneyField('The cost'),
  costInterval: optionalChoice(['month', 'year'] as const, 'Choose monthly or yearly.'),
  owner: textField('The owner’s name', 80),
  notes: textField('The notes', 4000),
});

async function checkAsset(s: Scope, clientId: string, input: z.infer<typeof assetFields>) {
  if (input.vaultRefId) {
    const ref = await findRow(s, labsVaultRefs, input.vaultRefId, 'Dashlane reference');
    if (ref.clientId && ref.clientId !== clientId) throw new ValidationError('That Dashlane reference belongs to another client.');
  }
  if (input.costCents && !input.costInterval) throw new ValidationError('Choose whether the cost is per month or per year.');
  if (['site', 'app'].includes(input.kind) && !input.hostname) throw new ValidationError('A website or app needs the hostname it answers on.');
  return { ...input, costInterval: input.costCents ? input.costInterval : null };
}

export async function addAsset(ctx: BusinessContext, clientId: string, raw: unknown): Promise<AssetRow> {
  const input = check(assetFields, raw);
  return withScope(ctx, P.estateWrite, async (s) => {
    await findRow(s, labsClients, clientId, 'client');
    return createRecord(s, assetEntity, { ...(await checkAsset(s, clientId, input)), clientId });
  });
}

export async function updateAsset(ctx: BusinessContext, id: string, raw: unknown): Promise<AssetRow> {
  const { seenAt, ...input } = check(assetFields.extend({ seenAt: z.string().optional() }), raw);
  return withScope(ctx, P.estateWrite, async (s) => {
    const row = await findRow(s, a, id, 'asset');
    requireUnchanged(row, seenAt);
    return updateRecord(s, assetEntity, id, await checkAsset(s, row.clientId, input));
  });
}

export async function removeAsset(ctx: BusinessContext, id: string): Promise<string> {
  return withScope(ctx, P.estateWrite, async (s) => {
    const row = await findRow(s, a, id, 'asset');
    await archiveRecord(s, assetEntity, id);
    return row.clientId;
  });
}

// ---- Dashlane references --------------------------------------------------------------------------

const vaultFields = z.object({
  clientId: z.string().trim().transform((v) => v || null),
  label: requiredText('What it opens', 120),
  dashlaneItem: requiredText('The Dashlane item’s name', 160),
  dashlaneCollection: textField('The Dashlane collection', 120),
  heldBy: choice(HELD_BY.map((k) => k.key), 'Choose who holds it.'),
  sharedWith: textField('Who it is shared with', 400),
  owner: textField('The owner’s name', 80),
  rotateEveryDays: countField('Rotate every', 3650),
  lastRotatedOn: dayField,
});

export async function addVaultRef(ctx: BusinessContext, raw: unknown): Promise<VaultRefRow> {
  const input = check(vaultFields, raw);
  return withScope(ctx, P.estateWrite, async (s) => {
    if (input.clientId) await findRow(s, labsClients, input.clientId, 'client');
    if (input.lastRotatedOn && input.lastRotatedOn > todayFor(ctx)) throw new ValidationError('The last rotation cannot be in the future.');
    return createRecord(s, vaultRefEntity, input);
  });
}

export async function updateVaultRef(ctx: BusinessContext, id: string, raw: unknown): Promise<VaultRefRow> {
  const { seenAt, ...input } = check(vaultFields.extend({ seenAt: z.string().optional() }), raw);
  return withScope(ctx, P.estateWrite, async (s) => {
    const row = await findRow(s, labsVaultRefs, id, 'Dashlane reference');
    requireUnchanged(row, seenAt);
    if (input.clientId) await findRow(s, labsClients, input.clientId, 'client');
    if (input.clientId !== row.clientId) {
      const pointing = await s.db.select({ clientId: a.clientId }).from(a).where(and(s.where(a), eq(a.vaultRefId, id)));
      if (input.clientId && pointing.some((p) => p.clientId !== input.clientId)) throw new ValidationError('Assets of another client point at this reference. Change them first.');
    }
    return updateRecord(s, vaultRefEntity, id, input);
  });
}

/** "Rotated today": the password was changed in Dashlane (the console never sees it). */
export async function markRotated(ctx: BusinessContext, id: string): Promise<void> {
  await withScope(ctx, P.estateWrite, async (s) => {
    await findRow(s, labsVaultRefs, id, 'Dashlane reference');
    await updateRecord(s, vaultRefEntity, id, { lastRotatedOn: todayFor(ctx) });
  });
}

export type VaultListRow = { ref: VaultRefRow; clientName: string | null; assets: number; due: string | null };

export async function listVaultRefs(s: Scope, f: { show?: string; q?: string }, today: string): Promise<VaultListRow[]> {
  const v = labsVaultRefs;
  const pattern = f.q?.trim() ? containsPattern(f.q) : null;
  const rows = await s.db
    .select({ ref: v, clientName: labsClients.name })
    .from(v)
    .leftJoin(labsClients, and(eq(labsClients.id, v.clientId), isNull(labsClients.archivedAt)))
    .where(and(s.where(v), pattern ? or(ilike(v.label, pattern), ilike(v.dashlaneItem, pattern), ilike(v.dashlaneCollection, pattern), ilike(v.sharedWith, pattern), ilike(labsClients.name, pattern)) : undefined))
    .orderBy(sql`${labsClients.name} nulls first`, asc(v.label));
  const used = rows.length ? await s.db.select({ id: a.vaultRefId, n: sql<number>`count(*)::int` }).from(a).where(and(s.where(a), inArray(a.vaultRefId, rows.map((r) => r.ref.id)))).groupBy(a.vaultRefId) : [];
  const all = rows.map((r) => ({ ...r, assets: used.find((u) => u.id === r.ref.id)?.n ?? 0, due: rotationDue(r.ref) }));
  if (f.show === 'due') return all.filter((r) => r.due && r.due <= addDays(today, 14));
  if (f.show === 'ours') return all.filter((r) => !r.ref.clientId);
  return all;
}

export async function getVaultRef(s: Scope, id: string) {
  const ref = await findRow(s, labsVaultRefs, id, 'Dashlane reference');
  const client = ref.clientId ? ((await s.db.select().from(labsClients).where(and(s.where(labsClients, 'include'), eq(labsClients.id, ref.clientId))))[0] ?? null) : null;
  const assets = can(s.ctx, P.estateRead) ? await s.db.select().from(a).where(and(s.where(a), eq(a.vaultRefId, id))).orderBy(asc(a.name)) : [];
  return { ref, client, assets, due: rotationDue(ref) };
}

export async function clientChoices(s: Scope) {
  return s.db.select({ id: labsClients.id, name: labsClients.name }).from(labsClients).where(s.where(labsClients)).orderBy(asc(labsClients.name));
}
