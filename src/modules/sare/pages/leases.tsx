/** LEASES and RESIDENTS: the lists, one lease (people, ledger, deposit), and one person. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney, formatNumber, formatPhone } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { addDeductionAction, removeDeductionAction } from '../actions';
import { P } from '../permissions';
import { LEASE_FILTERS, PAGE_SIZE, getLeaseDetail, getPerson, listLeases, listPeople, pageOf } from '../services/leases';
import { listRecurringCharges } from '../services/billing-adjustments';
import { leaseLedger } from '../services/money';
import { fullName } from '../services/portfolio';
import { Chips, Fact, Facts, LEASE_STATUS_LABELS, LeaseStatusBadge, PageLink, ROLE_LABELS, SearchBox, Select, formatDay, hrefWith, yearText } from './parts';
import { emergencyContacts } from '../portal/office-people';
import { offersOn } from '../portal/renewals';
import { ContactCard, ReceivedPaymentCard, RenewalCard, RentSharesCard, ReversePaymentButton } from './portal-cards';
import { LeaseBillingCard, VoidLineButton } from './lease-billing';
import { AddPersonCard, LeaseToolsCard, PartyButtons, canChangePeople, canManageLeases } from './lease-tools';
import { PartiesTable } from './properties';
import { LeaseSwitchCard } from './switchover';
import { runHere } from '../switchover';

const FILTER_LABELS: Record<(typeof LEASE_FILTERS)[number], string> = { active: 'Living here now', notice: 'Moving out', future: 'Future', ending: 'Ending in 90 days', past: 'Past', all: 'All' };

export async function LeasesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const seesMoney = can(ctx, P.moneyRead);
  const here = `${basePath}/leases`;
  const status = (LEASE_FILTERS as readonly string[]).includes(searchParams.status ?? '') ? searchParams.status! : 'active';
  const page = pageOf(searchParams.page);
  const { rows, total, years } = await withScope(ctx, P.propertiesRead, (s) => listLeases(s, { status, year: searchParams.year, q: searchParams.q, page }));

  return (
    <div className="space-y-4">
      <PageHeader title="Leases" description="One lease per unit per stay: the residents on it, their co-signers, the dates and the rent." actions={canManageLeases(ctx) ? <Link href={`${here}/new`} className={buttonClass()}>New lease</Link> : undefined} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Chips current={status} items={LEASE_FILTERS.map((key) => ({ key, label: FILTER_LABELS[key], href: hrefWith(here, searchParams, { status: key, page: undefined }) }))} />
        <form action={here} className="flex items-end gap-2">
          <input type="hidden" name="status" value={status} />
          <Field label="Lease year" htmlFor="lease-year">
            <Select id="lease-year" name="year" defaultValue={searchParams.year ?? ''}>
              <option value="">Any year</option>
              {years.map((year) => <option key={year} value={year}>{yearText(year)}</option>)}
            </Select>
          </Field>
          <Field label="Unit or name" htmlFor="lease-q">
            <input id="lease-q" name="q" defaultValue={searchParams.q ?? ''} className={`${inputClass} w-48`} />
          </Field>
          <button className="inline-flex h-9 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm">Show</button>
        </form>
      </div>
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title="No leases match" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Unit</Th>
                  <Th>Residents</Th>
                  <Th>Status</Th>
                  <Th>Lease year</Th>
                  <Th>From</Th>
                  <Th>To</Th>
                  {seesMoney ? <Th className="text-right">Rent</Th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ lease, unitName, name, residents, cosigners }) => (
                  <RowLink key={lease.id} href={`${here}/${lease.id}`} testId="lease-row">
                    <Td><PageLink href={`${here}/${lease.id}`}>{unitName}</PageLink></Td>
                    <Td>{name ?? '—'}{cosigners ? <span className="text-zinc-500"> · {cosigners} co-signer{cosigners === 1 ? '' : 's'}</span> : null}{residents > 1 ? <span className="sr-only"> ({residents} residents)</span> : null}</Td>
                    <Td><LeaseStatusBadge status={lease.status} />{lease.signing === 'out_for_signing' ? <span className="ml-1"><Badge tone="amber">Out for signing</Badge></span> : null}</Td>
                    <Td>{yearText(lease.leaseYear)}</Td>
                    <Td className="whitespace-nowrap">{lease.startDate ? formatDay(lease.startDate) : '—'}</Td>
                    <Td className="whitespace-nowrap">{lease.endDate ? formatDay(lease.endDate) : '—'}</Td>
                    {seesMoney ? <Td className="text-right tabular-nums">{lease.rentCents ? formatMoney(lease.rentCents) : '—'}</Td> : null}
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}

const SIGNING_LABELS = { signed: 'Signed and countersigned', out_for_signing: 'Out for signing', on_file: 'On file' } as const;

export async function LeasePage({ ctx, basePath, params }: PortalPageProps) {
  const seesMoney = can(ctx, P.moneyRead);
  const canDeduct = can(ctx, P.turnoverWrite);
  const canBill = can(ctx, P.billingWrite);
  const { detail, ledger, recurring, offer } = await withScope(ctx, P.propertiesRead, async (s) => ({
    detail: await getLeaseDetail(s, params.id),
    ledger: seesMoney ? await leaseLedger(s, params.id) : null,
    recurring: seesMoney ? await listRecurringCharges(s, params.id) : [],
    offer: can(ctx, P.leasingRead) ? ((await offersOn(s, [params.id]))[0] ?? null) : null,
  }));
  const { lease, unit, property, parties, deductions } = detail;
  const residents = parties.filter((p) => p.role === 'resident');
  const here = runHere(lease);
  const deducted = deductions.reduce((sum, d) => sum + d.amountCents, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${unit.name} · lease year ${yearText(lease.leaseYear)}`}
        description={<><PageLink href={`${basePath}/units/${unit.id}`}>{unit.name}</PageLink> · {property.name} · {residents.length} resident{residents.length === 1 ? '' : 's'}, {parties.length - residents.length} co-signer{parties.length - residents.length === 1 ? '' : 's'}</>}
      />
      {lease.afStillCurrent ? (
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This lease ended, but AppFolio still lists its residents as current: it was never closed out there. It is shown here as a past lease.
        </p>
      ) : null}
      <Card>
        <Facts>
          <Fact label="Status"><LeaseStatusBadge status={lease.status} /></Fact>
          <Fact label="Lease">{lease.startDate ? formatDay(lease.startDate) : '—'} – {lease.endDate ? formatDay(lease.endDate) : 'open'}</Fact>
          <Fact label="Moved in">{lease.moveIn ? formatDay(lease.moveIn) : '—'}</Fact>
          <Fact label={lease.status === 'past' ? 'Moved out' : 'Moving out'}>{lease.moveOut ? formatDay(lease.moveOut) : '—'}</Fact>
          {seesMoney ? <Fact label="Rent">{formatMoney(lease.rentCents)} a month</Fact> : null}
          {seesMoney ? <Fact label="Deposit held">{formatMoney(lease.depositCents)}</Fact> : null}
          <Fact label="Lease document">{lease.signing ? SIGNING_LABELS[lease.signing] : 'None on file'}{lease.countersignedOn ? ` · ${formatDay(lease.countersignedOn)}` : ''}</Fact>
          {seesMoney && ledger ? <Fact label="Owed today"><span className={ledger.owedTodayCents > 0 ? 'font-semibold text-red-700' : undefined}>{formatMoney(ledger.owedTodayCents)}</span></Fact> : null}
        </Facts>
      </Card>

      {seesMoney ? <LeaseSwitchCard ctx={ctx} lease={lease} /> : null}
      <LeaseToolsCard ctx={ctx} basePath={basePath} lease={lease} />

      <Card title="Residents and co-signers" description={here ? 'One resident holds the rent. With shares set below, each roommate is charged their own part.' : "Rent is held on one resident in AppFolio. Roommates' shares are not recorded there."} flush>
        <PartiesTable parties={parties} basePath={basePath} actions={canChangePeople(ctx, lease) ? (party) => <PartyButtons ctx={ctx} lease={lease} party={party} /> : undefined} />
      </Card>
      <AddPersonCard ctx={ctx} lease={lease} parties={parties} />

      {seesMoney ? <RentSharesCard ctx={ctx} lease={lease} residents={parties.filter((p) => p.role === 'resident').map((p) => ({ id: p.personId, name: fullName(p.person), shareCents: p.rentShareCents }))} /> : null}

      {seesMoney ? (
        <Card title="Deposit" description="Record what will be kept from the deposit at move-out. Nothing is charged or refunded from here." tone="amber">
          <Facts>
            <Fact label="Deposit held">{formatMoney(lease.depositCents)}</Fact>
            <Fact label="Deductions">{formatMoney(deducted)}</Fact>
            <Fact label="To return"><span data-testid="deposit-to-return" className="font-semibold">{formatMoney(Math.max(lease.depositCents - deducted, 0))}</span></Fact>
          </Facts>
          {deductions.length > 0 ? (
            <ul className="mt-3 divide-y divide-zinc-100 border-t border-zinc-100 text-sm">
              {deductions.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                  <span>{d.description}</span>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums">{formatMoney(d.amountCents)}</span>
                    {canDeduct ? <ConfirmButton action={removeDeductionAction.bind(null, ctx.business.slug, ctx.environment, d.id)} confirmTitle="Remove this deduction?" confirmLabel="Remove" variant="ghost" size="sm">Remove</ConfirmButton> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {canDeduct ? (
            <ActionForm action={addDeductionAction.bind(null, ctx.business.slug, ctx.environment, lease.id)} submitLabel="Add deduction" className="mt-3 grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]" resetOnSuccess>
              <Field label="What for" htmlFor="deduction-description">
                <input id="deduction-description" name="description" required maxLength={200} placeholder="Cleaning, repair …" className={inputClass} />
              </Field>
              <Field label="Amount ($)" htmlFor="deduction-amount">
                <input id="deduction-amount" name="amount" required inputMode="decimal" placeholder="150.00" className={inputClass} />
              </Field>
            </ActionForm>
          ) : null}
        </Card>
      ) : null}

      {can(ctx, P.leasingRead) && seesMoney ? <RenewalCard ctx={ctx} lease={lease} offer={offer} /> : null}

      {seesMoney && here ? <ReceivedPaymentCard ctx={ctx} leaseId={lease.id} payers={parties.filter((p) => p.role !== 'occupant').map((p) => ({ id: p.personId, name: fullName(p.person) }))} /> : null}

      {seesMoney ? <LeaseBillingCard ctx={ctx} leaseId={lease.id} here={here} recurring={recurring} canBill={canBill} /> : null}

      {seesMoney && ledger ? (
        <Card title="Ledger" description={`Charged ${formatMoney(ledger.chargedCents)} · received ${formatMoney(ledger.paidCents)} · ${formatNumber(ledger.lines.length)} entries. AppFolio's lines are imported; a line posted here can be voided.`} flush>
          {ledger.lines.length === 0 ? (
            <EmptyState title="No charges or payments on this lease" />
          ) : (
            <div className="max-h-[32rem] overflow-y-auto">
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>What</Th>
                    <Th>Who</Th>
                    <Th className="text-right">Charge</Th>
                    <Th className="text-right">Payment</Th>
                    <Th className="text-right">Balance</Th>
                    {canBill ? <Th><span className="sr-only">Void</span></Th> : null}
                  </tr>
                </thead>
                <tbody>
                  {ledger.lines.map((line) => {
                    const unpaid = line.kind === 'charge' ? line.amountCents - (line.paidCents ?? 0) : 0;
                    return (
                      <tr key={line.id}>
                        <Td className="whitespace-nowrap">{formatDay(line.day)}</Td>
                        <Td>{line.kind === 'charge' ? (line.account ?? 'Charge') : `Payment${line.paymentType ? ` · ${line.paymentType}` : ''}`}{line.description ? <span className="text-zinc-500"> · {line.description}</span> : null}{unpaid > 0 ? <span className="ml-2"><Badge tone="red">{formatMoney(unpaid)} unpaid</Badge></span> : null}</Td>
                        <Td>{line.party ?? '—'}</Td>
                        <Td className="text-right tabular-nums">{line.kind === 'charge' ? formatMoney(line.amountCents) : ''}</Td>
                        <Td className="text-right tabular-nums">{line.kind === 'payment' ? formatMoney(line.amountCents) : ''}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(line.balanceCents)}</Td>
                        {canBill ? <Td className="text-right"><VoidLineButton ctx={ctx} line={line} /><ReversePaymentButton ctx={ctx} line={line} lines={ledger.lines} /></Td> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}

export async function PeoplePage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/people`;
  const page = pageOf(searchParams.page);
  const role = searchParams.role === 'resident' || searchParams.role === 'cosigner' ? searchParams.role : 'all';
  const { rows, total } = await withScope(ctx, P.propertiesRead, (s) => listPeople(s, { q: searchParams.q, role, page }));
  return (
    <div className="space-y-4">
      <PageHeader title="Residents" description="Everyone who has lived here or co-signed a lease. Search by name, email or phone." />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips current={role} items={[{ key: 'all', label: 'Everyone', href: hrefWith(here, searchParams, { role: undefined, page: undefined }) }, { key: 'resident', label: 'Residents', href: hrefWith(here, searchParams, { role: 'resident', page: undefined }) }, { key: 'cosigner', label: 'Co-signers', href: hrefWith(here, searchParams, { role: 'cosigner', page: undefined }) }]} />
        <SearchBox action={here} q={searchParams.q} placeholder="Search people" hidden={{ role: role === 'all' ? undefined : role }} />
      </div>
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title="Nobody matches" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Email</Th>
                  <Th>Phone</Th>
                  <Th>Latest lease</Th>
                  <Th>Role</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ person, latest }) => (
                  <RowLink key={person.id} href={`${here}/${person.id}`} testId="person-row">
                    <Td><PageLink href={`${here}/${person.id}`}>{fullName(person)}</PageLink></Td>
                    <Td>{person.email ?? '—'}</Td>
                    <Td className="whitespace-nowrap">{formatPhone(person.phone) || '—'}</Td>
                    <Td>{latest ? `${latest.unitName} · ${yearText(latest.leaseYear)}` : '—'}</Td>
                    <Td>{latest ? ROLE_LABELS[latest.role as keyof typeof ROLE_LABELS] : '—'}</Td>
                    <Td>{latest ? <LeaseStatusBadge status={latest.status} /> : '—'}</Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}

export async function PersonPage({ ctx, basePath, params }: PortalPageProps) {
  const { person, leases, contacts } = await withScope(ctx, P.propertiesRead, async (s) => ({ ...(await getPerson(s, params.id)), contacts: await emergencyContacts(s, params.id) }));
  return (
    <div className="space-y-4">
      <PageHeader title={fullName(person)} description={`${leases.length} lease${leases.length === 1 ? '' : 's'}`} />
      <Card>
        <Facts>
          <Fact label="Email">{person.email ? <a className="underline-offset-4 hover:underline" href={`mailto:${encodeURIComponent(person.email)}`}>{person.email}</a> : '—'}</Fact>
          <Fact label="Phone">{formatPhone(person.phone) || '—'}</Fact>
        </Facts>
      </Card>
      <ContactCard ctx={ctx} person={person} contacts={contacts} />
      <Card title="Leases" flush>
        {leases.length === 0 ? (
          <EmptyState title="Not on any lease" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Unit</Th>
                <Th>Lease year</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>From</Th>
                <Th>To</Th>
              </tr>
            </thead>
            <tbody>
              {leases.map((lease) => (
                <RowLink key={lease.leaseId} href={`${basePath}/leases/${lease.leaseId}`}>
                  <Td><PageLink href={`${basePath}/leases/${lease.leaseId}`}>{lease.unitName}</PageLink></Td>
                  <Td>{yearText(lease.leaseYear)}</Td>
                  <Td>{ROLE_LABELS[lease.role as keyof typeof ROLE_LABELS]}</Td>
                  <Td>{LEASE_STATUS_LABELS[lease.status]}</Td>
                  <Td className="whitespace-nowrap">{lease.startDate ? formatDay(lease.startDate) : '—'}</Td>
                  <Td className="whitespace-nowrap">{lease.endDate ? formatDay(lease.endDate) : '—'}</Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
