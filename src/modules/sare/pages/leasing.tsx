/** LEASING for next year: the vacancy board, applications and showings. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { BarList } from '@/ui/charts';
import { formatDateTime, formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { setApplicationStatusAction } from '../actions';
import { P } from '../permissions';
import { leaseYearLabel } from '../rules';
import { nextYearOf } from '../services/dashboard';
import { PAGE_SIZE, pageOf } from '../services/leases';
import { APPLICATION_STATUSES, listApplications, listShowings, showingsByMonth } from '../services/leasing';
import { loadPortfolio, type UnitState } from '../services/portfolio';
import { canManageLeases } from './lease-tools';
import { APPLICATION_STATUS_LABELS, ApplicationStatusBadge, Chips, Meter, NumberCard, PageLink, Section, Select, SearchBox, bedBath, formatDay, hrefWith, yearText } from './parts';

function LeasingTabs({ basePath, current }: { basePath: string; current: 'board' | 'applications' | 'showings' }) {
  const tabs = [
    { key: 'board', label: 'Vacancy board', href: `${basePath}/leasing` },
    { key: 'applications', label: 'Applications', href: `${basePath}/leasing/applications` },
    { key: 'showings', label: 'Showings', href: `${basePath}/leasing/showings` },
  ] as const;
  return (
    <nav aria-label="Leasing" className="mb-4 flex gap-1 border-b border-zinc-200">
      {tabs.map((tab) => (
        <Link key={tab.key} href={tab.href} aria-current={tab.key === current ? 'page' : undefined} className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab.key === current ? 'border-zinc-900 font-semibold text-zinc-900' : 'border-transparent text-zinc-600 hover:text-zinc-900'}`}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

const SHOWS = ['open', 'undecided', 'leased', 'staying', 'all'] as const;
type Show = (typeof SHOWS)[number];

function BoardTable({ units, basePath, seesMoney, seesPeople, empty, rowTestId = 'board-row' }: { units: UnitState[]; basePath: string; seesMoney: boolean; seesPeople: boolean; empty: string; rowTestId?: string }) {
  if (units.length === 0) return <EmptyState title={empty} />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Unit</Th>
          <Th>Type</Th>
          <Th>Resident now</Th>
          <Th>Lease ends</Th>
          {seesMoney ? <Th className="text-right">Rent now</Th> : null}
          {seesMoney ? <Th className="text-right">Market rent</Th> : null}
          <Th>Next year</Th>
        </tr>
      </thead>
      <tbody>
        {units.map(({ unit, active, activeName, next, nextName, pencilled }) => {
          const staying = next && active && next.id === active.id;
          return (
            <RowLink key={unit.id} href={`${basePath}/units/${unit.id}`} testId={rowTestId}>
              <Td><PageLink href={`${basePath}/units/${unit.id}`}>{unit.name}</PageLink></Td>
              <Td>{unit.unitType ?? bedBath(unit)}</Td>
              <Td>{active ? (seesPeople ? (activeName ?? '—') : 'Occupied') : <span className="text-zinc-500">Vacant</span>}</Td>
              <Td className="whitespace-nowrap">{active?.endDate ? formatDay(active.endDate) : '—'}</Td>
              {seesMoney ? <Td className="text-right tabular-nums">{active ? formatMoney(active.rentCents) : '—'}</Td> : null}
              {seesMoney ? <Td className="text-right tabular-nums">{formatMoney(unit.marketRentCents)}</Td> : null}
              <Td>
                {staying ? <Badge tone="green">Staying to {next.endDate ? formatDay(next.endDate) : 'open end'}</Badge> : null}
                {next && !staying ? <>{seesPeople ? (nextName ?? 'Leased') : null} <Badge tone={next.signing === 'out_for_signing' ? 'amber' : 'blue'}>{next.signing === 'out_for_signing' ? 'Out for signing' : 'Leased'}</Badge>{seesMoney && next.rentCents ? <span className="ml-1 text-zinc-500 tabular-nums">{formatMoney(next.rentCents)}</span> : null}</> : null}
                {!next && pencilled ? <Badge tone="amber">Future resident named, no lease yet</Badge> : null}
                {!next && !pencilled ? <Badge tone={active?.status === 'current' ? 'amber' : 'red'}>{!active ? 'Vacant' : active.status === 'notice' ? 'Open' : 'Undecided'}</Badge> : null}
              </Td>
            </RowLink>
          );
        })}
      </tbody>
    </Table>
  );
}

export async function LeasingPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const seesMoney = can(ctx, P.moneyRead);
  // Residents' names belong to the properties permission; leasing alone shows the units.
  const seesPeople = can(ctx, P.propertiesRead);
  const portfolio = await withScope(ctx, P.leasingRead, (s) => loadPortfolio(s));
  const apartments = portfolio.units.filter((u) => u.property.kind === 'residential');
  const commercialVacant = portfolio.units.filter((u) => u.property.kind === 'commercial' && !u.active);
  const year = nextYearOf(apartments);
  const label = yearText(leaseYearLabel(portfolio.nextYear));
  const here = `${basePath}/leasing`;
  const show: Show = (SHOWS as readonly string[]).includes(searchParams.show ?? '') ? (searchParams.show as Show) : 'open';
  const lists: Record<Show, UnitState[]> = { open: [...year.openOnNotice, ...year.vacant], undecided: year.undecided, leased: year.signed, staying: year.staying, all: apartments };
  const titles: Record<Show, string> = { open: 'Moving out, not re-rented', undecided: 'Undecided', leased: 'New lease for next year', staying: 'Staying', all: 'All apartments' };
  const hints: Record<Show, string> = {
    open: 'The residents have given notice (or the unit is empty) and nobody has a lease for next year. These are the units to show.',
    undecided: 'The lease ends this spring. The residents have not given notice, and there is no renewal or new lease. Ask them.',
    leased: 'A new lease for next year exists. "Out for signing" means it is not countersigned yet.',
    staying: 'The lease people live under now runs through next lease year.',
    all: 'Every apartment and where it stands for next year.',
  };

  return (
    <>
      <PageHeader title="Leasing" description={`Lease year ${label} starts in June ${portfolio.nextYear}. Where each of the ${apartments.length} apartments stands.`} />
      <LeasingTabs basePath={basePath} current="board" />
      <Section title={`Lease year ${label}`}>
        <NumberCard testId="board-leased" label="Leased" value={`${year.leased} of ${year.units}`} hint={<span className="mt-1 block"><Meter part={year.leased} whole={year.units} label="Apartments leased" /></span>} href={hrefWith(here, {}, { show: 'all' })} />
        <NumberCard testId="board-open" label="Moving out, not re-rented" value={formatNumber(year.openOnNotice.length + year.vacant.length)} hint={year.pencilled ? `${year.pencilled} with a future resident named but no lease` : 'show these first'} href={hrefWith(here, {}, { show: 'open' })} tone="red" />
        <NumberCard testId="board-undecided" label="Undecided" value={formatNumber(year.undecided.length)} hint="no notice, no renewal" href={hrefWith(here, {}, { show: 'undecided' })} tone="amber" />
        <NumberCard testId="board-signing" label="Out for signing" value={formatNumber(year.outForSigning)} hint={`of ${year.signed.length} new leases`} href={hrefWith(here, {}, { show: 'leased' })} />
      </Section>
      <div className="mb-3">
        <Chips current={show} items={SHOWS.map((key) => ({ key, label: titles[key], href: hrefWith(here, {}, { show: key }), count: lists[key].length }))} />
      </div>
      <Card title={titles[show]} description={hints[show]} flush>
        <BoardTable units={lists[show]} basePath={basePath} seesMoney={seesMoney} seesPeople={seesPeople} empty="No apartments in this group" />
      </Card>
      {commercialVacant.length > 0 ? (
        <Card title="Vacant commercial space" className="mt-4" flush>
          <BoardTable units={commercialVacant} basePath={basePath} seesMoney={seesMoney} seesPeople={seesPeople} empty="" rowTestId="commercial-row" />
        </Card>
      ) : null}
    </>
  );
}

export async function ApplicationsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/leasing/applications`;
  const canDecide = can(ctx, P.leasingWrite);
  const page = pageOf(searchParams.page);
  const status = searchParams.status ?? 'open';
  const { rows, total, byStatus, openCount, allCount } = await withScope(ctx, P.leasingRead, (s) => listApplications(s, { status, q: searchParams.q, group: searchParams.group, page }));
  const chip = (key: string, label: string, count: number | undefined) => ({ key, label, count: count ?? 0, href: hrefWith(here, searchParams, { status: key === 'open' ? undefined : key, page: undefined }) });

  return (
    <>
      <PageHeader title="Leasing" description="Rental applications. Roommates who apply together share a group; a parent's application names the student it is for." />
      <LeasingTabs basePath={basePath} current="applications" />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Chips current={status} items={[chip('open', 'In progress', openCount), ...APPLICATION_STATUSES.filter((s) => byStatus[s]).map((s) => chip(s, APPLICATION_STATUS_LABELS[s], byStatus[s])), chip('all', 'All', allCount)]} />
        <SearchBox action={here} q={searchParams.q} placeholder="Search applicants" hidden={{ status: status === 'open' ? undefined : status }} />
      </div>
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title="No applications match" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Applicant</Th>
                  <Th>Unit</Th>
                  <Th>Received</Th>
                  <Th>Wants to move in</Th>
                  <Th>Group</Th>
                  <Th>Source</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ application, unitName }) => (
                  <tr key={application.id} data-testid="application-row">
                    <Td>{application.applicant}{application.cosignerFor ? <span className="text-zinc-500"> · co-signer for {application.cosignerFor}</span> : null}</Td>
                    <Td className="whitespace-nowrap">{application.unitId ? <PageLink href={`${basePath}/units/${application.unitId}`}>{unitName}</PageLink> : (application.unitWanted ?? '—')}</Td>
                    <Td className="whitespace-nowrap">{application.receivedAt ? formatDay(application.receivedAt.toISOString().slice(0, 10)) : '—'}</Td>
                    <Td className="whitespace-nowrap">{application.desiredMoveIn ? formatDay(application.desiredMoveIn) : '—'}</Td>
                    <Td>{application.groupRef ? <Link className="underline-offset-4 hover:underline" href={hrefWith(here, {}, { status: 'all', group: application.groupRef })}>#{application.groupRef}</Link> : '—'}</Td>
                    <Td>{application.source ?? '—'}</Td>
                    <Td>
                      {canDecide && !['converting', 'converted'].includes(application.status) ? (
                        <ActionForm action={setApplicationStatusAction.bind(null, ctx.business.slug, ctx.environment, application.id)} submitLabel="Save" className="flex items-center gap-2">
                          <Select name="status" defaultValue={application.status} aria-label={`Status of ${application.applicant}'s application`} className="w-44">
                            {APPLICATION_STATUSES.filter((s) => !['converting', 'converted'].includes(s)).map((s) => <option key={s} value={s}>{APPLICATION_STATUS_LABELS[s]}</option>)}
                          </Select>
                        </ActionForm>
                      ) : (
                        <ApplicationStatusBadge status={application.status} />
                      )}
                      {application.status === 'approved' && !application.cosignerFor && canManageLeases(ctx) ? <PageLink href={`${basePath}/leases/new?application=${application.id}`}>Make the lease</PageLink> : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
          </>
        )}
      </Card>
    </>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export async function ShowingsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/leasing/showings`;
  const page = pageOf(searchParams.page);
  const when = searchParams.when === 'past' ? 'past' : 'ahead';
  const { list, months } = await withScope(ctx, P.leasingRead, async (s) => ({ list: await listShowings(s, { when, page }), months: await showingsByMonth(s) }));

  return (
    <>
      <PageHeader title="Leasing" description="Showings booked, and when in the year prospects come looking." />
      <LeasingTabs basePath={basePath} current="showings" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
          <div className="mb-3">
            <Chips current={when} items={[{ key: 'ahead', label: 'Coming up', href: here, count: list.aheadCount }, { key: 'past', label: 'Past', href: hrefWith(here, {}, { when: 'past' }) }]} />
          </div>
          <Card flush>
            {list.rows.length === 0 ? (
              <EmptyState title={when === 'ahead' ? 'No showings booked' : 'No past showings'} />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>When</Th>
                      <Th>Unit</Th>
                      <Th>Prospect</Th>
                      <Th>Status</Th>
                      <Th>Source</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map(({ showing, unitName }) => (
                      <tr key={showing.id} data-testid="showing-row">
                        <Td className="whitespace-nowrap">{showing.at ? formatDateTime(showing.at) : '—'}</Td>
                        <Td>{showing.unitId ? <PageLink href={`${basePath}/units/${showing.unitId}`}>{unitName}</PageLink> : (showing.unitText ?? '—')}</Td>
                        <Td>{showing.prospect}</Td>
                        <Td><Badge tone={showing.status === 'Scheduled' ? 'blue' : showing.status.startsWith('Completed') ? 'green' : 'neutral'}>{showing.status}</Badge></Td>
                        <Td>{showing.source ?? '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
              </>
            )}
          </Card>
        </div>
        <Card title="Showings by month" description="All years together. Leasing season is late summer and autumn.">
          <BarList items={MONTHS.map((label, i) => ({ label, value: months[i] }))} format="number" />
        </Card>
      </div>
      <p className="mt-4 text-sm text-zinc-500">Booking a showing from here comes later: today they are booked on the website through AppFolio. <Link className={buttonClass({ variant: 'ghost', size: 'sm' })} href={`${basePath}/leasing`}>Back to the vacancy board</Link></p>
    </>
  );
}
