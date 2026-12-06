/** TURNOVER: this summer's move-outs and move-ins, the deposits held, and past summers. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { leaseYearLabel } from '../rules';
import { recentInspections, turnHistory, turnoverBoard } from '../services/turnover';
import { Chips, NumberCard, PageLink, Section, formatDay, hrefWith, yearText } from './parts';

const INSPECTIONS_SHOWN = 12;

export async function TurnoverPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const seesMoney = can(ctx, P.moneyRead);
  const here = `${basePath}/turnover`;
  const wanted = searchParams.show === 'in' || searchParams.show === 'history' ? searchParams.show : 'out';
  const seesMaintenance = can(ctx, P.maintenanceRead);
  const { board, history, inspections } = await withScope(ctx, P.propertiesRead, async (s) => ({ board: await turnoverBoard(s), history: seesMaintenance ? await turnHistory(s) : [], inspections: seesMaintenance ? await recentInspections(s, INSPECTIONS_SHOWN) : [] }));
  const show = wanted === 'history' && !seesMaintenance ? 'out' : wanted;
  const { portfolio, moveOuts, moveIns } = board;
  const deducted = moveOuts.reduce((sum, m) => sum + m.deductedCents, 0);
  const emptyOverSummer = moveOuts.filter((m) => !m.reRented).length;

  return (
    <>
      <PageHeader title="Turnover" description={`Summer ${portfolio.nextYear}: who moves out when lease year ${yearText(leaseYearLabel(portfolio.thisYear))} ends, who moves in, and the deposits to settle.`} />
      <Section title={`Summer ${portfolio.nextYear}`}>
        <NumberCard testId="turnover-outs" label="Apartments moving out" value={formatNumber(moveOuts.length)} hint={`${emptyOverSummer} with nobody signed to follow`} href={here} />
        <NumberCard testId="turnover-ins" label="Leases moving in" value={formatNumber(moveIns.length)} hint="future leases" href={hrefWith(here, {}, { show: 'in' })} />
        {seesMoney ? <NumberCard testId="turnover-deposits" label="Deposits held" value={formatMoney(board.depositsHeldCents)} hint={`${formatMoney(deducted)} in deductions recorded so far`} /> : null}
        {seesMaintenance ? <NumberCard label="Turns last summer" value={formatNumber(history[0]?.turns ?? 0)} hint={history[0]?.avgDays != null ? `${history[0].avgDays} days on average` : undefined} href={hrefWith(here, {}, { show: 'history' })} /> : null}
      </Section>
      <div className="mb-3">
        <Chips current={show} items={[{ key: 'out', label: 'Moving out', href: here, count: moveOuts.length }, { key: 'in', label: 'Moving in', href: hrefWith(here, {}, { show: 'in' }), count: moveIns.length }, ...(seesMaintenance ? [{ key: 'history', label: 'Past summers and inspections', href: hrefWith(here, {}, { show: 'history' }) }] : [])]} />
      </div>

      {show === 'out' ? (
        <Card title="Moving out" description="Open a lease to record what will be kept from the deposit." flush>
          {moveOuts.length === 0 ? (
            <EmptyState title="Nobody is moving out" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Unit</Th>
                  <Th>Resident</Th>
                  <Th>Lease ends</Th>
                  <Th>After them</Th>
                  {seesMoney ? <Th className="text-right">Deposit</Th> : null}
                  {seesMoney ? <Th className="text-right">Deductions</Th> : null}
                  {seesMoney ? <Th className="text-right">To return</Th> : null}
                </tr>
              </thead>
              <tbody>
                {moveOuts.map(({ state, lease, deductedCents, reRented }) => (
                  <RowLink key={lease.id} href={`${basePath}/leases/${lease.id}`} testId="move-out-row">
                    <Td><PageLink href={`${basePath}/leases/${lease.id}`}>{state.unit.name}</PageLink></Td>
                    <Td>{state.activeName ?? '—'}</Td>
                    <Td className="whitespace-nowrap">{lease.endDate ? formatDay(lease.endDate) : '—'}{lease.status === 'current' ? <span className="ml-2"><Badge tone="amber">No notice yet</Badge></span> : null}</Td>
                    <Td>{reRented ? (state.nextName ?? 'Leased') : <Badge tone="red">Nobody signed</Badge>}</Td>
                    {seesMoney ? <Td className="text-right tabular-nums">{formatMoney(lease.depositCents)}</Td> : null}
                    {seesMoney ? <Td className="text-right tabular-nums">{deductedCents ? formatMoney(deductedCents) : '—'}</Td> : null}
                    {seesMoney ? <Td className="text-right tabular-nums">{formatMoney(Math.max(lease.depositCents - deductedCents, 0))}</Td> : null}
                  </RowLink>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ) : null}

      {show === 'in' ? (
        <Card title="Moving in" description="Future leases, soonest first." flush>
          {moveIns.length === 0 ? (
            <EmptyState title="No future leases" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Unit</Th>
                  <Th>Resident</Th>
                  <Th>Lease starts</Th>
                  <Th>Lease document</Th>
                  {seesMoney ? <Th className="text-right">Rent</Th> : null}
                  {seesMoney ? <Th className="text-right">Deposit</Th> : null}
                </tr>
              </thead>
              <tbody>
                {moveIns.map(({ state, lease, name }) => (
                  <RowLink key={lease.id} href={`${basePath}/leases/${lease.id}`} testId="move-in-row">
                    <Td><PageLink href={`${basePath}/leases/${lease.id}`}>{state.unit.name}</PageLink></Td>
                    <Td>{name ?? '—'}</Td>
                    <Td className="whitespace-nowrap">{lease.startDate ? formatDay(lease.startDate) : '—'}</Td>
                    <Td>{lease.signing === 'signed' ? <Badge tone="green">Signed</Badge> : lease.signing === 'out_for_signing' ? <Badge tone="amber">Out for signing</Badge> : lease.signing === 'on_file' ? <Badge>On file</Badge> : <Badge tone="red">None yet</Badge>}</Td>
                    {seesMoney ? <Td className="text-right tabular-nums">{lease.rentCents ? formatMoney(lease.rentCents) : '—'}</Td> : null}
                    {seesMoney ? <Td className="text-right tabular-nums">{lease.depositCents ? formatMoney(lease.depositCents) : '—'}</Td> : null}
                  </RowLink>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ) : null}

      {show === 'history' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Past summers" description="Unit turns by the year the residents moved out." flush>
            {history.length === 0 ? (
              <EmptyState title="No unit turns recorded" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Year</Th>
                    <Th className="text-right">Units turned</Th>
                    <Th className="text-right">Average days</Th>
                    {seesMoney ? <Th className="text-right">Billed</Th> : null}
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={row.year}>
                      <Td>{row.year}</Td>
                      <Td className="text-right tabular-nums">{row.turns}</Td>
                      <Td className="text-right tabular-nums">{row.avgDays ?? '—'}</Td>
                      {seesMoney ? <Td className="text-right tabular-nums">{row.billedCents ? formatMoney(row.billedCents) : '—'}</Td> : null}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <Card title="Latest inspections" flush>
            {inspections.length === 0 ? (
              <EmptyState title="No inspections recorded" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Inspection</Th>
                    <Th>Unit</Th>
                    <Th>Date</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {inspections.map(({ inspection, unitName }) => (
                    <tr key={inspection.id}>
                      <Td>{inspection.name}</Td>
                      <Td>{inspection.unitId ? <PageLink href={`${basePath}/units/${inspection.unitId}`}>{unitName}</PageLink> : '—'}</Td>
                      <Td className="whitespace-nowrap">{inspection.day ? formatDay(inspection.day) : '—'}</Td>
                      <Td>{inspection.status === 'done' ? <Badge tone="green">Done</Badge> : <Badge tone="amber">Not done</Badge>}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      ) : null}
    </>
  );
}
