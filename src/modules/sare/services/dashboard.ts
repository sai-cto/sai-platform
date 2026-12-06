/** The dashboard's numbers. Every one is derived from the same portfolio the list pages show. */
import { and, asc, gte, inArray, lte, notInArray, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { addDays, leaseYearRange } from '../rules';
import { sareApplications, sareLeases, sareShowings, sareWorkOrders } from '../schema';
import { loadDelinquency, type Delinquency } from './money';
import { loadPortfolio, type Portfolio, type UnitState } from './portfolio';

/** Leases ending within this many days are "ending soon". */
export const ENDING_SOON_DAYS = 90;
export const CLOSED_WORK_ORDER_STATUSES = ['completed', 'canceled'] as const;
export const OPEN_APPLICATION_STATUSES = ['new', 'in_review', 'decision_pending', 'approved', 'converting'] as const;

export type Occupancy = { units: number; occupied: number; vacant: number; rentCents: number; marketRentCents: number };

export function occupancyOf(units: UnitState[]): Occupancy {
  const occupied = units.filter((u) => u.active);
  return {
    units: units.length,
    occupied: occupied.length,
    vacant: units.length - occupied.length,
    rentCents: occupied.reduce((sum, u) => sum + (u.active?.rentCents ?? 0), 0),
    marketRentCents: units.reduce((sum, u) => sum + (u.unit.marketRentCents ?? 0), 0),
  };
}

/**
 * Where each apartment stands for next lease year:
 *  - staying: the lease people live under now runs through next year;
 *  - signed: a new lease for next year is signed;
 *  - openOnNotice: the residents are leaving and nobody has signed (AppFolio's "Notice-Unrented");
 *  - undecided: the lease ends this spring, with no notice given and nobody signed;
 *  - vacant: empty now and nobody signed.
 */
export type NextYear = {
  units: number; leased: number; staying: UnitState[]; signed: UnitState[]; outForSigning: number;
  openOnNotice: UnitState[]; undecided: UnitState[]; vacant: UnitState[];
  /** Open units where a future resident is entered but no lease document exists yet. */
  pencilled: number;
};

export function nextYearOf(units: UnitState[]): NextYear {
  const staying = units.filter((u) => u.next && u.active && u.next.id === u.active.id);
  const signed = units.filter((u) => u.next && u.next.id !== u.active?.id);
  const open = units.filter((u) => !u.next);
  return {
    units: units.length,
    leased: staying.length + signed.length,
    staying,
    signed,
    outForSigning: signed.filter((u) => u.next?.signing === 'out_for_signing').length,
    openOnNotice: open.filter((u) => u.active?.status === 'notice'),
    undecided: open.filter((u) => u.active?.status === 'current'),
    vacant: open.filter((u) => !u.active),
    pencilled: open.filter((u) => u.pencilled).length,
  };
}

export type DashboardSummary = {
  portfolio: Portfolio;
  all: Occupancy;
  residential: Occupancy;
  commercial: Occupancy;
  /** Next lease year, apartments only. */
  nextYear: NextYear;
  delinquency: Pick<Delinquency, 'totals' | 'stillCurrentInAppFolio'> | null;
  workOrders: { open: number; urgent: number; byStatus: Record<string, number> };
  endingSoon: number;
  moveOuts: number;
  moveIns: number;
  applicationsOpen: number;
  showingsAhead: number;
};

export async function dashboardSummary(s: Scope, options: { withMoney: boolean; withLeasing: boolean }, now: Date = new Date()): Promise<DashboardSummary> {
  const portfolio = await loadPortfolio(s, now);
  const { today, nextYear } = portfolio;
  const residentialUnits = portfolio.units.filter((u) => u.property.kind === 'residential');
  const commercialUnits = portfolio.units.filter((u) => u.property.kind === 'commercial');

  const delinquency = options.withMoney ? await loadDelinquency(s, today) : null;

  const openOrders = await s.db
    .select({ status: sareWorkOrders.status, priority: sareWorkOrders.priority, n: sql<number>`count(*)::int` })
    .from(sareWorkOrders)
    .where(and(s.where(sareWorkOrders), notInArray(sareWorkOrders.status, [...CLOSED_WORK_ORDER_STATUSES])))
    .groupBy(sareWorkOrders.status, sareWorkOrders.priority);
  const byStatus: Record<string, number> = {};
  for (const row of openOrders) byStatus[row.status] = (byStatus[row.status] ?? 0) + row.n;

  const range = leaseYearRange(nextYear);
  const [[ending], [outs], [ins]] = await Promise.all([
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareLeases).where(and(s.where(sareLeases), inArray(sareLeases.status, ['current', 'notice']), gte(sareLeases.endDate, today), lte(sareLeases.endDate, addDays(today, ENDING_SOON_DAYS)))),
    // Leases that end before next lease year starts: these residents move out this spring.
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareLeases).where(and(s.where(sareLeases), inArray(sareLeases.status, ['current', 'notice']), gte(sareLeases.endDate, today), lte(sareLeases.endDate, addDays(range.from, 30)))),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareLeases).where(and(s.where(sareLeases), inArray(sareLeases.status, ['future']))),
  ]);

  let applicationsOpen = 0;
  let showingsAhead = 0;
  if (options.withLeasing) {
    const [[apps], [shows]] = await Promise.all([
      s.db.select({ n: sql<number>`count(*)::int` }).from(sareApplications).where(and(s.where(sareApplications), inArray(sareApplications.status, [...OPEN_APPLICATION_STATUSES]), gte(sareApplications.desiredMoveIn, today))),
      s.db.select({ n: sql<number>`count(*)::int` }).from(sareShowings).where(and(s.where(sareShowings), gte(sareShowings.at, now))),
    ]);
    applicationsOpen = apps.n;
    showingsAhead = shows.n;
  }

  return {
    portfolio,
    all: occupancyOf(portfolio.units),
    residential: occupancyOf(residentialUnits),
    commercial: occupancyOf(commercialUnits),
    nextYear: nextYearOf(residentialUnits),
    delinquency,
    workOrders: { open: openOrders.reduce((sum, r) => sum + r.n, 0), urgent: openOrders.filter((r) => r.priority === 'urgent').reduce((sum, r) => sum + r.n, 0), byStatus },
    endingSoon: ending.n,
    moveOuts: outs.n,
    moveIns: ins.n,
    applicationsOpen,
    showingsAhead,
  };
}

/** The newest open work orders, for the dashboard's short list. */
export function openWorkOrders(s: Scope, limit: number) {
  return s.db
    .select()
    .from(sareWorkOrders)
    .where(and(s.where(sareWorkOrders), notInArray(sareWorkOrders.status, [...CLOSED_WORK_ORDER_STATUSES])))
    .orderBy(sql`case ${sareWorkOrders.priority} when 'urgent' then 0 when 'normal' then 1 else 2 end`, asc(sareWorkOrders.requestedAt))
    .limit(limit);
}
