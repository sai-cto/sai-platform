/** RENT ROLL and DELINQUENCY. View only: nothing is charged or collected from these screens. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { Badge } from '@/ui/badge';
import { formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { leaseYearLabel, percent } from '../rules';
import { occupancyOf } from '../services/dashboard';
import { loadDelinquency, type DebtGroup, type DebtRow } from '../services/money';
import { loadPortfolio } from '../services/portfolio';
import { Chips, LeaseStatusBadge, NumberCard, PageLink, Section, bedBath, formatDay, hrefWith, yearText } from './parts';

export async function RentRollPage({ ctx, basePath }: PortalPageProps) {
  const portfolio = await withScope(ctx, P.moneyRead, (s) => loadPortfolio(s));
  const all = occupancyOf(portfolio.units);

  return (
    <>
      <PageHeader title="Rent roll" description={`What every unit rents for today, lease year ${yearText(leaseYearLabel(portfolio.thisYear))}. The totals match AppFolio's rent roll.`} />
      <Section title="Totals">
        <NumberCard testId="rent-roll-total" label="Monthly rent" value={formatMoney(all.rentCents)} hint={`${all.occupied} occupied units`} />
        <NumberCard label="Market rent" value={formatMoney(all.marketRentCents)} hint={`${percent(all.rentCents, all.marketRentCents)} of market is being collected`} />
        <NumberCard testId="rent-roll-deposits" label="Deposits held" value={formatMoney(portfolio.units.reduce((sum, u) => sum + (u.active?.depositCents ?? 0), 0))} href={`${basePath}/turnover`} />
        <NumberCard label="Occupied" value={`${all.occupied} of ${all.units}`} hint={percent(all.occupied, all.units)} />
      </Section>

      {portfolio.properties.map((property) => {
        const units = portfolio.units.filter((u) => u.property.id === property.id);
        const o = occupancyOf(units);
        const deposits = units.reduce((sum, u) => sum + (u.active?.depositCents ?? 0), 0);
        return (
          <Card key={property.id} title={property.name} description={`${o.occupied} of ${o.units} occupied · ${formatMoney(o.rentCents)} a month`} className="mb-4" flush>
            <Table>
              <thead>
                <tr>
                  <Th>Unit</Th>
                  <Th>Type</Th>
                  <Th>Resident</Th>
                  <Th>Status</Th>
                  <Th>Lease</Th>
                  <Th className="text-right">Market</Th>
                  <Th className="text-right">Rent</Th>
                  <Th className="text-right">Deposit</Th>
                </tr>
              </thead>
              <tbody>
                {units.map(({ unit, active, activeName }) => (
                  <RowLink key={unit.id} href={active ? `${basePath}/leases/${active.id}` : `${basePath}/units/${unit.id}`}>
                    <Td><PageLink href={`${basePath}/units/${unit.id}`}>{unit.name}</PageLink></Td>
                    <Td>{unit.unitType ?? bedBath(unit)}</Td>
                    <Td>{active ? (activeName ?? '—') : <span className="text-zinc-500">Vacant</span>}</Td>
                    <Td>{active ? <LeaseStatusBadge status={active.status} /> : <Badge tone="red">Vacant</Badge>}</Td>
                    <Td className="whitespace-nowrap">{active ? `${active.startDate ? formatDay(active.startDate) : '—'} – ${active.endDate ? formatDay(active.endDate) : 'open'}` : '—'}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(unit.marketRentCents)}</Td>
                    <Td className="text-right tabular-nums">{active ? formatMoney(active.rentCents) : '—'}</Td>
                    <Td className="text-right tabular-nums">{active ? formatMoney(active.depositCents) : '—'}</Td>
                  </RowLink>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200 font-semibold">
                  <Td>{formatNumber(units.length)} units</Td>
                  <Td /><Td /><Td /><Td />
                  <Td className="text-right tabular-nums">{formatMoney(o.marketRentCents)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(o.rentCents)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(deposits)}</Td>
                </tr>
              </tfoot>
            </Table>
          </Card>
        );
      })}
    </>
  );
}

const GROUP_LABELS: Record<DebtGroup, string> = { residents: 'Residents now', former: 'Former residents', future: 'Future residents', commercial: 'Commercial tenants', unassigned: 'Not tied to a lease' };
const GROUP_HINTS: Record<DebtGroup, string> = {
  residents: 'people living here today',
  former: 'moved out, still owing',
  future: 'deposits and first charges already due',
  commercial: 'kept apart: several are SAI affiliates',
  unassigned: 'charges with no matching lease',
};

function DebtTable({ rows, basePath }: { rows: DebtRow[]; basePath: string }) {
  if (rows.length === 0) return <EmptyState title="Nobody in this group owes anything" />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Unit</Th>
          <Th>Who</Th>
          <Th>Lease</Th>
          <Th className="text-right">0–30 days</Th>
          <Th className="text-right">31–60</Th>
          <Th className="text-right">Over 60</Th>
          <Th className="text-right">Owed</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const href = row.lease ? `${basePath}/leases/${row.lease.id}` : `${basePath}/units/${row.unitId}`;
          return (
            <RowLink key={`${row.leaseId}|${row.unitId}`} href={href} testId="debt-row">
              <Td><PageLink href={href}>{row.unitName ?? '—'}</PageLink></Td>
              <Td>{row.name ?? '—'}{row.lease?.afStillCurrent ? <span className="ml-2"><Badge tone="amber">Never closed in AppFolio</Badge></span> : null}</Td>
              <Td className="whitespace-nowrap">{row.lease ? `${yearText(row.lease.leaseYear)}${row.lease.endDate ? ` · ends ${formatDay(row.lease.endDate)}` : ''}` : '—'}</Td>
              <Td className="text-right tabular-nums">{row.aging.current ? formatMoney(row.aging.current) : ''}</Td>
              <Td className="text-right tabular-nums">{row.aging.days31to60 ? formatMoney(row.aging.days31to60) : ''}</Td>
              <Td className="text-right tabular-nums">{row.aging.over60 ? formatMoney(row.aging.over60) : ''}</Td>
              <Td className="text-right font-semibold tabular-nums">{formatMoney(row.owedCents)}</Td>
            </RowLink>
          );
        })}
      </tbody>
    </Table>
  );
}

export async function DelinquencyPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const { rows, totals, stillCurrentInAppFolio } = await withScope(ctx, P.moneyRead, (s) => loadDelinquency(s));
  const here = `${basePath}/delinquency`;
  const groups: DebtGroup[] = (['residents', 'former', 'future', 'commercial', 'unassigned'] as DebtGroup[]).filter((g) => totals[g].count > 0 || g === 'residents');
  const group = groups.includes(searchParams.group as DebtGroup) ? (searchParams.group as DebtGroup) : 'residents';
  const shown = rows.filter((r) => r.group === group);
  const appFolioFigure = totals.residents.owedCents + stillCurrentInAppFolio.owedCents;

  return (
    <>
      <PageHeader title="Delinquency" description="Unpaid charges that are due today, by how long they have been owed. View only." />
      <Section title="Who owes" className="grid-cols-2 lg:grid-cols-4">
        {groups.map((g) => (
          <NumberCard key={g} testId={`debt-${g}`} label={GROUP_LABELS[g]} value={formatMoney(totals[g].owedCents)} hint={`${totals[g].count} ${totals[g].count === 1 ? 'lease' : 'leases'} · ${GROUP_HINTS[g]}`} href={hrefWith(here, {}, { group: g })} tone={g === 'residents' && totals[g].owedCents > 0 ? 'red' : undefined} />
        ))}
      </Section>
      {stillCurrentInAppFolio.count > 0 ? (
        <p role="note" data-testid="appfolio-note" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          AppFolio&apos;s Delinquency report shows <strong>{formatMoney(appFolioFigure)}</strong> for the apartments. That is the {formatMoney(totals.residents.owedCents)} owed by residents now, plus {formatMoney(stillCurrentInAppFolio.owedCents)} owed by {stillCurrentInAppFolio.count} people whose leases ended but who are still listed as current in AppFolio. Here they are under former residents.
        </p>
      ) : null}
      <div className="mb-3">
        <Chips current={group} items={groups.map((g) => ({ key: g, label: GROUP_LABELS[g], href: hrefWith(here, {}, { group: g }), count: totals[g].count }))} />
      </div>
      <Card title={GROUP_LABELS[group]} description={`${formatMoney(totals[group].owedCents)} owed · ${formatMoney(totals[group].aging.current)} in the last 30 days, ${formatMoney(totals[group].aging.days31to60)} at 31–60 days, ${formatMoney(totals[group].aging.over60)} over 60 days`} flush>
        <DebtTable rows={shown} basePath={basePath} />
      </Card>
    </>
  );
}
