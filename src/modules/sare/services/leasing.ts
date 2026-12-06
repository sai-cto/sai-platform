/** Leasing for next year: the vacancy board, applications and showings. */
import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { applicationEntity } from '../entities';
import { P } from '../permissions';
import { sareApplications, sareShowings, sareUnits, type ApplicationStatus } from '../schema';
import { OPEN_APPLICATION_STATUSES } from './dashboard';
import { PAGE_SIZE, requireId } from './leases';

export const APPLICATION_STATUSES: ApplicationStatus[] = ['new', 'in_review', 'decision_pending', 'approved', 'denied', 'canceled', 'converting', 'converted'];

export type ApplicationFilter = { status?: string; q?: string; group?: string; page: number };

/**
 * Applications, newest first. Roommates who applied together share a group; a co-signer's
 * application names the student it is for. "open" (the default) = still in progress.
 */
export async function listApplications(s: Scope, filter: ApplicationFilter) {
  const statusWhere = filter.status === 'all' ? undefined : (APPLICATION_STATUSES as string[]).includes(filter.status ?? '') ? eq(sareApplications.status, filter.status as ApplicationStatus) : inArray(sareApplications.status, [...OPEN_APPLICATION_STATUSES]);
  const q = filter.q?.trim();
  const where = and(s.where(sareApplications), statusWhere, filter.group ? eq(sareApplications.groupRef, filter.group) : undefined, q ? or(ilike(sareApplications.applicant, `%${q}%`), ilike(sareApplications.cosignerFor, `%${q}%`), ilike(sareUnits.name, `%${q}%`)) : undefined);
  const [rows, [count], counts] = await Promise.all([
    s.db.select({ application: sareApplications, unitName: sareUnits.name }).from(sareApplications).leftJoin(sareUnits, eq(sareUnits.id, sareApplications.unitId)).where(where).orderBy(sql`${sareApplications.receivedAt} desc nulls last`, asc(sareApplications.id)).limit(PAGE_SIZE).offset((filter.page - 1) * PAGE_SIZE),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareApplications).leftJoin(sareUnits, eq(sareUnits.id, sareApplications.unitId)).where(where),
    s.db.select({ status: sareApplications.status, n: sql<number>`count(*)::int` }).from(sareApplications).where(s.where(sareApplications)).groupBy(sareApplications.status),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Partial<Record<ApplicationStatus, number>>;
  return { rows, total: count.n, byStatus, openCount: counts.filter((c) => (OPEN_APPLICATION_STATUSES as readonly string[]).includes(c.status)).reduce((sum, c) => sum + c.n, 0), allCount: counts.reduce((sum, c) => sum + c.n, 0) };
}

/** Showings: those still ahead first (soonest at the top), then the most recent past ones. */
export async function listShowings(s: Scope, filter: { when?: string; page: number }, now: Date = new Date()) {
  const ahead = filter.when !== 'past';
  const where = and(s.where(sareShowings), ahead ? gte(sareShowings.at, now) : lt(sareShowings.at, now));
  const [rows, [count], [aheadCount]] = await Promise.all([
    s.db.select({ showing: sareShowings, unitName: sareUnits.name }).from(sareShowings).leftJoin(sareUnits, eq(sareUnits.id, sareShowings.unitId)).where(where).orderBy(ahead ? sareShowings.at : desc(sareShowings.at), asc(sareShowings.id)).limit(PAGE_SIZE).offset((filter.page - 1) * PAGE_SIZE),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareShowings).where(where),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareShowings).where(and(s.where(sareShowings), gte(sareShowings.at, now))),
  ]);
  return { rows, total: count.n, aheadCount: aheadCount.n };
}

/** Showings per month of the year, all years together: when prospects come looking. */
export async function showingsByMonth(s: Scope): Promise<number[]> {
  const rows = await s.db.select({ month: sql<number>`extract(month from ${sareShowings.at} at time zone 'America/New_York')::int`, n: sql<number>`count(*)::int` }).from(sareShowings).where(and(s.where(sareShowings), sql`${sareShowings.at} is not null`)).groupBy(sql`1`);
  const out = Array.from({ length: 12 }, () => 0);
  for (const row of rows) out[row.month - 1] = row.n;
  return out;
}

const statusInput = z.enum(['new', 'in_review', 'decision_pending', 'approved', 'denied', 'canceled']);

/** A manager's decision on an application. Once a lease is being made from it, the decision is final. */
export function setApplicationStatus(ctx: BusinessContext, id: string, raw: unknown) {
  const parsed = statusInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Choose a status from the list.');
  requireId(id, 'application');
  return withScope(ctx, P.leasingWrite, async (s) => {
    const [current] = await s.db.select({ status: sareApplications.status }).from(sareApplications).where(and(s.where(sareApplications), eq(sareApplications.id, id)));
    if (!current) throw new NotFoundError('That application was not found.');
    if (current.status === 'converting' || current.status === 'converted') throw new ValidationError('This application has already become a lease, so its status cannot be changed.');
    return updateRecord(s, applicationEntity, id, { status: parsed.data });
  });
}
