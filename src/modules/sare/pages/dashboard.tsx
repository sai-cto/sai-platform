/**
 * Dashboard: the building today and next lease year side by side. Every number is a link to the
 * list behind it. Money shows only to people who may see it.
 */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { Badge } from '@/ui/badge';
import { can } from '@/core/rbac/permissions';
import { formatDateTime, formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { leaseYearLabel, percent } from '../rules';
import { ENDING_SOON_DAYS, dashboardSummary, openWorkOrders } from '../services/dashboard';
import { Meter, NumberCard, PageLink, PriorityBadge, Section, WorkOrderStatusBadge, bedBath, formatDay, yearText } from './parts';

const OPEN_WORK_ORDERS_SHOWN = 8;

export async function DashboardPage({ ctx, basePath }: PortalPageProps) {
  const seesMoney = can(ctx, P.moneyRead);
  const seesLeasing = can(ctx, P.leasingRead);
  const seesMaintenance = can(ctx, P.maintenanceRead);
  const { summary, orders } = await withScope(ctx, P.propertiesRead, async (s) => ({
    summary: await dashboardSummary(s, { withMoney: seesMoney, withLeasing: seesLeasing }),
    orders: seesMaintenance ? await openWorkOrders(s, OPEN_WORK_ORDERS_SHOWN) : [],
  }));
  const { portfolio, all, residential, commercial, nextYear, delinquency, workOrders } = summary;
  const toLease = [...nextYear.openOnNotice, ...nextYear.vacant, ...nextYear.undecided];
  const leasingHref = (show?: string) => (seesLeasing ? `${basePath}/leasing${show ? `?show=${show}` : ''}` : `${basePath}/properties`);
  const thisLabel = yearText(leaseYearLabel(portfolio.thisYear));
  const nextLabel = yearText(leaseYearLabel(portfolio.nextYear));
  const unitName = new Map(portfolio.units.map((u) => [u.unit.id, u.unit.name]));

  return (
    <>
      <PageHeader title="Real Estate" description={`${formatNumber(all.units)} units across ${portfolio.properties.length} properties. Lease year ${thisLabel}; leasing now for ${nextLabel}. Click any number to see what is behind it.`} />

      <Section title={`Today · lease year ${thisLabel}`}>
        <NumberCard testId="stat-occupancy" label="Occupied" value={`${all.occupied} of ${all.units}`} hint={`${percent(all.occupied, all.units)} · apartments ${residential.occupied}/${residential.units}, commercial ${commercial.occupied}/${commercial.units}`} href={`${basePath}/properties`} />
        {seesMoney ? <NumberCard testId="stat-rent-roll" label="Monthly rent roll" value={formatMoney(all.rentCents)} hint={`of ${formatMoney(all.marketRentCents)} market rent`} href={`${basePath}/rent-roll`} /> : null}
        {delinquency ? (
          <NumberCard testId="stat-delinquent" label="Residents behind on rent" value={formatMoney(delinquency.totals.residents.owedCents)} hint={`${delinquency.totals.residents.count} leases · former residents owe ${formatMoney(delinquency.totals.former.owedCents)}`} href={`${basePath}/delinquency`} tone={delinquency.totals.residents.owedCents > 0 ? 'red' : undefined} />
        ) : null}
        {seesMaintenance ? <NumberCard testId="stat-open-work-orders" label="Open work orders" value={formatNumber(workOrders.open)} hint={workOrders.urgent ? `${workOrders.urgent} urgent` : 'none urgent'} href={`${basePath}/maintenance`} tone={workOrders.urgent ? 'red' : undefined} /> : null}
      </Section>

      <Section title={`Next lease year · ${nextLabel} (starts June ${portfolio.nextYear})`} className="grid-cols-2 lg:grid-cols-4">
        <NumberCard
          testId="stat-next-year-leased"
          label="Apartments leased"
          value={`${nextYear.leased} of ${nextYear.units}`}
          hint={<span className="mt-1 block"><Meter part={nextYear.leased} whole={nextYear.units} label="Apartments leased for next year" /><span className="mt-1 block">{nextYear.signed.length} new leases signed · {nextYear.staying.length} staying</span></span>}
          href={leasingHref()}
        />
        <NumberCard testId="stat-next-year-open" label="Moving out, not re-rented" value={formatNumber(nextYear.openOnNotice.length + nextYear.vacant.length)} hint="notice given or empty, nobody signed" href={leasingHref('open')} tone={nextYear.openOnNotice.length ? 'red' : 'green'} />
        <NumberCard testId="stat-next-year-undecided" label="Undecided" value={formatNumber(nextYear.undecided.length)} hint="lease ends this spring: no notice, no renewal" href={leasingHref('undecided')} tone={nextYear.undecided.length ? 'amber' : 'green'} />
        {seesLeasing ? <NumberCard label="Showings booked" value={formatNumber(summary.showingsAhead)} hint={`${formatNumber(summary.applicationsOpen)} applications in progress`} href={`${basePath}/leasing/showings`} /> : null}
      </Section>

      <Section title="Coming up" className="grid-cols-2 lg:grid-cols-4">
        <NumberCard testId="stat-ending-soon" label={`Leases ending in ${ENDING_SOON_DAYS} days`} value={formatNumber(summary.endingSoon)} href={`${basePath}/leases?status=ending`} />
        <NumberCard label="Move-outs this spring" value={formatNumber(summary.moveOuts)} hint="leases that end before next June" href={`${basePath}/turnover`} />
        <NumberCard label="Move-ins signed" value={formatNumber(summary.moveIns)} hint="future leases" href={`${basePath}/turnover?show=in`} />
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Not yet leased for ${nextLabel}`} description="Apartments whose lease ends this spring with nobody signed for next year. Those on notice come first." flush>
          {toLease.length === 0 ? (
            <EmptyState title="Every apartment is leased for next year" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Unit</Th>
                  <Th>Type</Th>
                  <Th>Lease ends</Th>
                  <Th>Standing</Th>
                  {seesMoney ? <Th className="text-right">Market rent</Th> : null}
                </tr>
              </thead>
              <tbody>
                {toLease.map(({ unit, active }) => (
                  <RowLink key={unit.id} href={`${basePath}/units/${unit.id}`}>
                    <Td><PageLink href={`${basePath}/units/${unit.id}`}>{unit.name}</PageLink></Td>
                    <Td>{unit.unitType ?? bedBath(unit)}</Td>
                    <Td>{active?.endDate ? formatDay(active.endDate) : 'Vacant now'}</Td>
                    <Td>{!active ? <Badge>Vacant</Badge> : active.status === 'notice' ? <Badge tone="red">Moving out</Badge> : <Badge tone="amber">Undecided</Badge>}</Td>
                    {seesMoney ? <Td className="text-right tabular-nums">{formatMoney(unit.marketRentCents)}</Td> : null}
                  </RowLink>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        {seesMaintenance ? (
          <Card title="Open work orders" description="Urgent first, then oldest." flush>
            {orders.length === 0 ? (
              <EmptyState title="No open work orders" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>#</Th>
                    <Th>Unit</Th>
                    <Th>What</Th>
                    <Th>Status</Th>
                    <Th>Opened</Th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => (
                    <RowLink key={order.id} href={`${basePath}/maintenance/${order.id}`}>
                      <Td><PageLink href={`${basePath}/maintenance/${order.id}`}>{order.number ?? '—'}</PageLink></Td>
                      <Td>{order.unitId ? (unitName.get(order.unitId) ?? '—') : 'Building'}</Td>
                      <Td><span className="line-clamp-1">{order.description}</span>{order.priority !== 'normal' ? <span className="ml-1"><PriorityBadge priority={order.priority} /></span> : null}</Td>
                      <Td><WorkOrderStatusBadge status={order.status} /></Td>
                      <Td className="whitespace-nowrap">{order.requestedAt ? formatDateTime(order.requestedAt) : '—'}</Td>
                    </RowLink>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        ) : null}
      </div>
    </>
  );
}
