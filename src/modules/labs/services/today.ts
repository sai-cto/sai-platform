/**
 * TODAY: everything that is broken, about to break, renewing, owed or forgotten, most urgent first.
 * Each list is loaded only for people who may see it.
 */
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { addDays, rotationDue } from '../rules';
import { labsAssets, labsClients, labsContacts, labsMonitors, labsVaultRefs } from '../schema';
import { loadSettings } from '../settings';
import { todayFor } from './common';
import { engagementRenewals, invoicesToDraft, overdueInvoices } from './money';
import { STALE_SWEEP_MS, expiringSoon, lastSweep } from './monitors';

export async function loadToday(ctx: BusinessContext, now: Date = new Date()) {
  const settings = await loadSettings(ctx);
  const today = todayFor(ctx, now);
  const estate = can(ctx, P.estateRead);
  const clients = can(ctx, P.clientsRead);
  const money = can(ctx, P.moneyRead);
  return withScope(ctx, P.deskRead, async (s) => {
    const m = labsMonitors;
    const broken = estate
      ? await s.db
          .select({ monitor: m, clientName: labsClients.name, assetName: labsAssets.name })
          .from(m)
          .innerJoin(labsClients, eq(labsClients.id, m.clientId))
          .innerJoin(labsAssets, eq(labsAssets.id, m.assetId))
          .where(and(s.where(m), s.where(labsAssets), eq(m.enabled, true), inArray(m.state, ['down', 'warn'])))
          .orderBy(sql`case ${m.state} when 'down' then 0 else 1 end`, asc(m.lastChangeAt))
      : [];
    const sweep = estate ? await lastSweep(s) : null;
    const monitorsOn = settings.monitorsOn && ctx.environment === 'live';
    const enabledMonitors = estate ? await s.db.$count(m, and(s.where(m), eq(m.enabled, true))) : 0;
    const schedulerStale = estate && monitorsOn && enabledMonitors > 0 && (!sweep || now.getTime() - sweep.ranAt.getTime() > STALE_SWEEP_MS);

    const expiring = estate ? (await expiringSoon(s, addDays(today, Math.max(settings.certWarnDays, settings.domainWarnDays)))).filter((e) => !broken.some((b) => b.monitor.id === e.monitor.id)) : [];
    const until = addDays(today, settings.renewalDays);
    const assetRenewals = estate
      ? await s.db
          .select({ asset: labsAssets, clientName: labsClients.name })
          .from(labsAssets)
          .innerJoin(labsClients, eq(labsClients.id, labsAssets.clientId))
          .where(and(s.where(labsAssets), s.where(labsClients), isNotNull(labsAssets.renewsOn), sql`${labsAssets.renewsOn} <= ${until}`))
          .orderBy(asc(labsAssets.renewsOn))
      : [];
    const vault = estate ? await s.db.select({ ref: labsVaultRefs, clientName: labsClients.name }).from(labsVaultRefs).leftJoin(labsClients, eq(labsClients.id, labsVaultRefs.clientId)).where(and(s.where(labsVaultRefs), isNotNull(labsVaultRefs.rotateEveryDays))) : [];
    const rotations = vault.map((v) => ({ ...v, due: rotationDue(v.ref) })).filter((v): v is typeof v & { due: string } => Boolean(v.due && v.due <= addDays(today, 14))).sort((a, b) => a.due.localeCompare(b.due));
    const noLogin = estate
      ? await s.db
          .select({ asset: labsAssets, clientName: labsClients.name })
          .from(labsAssets)
          .innerJoin(labsClients, eq(labsClients.id, labsAssets.clientId))
          .where(and(s.where(labsAssets), s.where(labsClients), isNull(labsAssets.vaultRefId), eq(labsAssets.accountOwner, 'sai'), inArray(labsAssets.kind, ['hosting', 'account', 'domain', 'dns', 'email', 'repo'])))
          .orderBy(asc(labsClients.name))
      : [];

    const quietBefore = addDays(today, -settings.quietClientDays);
    const quiet = clients
      ? await s.db.select().from(labsClients).where(and(s.where(labsClients), eq(labsClients.status, 'active'), or(isNull(labsClients.lastContactOn), lt(labsClients.lastContactOn, quietBefore)))).orderBy(sql`${labsClients.lastContactOn} nulls first`)
      : [];
    const unowned = clients ? await s.db.select().from(labsClients).where(and(s.where(labsClients), inArray(labsClients.status, ['active', 'paused']), or(isNull(labsClients.owner), isNull(labsClients.backup)))).orderBy(asc(labsClients.name)) : [];
    const termsEnded = clients
      ? await s.db
          .select({ contact: labsContacts, clientName: labsClients.name })
          .from(labsContacts)
          .innerJoin(labsClients, eq(labsClients.id, labsContacts.clientId))
          .where(and(s.where(labsContacts), s.where(labsClients), inArray(labsClients.status, ['active', 'paused']), isNotNull(labsContacts.endsOn), sql`${labsContacts.endsOn} <= ${addDays(today, 14)}`))
          .orderBy(asc(labsContacts.endsOn))
      : [];

    const overdue = money ? await overdueInvoices(s, today) : [];
    const toDraft = money ? await invoicesToDraft(s, today) : [];
    const planRenewals = money ? await engagementRenewals(s, today, settings.renewalDays) : [];

    return { today, settings, monitorsOn, schedulerStale, sweep, broken, expiring, assetRenewals, rotations, noLogin, quiet, unowned, termsEnded, overdue, toDraft, planRenewals, can: { estate, clients, money } };
  });
}
