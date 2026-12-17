/** PROPERTIES: every unit with who lives there now and where it stands for next year; and one unit. */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { formatMoney, formatNumber, formatPhone } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { leaseYearLabel, percent } from '../rules';
import { occupancyOf } from '../services/dashboard';
import { getUnitDetail, type Party } from '../services/leases';
import { fullName, loadPortfolio, type Lease, type UnitState } from '../services/portfolio';
import { canManageLeases } from './lease-tools';
import { Chips, Fact, Facts, LeaseStatusBadge, PageLink, PriorityBadge, ROLE_LABELS, Section, NumberCard, WorkOrderStatusBadge, bedBath, formatDay, hrefWith, yearText } from './parts';

/** Where a unit stands for next lease year, in one badge. */
function NextYearCell({ state }: { state: UnitState }) {
  const { active, next, pencilled } = state;
  if (next && active && next.id === active.id) return <Badge tone="green">Staying</Badge>;
  if (next) return <Badge tone="blue">{next.signing === 'out_for_signing' ? 'Out for signing' : 'Leased'}</Badge>;
  if (pencilled) return <Badge tone="amber">Named, no lease yet</Badge>;
  if (!active) return <Badge tone="red">Vacant</Badge>;
  return active.status === 'notice' ? <Badge tone="red">Open</Badge> : <Badge tone="amber">Undecided</Badge>;
}

