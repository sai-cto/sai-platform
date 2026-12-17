/**
 * Today: what needs a person, in the order it matters. Each list holds the first few and the full
 * count, and links to the page with the rest. A list is null when the person may not see it.
 */
import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { addDays } from '../rules';
import { cornAds, cornDedications } from '../schema';
import { loadSettings } from '../settings';
import type { AdRow } from './ads';
import { datedItems, type DatedItem } from './calendar';
import { todayFor } from './common';
import { unmatchedResponses, type DedicationRow } from './dedications';

const SHOWN = 5;
export type Short<T> = { rows: T[]; total: number };

const short = <T>(rows: T[]): Short<T> => ({ rows: rows.slice(0, SHOWN), total: rows.length });

async function dedicationLists(s: Scope, today: string, newOrderDays: number) {
  const t = cornDedications;
  const active = and(s.where(t), eq(t.canceledInShopify, false));
  const oldestFirst = [asc(t.paidOn), asc(t.orderNumber)];
  const fresh = and(active, isNull(t.assignee), inArray(t.stage, ['paid', 'form_submitted']), gte(t.paidOn, addDays(today, -newOrderDays)));
  const missing = and(active, eq(t.stage, 'paid'), eq(t.formSubmitted, false));
  const ready = and(active, eq(t.stage, 'form_submitted'));
  return {
    fresh: { rows: await s.db.select().from(t).where(fresh).orderBy(desc(t.paidOn), desc(t.orderNumber)).limit(SHOWN), total: await s.db.$count(t, fresh) } satisfies Short<DedicationRow>,
    missing: { rows: await s.db.select().from(t).where(missing).orderBy(...oldestFirst).limit(SHOWN), total: await s.db.$count(t, missing) } satisfies Short<DedicationRow>,
    ready: { rows: await s.db.select().from(t).where(ready).orderBy(asc(t.formSubmittedOn), ...oldestFirst).limit(SHOWN), total: await s.db.$count(t, ready) } satisfies Short<DedicationRow>,
    unmatched: (await unmatchedResponses(s)).length,
  };
}

async function adsMissingFiles(s: Scope): Promise<Short<AdRow>> {
  const where = and(s.where(cornAds), eq(cornAds.canceledInShopify, false), eq(cornAds.stage, 'paid'));
  return { rows: await s.db.select().from(cornAds).where(where).orderBy(asc(cornAds.paidOn)).limit(SHOWN), total: await s.db.$count(cornAds, where) };
}

export type TodayData = {
  today: string;
  formDeadline: string | null;
  dedications: Awaited<ReturnType<typeof dedicationLists>> | null;
  ads: Short<AdRow> | null;
  late: Short<DatedItem>;
  thisWeek: Short<DatedItem>;
};

export async function loadToday(ctx: BusinessContext, now: Date = new Date()): Promise<TodayData> {
  const today = todayFor(ctx, now);
  const settings = await loadSettings(ctx);
  return withScope(ctx, P.deskRead, async (s) => {
    const open = (await datedItems(s, { from: null, to: addDays(today, 7) })).filter((i) => !i.done && i.key !== 'form');
    return {
      today,
      formDeadline: settings.formDeadline || null,
      dedications: can(ctx, P.dedicationsRead) ? await dedicationLists(s, today, settings.newOrderDays) : null,
      ads: can(ctx, P.adsRead) ? await adsMissingFiles(s) : null,
      late: short(open.filter((i) => i.date < today)),
      thisWeek: short(open.filter((i) => i.date >= today)),
    };
  });
}