export async function PropertiesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const portfolio = await withScope(ctx, P.propertiesRead, (s) => loadPortfolio(s));
  const seesMoney = can(ctx, P.moneyRead);
  const here = `${basePath}/properties`;
  const selected = searchParams.property ?? 'all';
  const shown = portfolio.units.filter((u) => selected === 'all' || u.property.id === selected);
  const nextLabel = yearText(leaseYearLabel(portfolio.nextYear));

  return (
    <>
      <PageHeader title="Properties" description="Every unit: who lives there now, when the lease ends, and where it stands for next year." />
      <Section title="Properties" className="grid-cols-1 sm:grid-cols-3">
        {portfolio.properties.map((property) => {
          const o = occupancyOf(portfolio.units.filter((u) => u.property.id === property.id));
          return (
            <NumberCard
              key={property.id}
              label={property.name}
              value={`${o.occupied} of ${o.units} occupied`}
              hint={seesMoney ? `${percent(o.occupied, o.units)} · ${formatMoney(o.rentCents)} a month` : percent(o.occupied, o.units)}
              href={hrefWith(here, {}, { property: property.id })}
            />
          );
        })}
      </Section>

      <div className="mb-3">
        <Chips current={selected} items={[{ key: 'all', label: 'All units', href: here, count: portfolio.units.length }, ...portfolio.properties.map((p) => ({ key: p.id, label: p.name, href: hrefWith(here, {}, { property: p.id }), count: portfolio.units.filter((u) => u.property.id === p.id).length }))]} />
      </div>

      <Card flush>
        <Table>
          <thead>
            <tr>
              <Th>Unit</Th>
              <Th>Type</Th>
              <Th>Resident now</Th>
              <Th>Lease ends</Th>
              {seesMoney ? <Th className="text-right">Rent</Th> : null}
              <Th>{nextLabel}</Th>
              <Th>Next resident</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((state) => {
              const { unit, active, next } = state;
              const staying = next && active && next.id === active.id;
              return (
                <RowLink key={unit.id} href={`${basePath}/units/${unit.id}`} testId="unit-row">
                  <Td><PageLink href={`${basePath}/units/${unit.id}`}>{unit.name}</PageLink></Td>
                  <Td>{unit.unitType ?? bedBath(unit)}</Td>
                  <Td>{active ? <>{state.activeName ?? '—'} {active.status === 'notice' ? <LeaseStatusBadge status="notice" /> : null}</> : <span className="text-zinc-500">Vacant</span>}</Td>
                  <Td className="whitespace-nowrap">{active?.endDate ? formatDay(active.endDate) : '—'}</Td>
                  {seesMoney ? <Td className="text-right tabular-nums">{active ? formatMoney(active.rentCents) : '—'}</Td> : null}
                  <Td><NextYearCell state={state} /></Td>
                  <Td>{staying ? <span className="text-zinc-500">same</span> : (state.nextName ?? '—')}</Td>
                </RowLink>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </>
  );
}

function PartiesTable({ parties, basePath, actions }: { parties: Party[]; basePath: string; actions?: (party: Party) => ReactNode }) {
  if (parties.length === 0) return <EmptyState title="Nobody is on this lease" />;
  const nameOf = new Map(parties.map((p) => [p.personId, fullName(p.person)]));
  return (
    <Table>
      <thead>
        <tr>
          <Th>Name</Th>
          <Th>Role</Th>
          <Th>Email</Th>
          <Th>Phone</Th>
          {actions ? <Th><span className="sr-only">Change</span></Th> : null}
        </tr>
      </thead>
      <tbody>
        {parties.map((party) => (
          <RowLink key={party.id} href={`${basePath}/people/${party.personId}`}>
            <Td><PageLink href={`${basePath}/people/${party.personId}`}>{fullName(party.person)}</PageLink>{party.isPrimary ? <span className="ml-2"><Badge>Holds the rent</Badge></span> : null}</Td>
            <Td>{ROLE_LABELS[party.role]}{party.cosignsForId && nameOf.get(party.cosignsForId) ? <span className="text-zinc-500"> for {nameOf.get(party.cosignsForId)}</span> : null}</Td>
            <Td>{party.person.email ?? '—'}</Td>
            <Td className="whitespace-nowrap">{formatPhone(party.person.phone) || '—'}</Td>
            {actions ? <Td className="text-right">{actions(party)}</Td> : null}
          </RowLink>
        ))}
      </tbody>
    </Table>
  );
}

export { PartiesTable };

function LeaseCard({ title, lease, parties, basePath, seesMoney, tone }: { title: string; lease: Lease; parties: Party[]; basePath: string; seesMoney: boolean; tone: 'emerald' | 'sky' }) {
  return (
    <Card title={title} tone={tone} actions={<PageLink href={`${basePath}/leases/${lease.id}`}>Open lease</PageLink>} flush>
      <div className="px-4 py-3">
        <Facts>
          <Fact label="Status"><LeaseStatusBadge status={lease.status} /></Fact>
          <Fact label="Lease">{lease.startDate ? formatDay(lease.startDate) : '—'} – {lease.endDate ? formatDay(lease.endDate) : 'open'}</Fact>
          {seesMoney ? <Fact label="Rent">{formatMoney(lease.rentCents)} a month</Fact> : null}
          {seesMoney ? <Fact label="Deposit">{formatMoney(lease.depositCents)}</Fact> : null}
        </Facts>
      </div>
      <PartiesTable parties={parties} basePath={basePath} />
    </Card>
  );
}

export async function UnitPage({ ctx, basePath, params }: PortalPageProps) {
  const seesMoney = can(ctx, P.moneyRead);
  const seesMaintenance = can(ctx, P.maintenanceRead);
  const detail = await withScope(ctx, P.propertiesRead, (s) => getUnitDetail(s, params.id));
  const { unit, property, leases, parties, names } = detail;
  const active = leases.find((l) => l.status === 'current' || l.status === 'notice');
  const future = leases.filter((l) => l.status === 'future');
  const past = leases.filter((l) => l.status === 'past');

  return (
    <div className="space-y-4">
      <PageHeader title={unit.name} actions={canManageLeases(ctx) ? <Link href={`${basePath}/leases/new?unit=${unit.id}`} className={buttonClass({ variant: 'secondary' })}>New lease</Link> : undefined} description={<><PageLink href={hrefWith(`${basePath}/properties`, {}, { property: property.id })}>{property.name}</PageLink> · {unit.unitType ?? bedBath(unit)}</>} />
      <Card>
        <Facts>
          <Fact label="Layout">{bedBath(unit)}</Fact>
          <Fact label="Size">{unit.sqft ? `${formatNumber(unit.sqft)} sq ft` : '—'}</Fact>
          {seesMoney ? <Fact label="Market rent">{formatMoney(unit.marketRentCents)}</Fact> : null}
          {seesMoney ? <Fact label="Standard deposit">{formatMoney(unit.defaultDepositCents)}</Fact> : null}
        </Facts>
      </Card>

      {active ? <LeaseCard title="Living here now" lease={active} parties={parties.get(active.id) ?? []} basePath={basePath} seesMoney={seesMoney} tone="emerald" /> : <Card title="Living here now"><EmptyState title="This unit is vacant" /></Card>}
      {future.map((lease) => (
        <LeaseCard key={lease.id} title={`Next: lease year ${yearText(lease.leaseYear)}${lease.signing === 'out_for_signing' ? ' · out for signing' : lease.signing ? '' : ' · no lease document yet'}`} lease={lease} parties={parties.get(lease.id) ?? []} basePath={basePath} seesMoney={seesMoney} tone="sky" />
      ))}

      <Card title="Lease history" description={`${past.length} earlier leases`} flush>
        {past.length === 0 ? (
          <EmptyState title="No earlier leases" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Lease year</Th>
                <Th>Resident</Th>
                <Th>From</Th>
                <Th>To</Th>
                {seesMoney ? <Th className="text-right">Rent</Th> : null}
              </tr>
            </thead>
            <tbody>
              {past.map((lease) => (
                <RowLink key={lease.id} href={`${basePath}/leases/${lease.id}`}>
                  <Td><PageLink href={`${basePath}/leases/${lease.id}`}>{yearText(lease.leaseYear)}</PageLink>{lease.afStillCurrent ? <span className="ml-2"><Badge tone="amber">Never closed in AppFolio</Badge></span> : null}</Td>
                  <Td>{names.get(lease.id) ?? '—'}</Td>
                  <Td className="whitespace-nowrap">{lease.startDate ? formatDay(lease.startDate) : '—'}</Td>
                  <Td className="whitespace-nowrap">{lease.endDate ? formatDay(lease.endDate) : '—'}</Td>
                  {seesMoney ? <Td className="text-right tabular-nums">{lease.rentCents ? formatMoney(lease.rentCents) : '—'}</Td> : null}
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {seesMaintenance ? (
        <Card title="Work orders" description={`${detail.workOrderCount} in all; the latest ${detail.workOrders.length} shown`} actions={<PageLink href={hrefWith(`${basePath}/maintenance`, {}, { unit: unit.id, status: 'all' })}>See all</PageLink>} flush>
          {detail.workOrders.length === 0 ? (
            <EmptyState title="No work orders for this unit" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>#</Th>
                  <Th>What</Th>
                  <Th>Status</Th>
                  <Th>Opened</Th>
                  <Th>Completed</Th>
                </tr>
              </thead>
              <tbody>
                {detail.workOrders.map((order) => (
                  <RowLink key={order.id} href={`${basePath}/maintenance/${order.id}`}>
                    <Td><PageLink href={`${basePath}/maintenance/${order.id}`}>{order.number ?? '—'}</PageLink></Td>
                    <Td><span className="line-clamp-1">{order.description}</span>{order.priority !== 'normal' ? <PriorityBadge priority={order.priority} /> : null}</Td>
                    <Td><WorkOrderStatusBadge status={order.status} /></Td>
                    <Td className="whitespace-nowrap">{order.requestedAt ? formatDay(order.requestedAt.toISOString().slice(0, 10)) : '—'}</Td>
                    <Td className="whitespace-nowrap">{order.completedOn ? formatDay(order.completedOn) : '—'}</Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ) : null}

      {seesMaintenance && (detail.turns.length > 0 || detail.inspections.length > 0) ? (
        <Card title="Turnovers and inspections" flush>
          <Table>
            <thead>
              <tr>
                <Th>What</Th>
                <Th>Date</Th>
                <Th>Detail</Th>
              </tr>
            </thead>
            <tbody>
              {detail.turns.map((turn) => (
                <tr key={turn.id}>
                  <Td>Unit turn</Td>
                  <Td className="whitespace-nowrap">{turn.moveOutDate ? formatDay(turn.moveOutDate) : '—'}</Td>
                  <Td>{turn.totalDays != null ? `${turn.totalDays} days (target ${turn.targetDays ?? '—'})` : 'no end date recorded'}</Td>
                </tr>
              ))}
              {detail.inspections.map((inspection) => (
                <tr key={inspection.id}>
                  <Td>Inspection: {inspection.name}</Td>
                  <Td className="whitespace-nowrap">{inspection.day ? formatDay(inspection.day) : '—'}</Td>
                  <Td>{inspection.status === 'done' ? 'Done' : 'Not done'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </div>
  );
}
