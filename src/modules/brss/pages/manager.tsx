/**
 * MANAGER TOOLS: campus move requests, the issue and error log, the outbox (every email and
 * text the app would send, saved, never sent), the housing import, and reports with CSV.
 */
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatDay, formatMoney, formatPhone } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { createMoveAction, issueResolvedAction, updateMoveAction } from '../actions';
import { ALL_BUILDINGS, APPOINTMENT_STATUS_LABELS, APPOINTMENT_TYPE_LABELS, MOVE_STATUSES, MOVE_STATUS_LABELS } from '../constants';
import { P } from '../permissions';
import { addDays } from '../rules';
import { PAGE_SIZE, pageOf, today } from '../services/common';
import { getMoveRequest, listIssues, listMoveRequests } from '../services/manager';
import { getOutboxMessage, listOutbox } from '../services/outbox';
import { deliveriesByDorm, paidByYear, referrers, remindersSent, runReport, storageEnding, unpaidOrders } from '../services/reports';
import { DialogButton } from './dialog-button';
import { HousingImport } from './housing-import';
import { Empty, ExportButton, Fact, Facts, hrefWith, Loadable, Note, PageLink, Section, Select } from './parts';

// ---- campus move requests --------------------------------------------------------------------

type Move = Awaited<ReturnType<typeof getMoveRequest>>;

function MoveFields({ value }: { value?: Move }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Name" htmlFor="m-name">
        <input id="m-name" name="contactName" defaultValue={value?.contactName ?? ''} className={inputClass} />
      </Field>
      <Field label="Email" htmlFor="m-email">
        <input id="m-email" name="contactEmail" type="email" defaultValue={value?.contactEmail ?? ''} className={inputClass} />
      </Field>
      <Field label="Phone" htmlFor="m-phone">
        <input id="m-phone" name="contactPhone" defaultValue={value?.contactPhone ?? ''} className={inputClass} />
      </Field>
      <Field label="Move date" htmlFor="m-date">
        <input id="m-date" type="date" name="moveDate" defaultValue={value?.moveDate ?? ''} className={inputClass} />
      </Field>
      <Field label="From" htmlFor="m-from">
        <input id="m-from" name="fromBuilding" list="brss-buildings" defaultValue={value?.fromBuilding ?? ''} className={inputClass} />
      </Field>
      <Field label="To" htmlFor="m-to">
        <input id="m-to" name="toBuilding" list="brss-buildings" defaultValue={value?.toBuilding ?? ''} className={inputClass} />
      </Field>
      <Field label="What is moving" htmlFor="m-what">
        <input id="m-what" name="whatIsMoving" defaultValue={value?.whatIsMoving ?? ''} className={inputClass} />
      </Field>
      <Field label="Quote ($)" htmlFor="m-quote">
        <input id="m-quote" name="quote" inputMode="decimal" defaultValue={value?.quoteCents != null ? value.quoteCents / 100 : ''} className={inputClass} />
      </Field>
      <Field label="Status" htmlFor="m-status">
        <Select id="m-status" name="status" defaultValue={value?.status ?? 'new'}>
          {MOVE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {MOVE_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Notes" htmlFor="m-notes" className="sm:col-span-2">
        <textarea id="m-notes" name="notes" rows={2} defaultValue={value?.notes ?? ''} className={inputClass} />
      </Field>
      <datalist id="brss-buildings">
        {ALL_BUILDINGS.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>
    </div>
  );
}

export function MovesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/moves`;
  const canManage = can(ctx, P.movesManage);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Campus move requests"
        description="Moves within campus (dorm to dorm). Track each request from New to Done."
        actions={
          canManage ? (
            <DialogButton label="New request" title="New campus move request" wide testId="new-move">
              <ActionForm action={createMoveAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Add request">
                <MoveFields />
              </ActionForm>
            </DialogButton>
          ) : null
        }
      />
      <nav aria-label="Status" className="flex flex-wrap gap-2 text-sm">
        {[undefined, ...MOVE_STATUSES].map((s) => (
          <a key={s ?? 'all'} href={hrefWith(here, {}, { status: s })} className={`inline-flex h-11 items-center rounded-md border px-3 sm:h-8 ${searchParams.status === s || (!s && !searchParams.status) ? 'border-[#B31B1B] bg-red-50' : 'border-zinc-300 bg-white'}`}>
            {s ? MOVE_STATUS_LABELS[s] : 'All'}
          </a>
        ))}
      </nav>
      <Section title="Requests" flush>
        <Loadable load={() => listMoveRequests(ctx, { status: searchParams.status, page })} what="move requests">
          {({ rows, total }) =>
            rows.length === 0 ? (
              <Empty title="No move requests" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>#</Th>
                      <Th>Who</Th>
                      <Th>From → to</Th>
                      <Th>Date</Th>
                      <Th>Quote</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((m) => (
                      <tr key={m.id} data-testid="move-row">
                        <Td>
                          <PageLink href={`${basePath}/moves/${m.id}`}>{m.requestNumber}</PageLink>
                        </Td>
                        <Td>
                          {m.contactName ?? '—'}
                          <span className="block text-xs text-zinc-500">{[m.contactEmail, formatPhone(m.contactPhone)].filter(Boolean).join(' · ')}</span>
                        </Td>
                        <Td>{[m.fromBuilding, m.toBuilding].filter(Boolean).join(' → ') || '—'}</Td>
                        <Td>{m.moveDate ? formatDay(m.moveDate) : '—'}</Td>
                        <Td>{m.quoteCents != null ? formatMoney(m.quoteCents) : '—'}</Td>
                        <Td>
                          <Badge tone={m.status === 'new' ? 'amber' : m.status === 'done' ? 'green' : m.status === 'declined' ? 'neutral' : 'blue'}>{MOVE_STATUS_LABELS[m.status]}</Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
              </>
            )
          }
        </Loadable>
      </Section>
    </div>
  );
}

export async function MovePage({ ctx, params }: PortalPageProps) {
  const move = await getMoveRequest(ctx, params.id ?? '');
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={`Move request ${move.requestNumber}`} description={MOVE_STATUS_LABELS[move.status]} />
      <Section title="Details">
        {can(ctx, P.movesManage) ? (
          <ActionForm action={updateMoveAction.bind(null, ctx.business.slug, ctx.environment, move.id)} submitLabel="Save" resetOnSuccess={false}>
            <MoveFields value={move} />
          </ActionForm>
        ) : (
          <Facts>
            <Fact label="Name">{move.contactName}</Fact>
            <Fact label="From">{move.fromBuilding}</Fact>
            <Fact label="To">{move.toBuilding}</Fact>
          </Facts>
        )}
      </Section>
    </div>
  );
}

// ---- issue and error log ---------------------------------------------------------------------

export function IssuesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/issues`;
  const open = searchParams.open === '1';
  return (
    <div className="space-y-4">
      <PageHeader title="Issues and errors" description="Problems the crew reported and errors the app recorded (and the Salesforce error log, imported)." />
      <Loadable load={() => listIssues(ctx, { open, area: searchParams.area, page })} what="the issue log">
        {({ rows, total, areas }) => (
          <>
            <form action={here} className="flex flex-wrap items-end gap-2">
              <Select name="area" defaultValue={searchParams.area ?? ''} aria-label="Area" className="w-48">
                <option value="">Every area</option>
                {areas.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </Select>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" name="open" value="1" defaultChecked={open} /> Open only
              </label>
              <button className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-9">Apply</button>
            </form>
            <Section title={`Issues (${total})`} flush>
              {rows.length === 0 ? (
                <Empty title="Nothing logged" />
              ) : (
                <>
                  <Table>
                    <thead>
                      <tr>
                        <Th>When</Th>
                        <Th>Area</Th>
                        <Th>What happened</Th>
                        <Th>Record</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((i) => (
                        <tr key={i.id} data-testid="issue-row">
                          <Td>{formatDateTime(i.occurredAt)}</Td>
                          <Td>{i.area}</Td>
                          <Td className="max-w-xl">
                            <span className="line-clamp-3 whitespace-pre-line">{i.message}</span>
                          </Td>
                          <Td className="text-xs">{i.recordRef ?? '—'}</Td>
                          <Td className="text-right">
                            {can(ctx, P.movesManage) ? (
                              <ConfirmButton action={issueResolvedAction.bind(null, ctx.business.slug, ctx.environment, i.id, !i.resolved)} size="sm" variant={i.resolved ? 'ghost' : 'secondary'}>
                                {i.resolved ? 'Reopen' : 'Resolve'}
                              </ConfirmButton>
                            ) : null}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
                </>
              )}
            </Section>
          </>
        )}
      </Loadable>
    </div>
  );
}

// ---- outbox ----------------------------------------------------------------------------------

export function OutboxPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/outbox`;
  return (
    <div className="space-y-4">
      <PageHeader title="Outbox" description="Every email and text the app would send. In this phase they are saved here and NOT sent." />
      <Note tone="blue" title="Customer emails and texts come in a later phase">
        Open a message to preview it exactly as the customer would get it.
      </Note>
      <Section title="Messages" flush>
        <Loadable load={() => listOutbox(ctx, { page, orderId: searchParams.orderId })} what="the outbox">
          {({ rows, total }) =>
            rows.length === 0 ? (
              <Empty title="Nothing in the outbox" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Saved</Th>
                      <Th>Channel</Th>
                      <Th>To</Th>
                      <Th>Subject</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((m) => (
                      <tr key={m.id} data-testid="outbox-row">
                        <Td>{formatDateTime(m.createdAt)}</Td>
                        <Td>{m.channel === 'sms' ? 'Text' : 'Email'}</Td>
                        <Td>{m.toAddress ?? '—'}</Td>
                        <Td>
                          <PageLink href={`${basePath}/outbox/${m.id}`}>{m.subject}</PageLink>
                        </Td>
                        <Td>
                          <Badge>Saved, not sent</Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
              </>
            )
          }
        </Loadable>
      </Section>
    </div>
  );
}

export async function OutboxMessagePage({ ctx, params, basePath }: PortalPageProps) {
  const m = await getOutboxMessage(ctx, params.id ?? '');
  if (!m) return <Empty title="That message no longer exists" />;
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title={m.subject} description={`${m.channel === 'sms' ? 'Text' : 'Email'} to ${m.toAddress ?? '(no address)'} · saved ${formatDateTime(m.createdAt)} · not sent`} />
      <Section title="Preview">
        <div className="rounded-md border border-zinc-200 bg-white p-4" data-testid="outbox-preview">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo */}
          <img src="/brss/BRSS_ReceiptLogo.png" alt="" width={48} height={50} className="mb-3" />
          <p className="text-sm font-semibold">{m.subject}</p>
          <pre className="mt-2 font-sans text-sm whitespace-pre-wrap text-zinc-800">{m.body}</pre>
        </div>
        {m.orderId ? (
          <p className="mt-3 text-sm">
            <PageLink href={`${basePath}/orders/${m.orderId}`}>Open the order</PageLink>
          </p>
        ) : null}
      </Section>
    </div>
  );
}

// ---- housing import --------------------------------------------------------------------------

export function HousingPage({ ctx }: PortalPageProps) {
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Housing import" description="Paste the housing list (NetID, building, room) to update where returning customers live now, before deliveries. Step 1 checks; step 2 saves." />
      <HousingImport slug={ctx.business.slug} mode={ctx.environment} />
    </div>
  );
}

// ---- reports ---------------------------------------------------------------------------------

const REPORTS = [
  { key: 'deliveries', label: 'Deliveries by dorm' },
  { key: 'referrers', label: 'How customers found us' },
  { key: 'unpaid', label: 'Unpaid orders' },
  { key: 'reminders', label: 'Reminders sent' },
  { key: 'storage', label: 'Storage ending and overdue' },
  { key: 'paid', label: 'Money received by year' },
] as const;

export function ReportsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const report = REPORTS.find((r) => r.key === searchParams.report) ?? REPORTS[0];
  const here = `${basePath}/reports`;
  const from = searchParams.from ?? addDays(today(), 1);
  const to = searchParams.to ?? from;
  const exportParams = report.key === 'deliveries' ? { from, to } : {};
  return (
    <div className="space-y-4">
      <PageHeader title="Reports" description="Test orders are left out of every report." actions={<ExportButton ctx={ctx} list={report.key} searchParams={exportParams} />} />
      <nav aria-label="Reports" className="flex flex-wrap gap-2 text-sm">
        {REPORTS.map((r) => (
          <a key={r.key} href={`${here}?report=${r.key}`} data-testid={`report-${r.key}`} className={`inline-flex h-11 items-center rounded-md border px-3 sm:h-8 ${r.key === report.key ? 'border-[#B31B1B] bg-red-50 font-medium' : 'border-zinc-300 bg-white'}`}>
            {r.label}
          </a>
        ))}
      </nav>
      {report.key === 'deliveries' ? (
        <form action={here} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="report" value="deliveries" />
          <label className="text-xs text-zinc-600">
            From
            <input type="date" name="from" defaultValue={from} className={`${inputClass} w-40`} />
          </label>
          <label className="text-xs text-zinc-600">
            To
            <input type="date" name="to" defaultValue={to} className={`${inputClass} w-40`} />
          </label>
          <button className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-9">Show</button>
        </form>
      ) : null}
      <Section title={report.label} flush>
        {report.key === 'deliveries' ? (
          <Loadable load={() => runReport(ctx, (s) => deliveriesByDorm(s, from, to))} what="the report">
            {(rows) =>
              rows.length === 0 ? (
                <Empty title="No deliveries in these days" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Building</Th>
                      <Th>Day</Th>
                      <Th>Window</Th>
                      <Th>Room</Th>
                      <Th>Customer</Th>
                      <Th>Order</Th>
                      <Th>Warehouse</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.appointmentId}>
                        <Td className="font-medium">{r.building}</Td>
                        <Td>{r.day ? formatDay(r.day) : '—'}</Td>
                        <Td>{r.timeWindow}</Td>
                        <Td>{r.room ?? r.address1 ?? '—'}</Td>
                        <Td>{r.customer}</Td>
                        <Td>{r.orderId ? <PageLink href={`${basePath}/orders/${r.orderId}`}>{r.orderNumber}</PageLink> : '—'}</Td>
                        <Td>{[r.warehouseNotes, r.orderLocation].filter(Boolean).join(' · ') || '—'}</Td>
                        <Td>{APPOINTMENT_STATUS_LABELS[r.status]}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )
            }
          </Loadable>
        ) : report.key === 'referrers' ? (
          <Loadable load={() => runReport(ctx, referrers)} what="the report">
            {(rows) => {
              const totals = new Map<string, number>();
              for (const r of rows) totals.set(r.referrer, (totals.get(r.referrer) ?? 0) + r.n);
              return rows.length === 0 ? (
                <Empty title="No customers yet" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>How they found us</Th>
                      <Th className="text-right">Customers</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...totals.entries()]
                      .sort((a, b) => b[1] - a[1])
                      .map(([referrer, n]) => (
                        <tr key={referrer}>
                          <Td>{referrer}</Td>
                          <Td className="text-right tabular-nums">{n}</Td>
                        </tr>
                      ))}
                  </tbody>
                </Table>
              );
            }}
          </Loadable>
        ) : report.key === 'unpaid' ? (
          <Loadable load={() => runReport(ctx, unpaidOrders)} what="the report">
            {(rows) =>
              rows.length === 0 ? (
                <Empty title="Nothing unpaid" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Order</Th>
                      <Th>Placed</Th>
                      <Th>Customer</Th>
                      <Th className="text-right">Unpaid lines</Th>
                      <Th className="text-right">Total</Th>
                      <Th className="text-right">Paid</Th>
                      <Th className="text-right">Balance</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <Td>
                          <PageLink href={`${basePath}/orders/${r.id}`}>{r.orderNumber}</PageLink>
                        </Td>
                        <Td>{formatDay(r.orderDate)}</Td>
                        <Td>{r.customer}</Td>
                        <Td className="text-right tabular-nums">{r.unpaidItems}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(r.totalCents)}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(r.paidCents)}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(Math.max(r.totalCents - r.paidCents, 0))}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )
            }
          </Loadable>
        ) : report.key === 'reminders' ? (
          <Loadable load={() => runReport(ctx, (s) => remindersSent(s))} what="the report">
            {(rows) =>
              rows.length === 0 ? (
                <Empty title="No reminders in the last 7 days" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Reminder</Th>
                      <Th>Sent</Th>
                      <Th>Visit</Th>
                      <Th>Customer</Th>
                      <Th>Order</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.appointmentId}>
                        <Td>{r.lastReminderType ?? '—'}</Td>
                        <Td>{formatDateTime(r.lastReminderSentAt)}</Td>
                        <Td>
                          <PageLink href={`${basePath}/appointments/${r.appointmentId}`}>{`${APPOINTMENT_TYPE_LABELS[r.type]} ${r.day ?? ''} ${r.timeWindow ?? ''}`}</PageLink>
                        </Td>
                        <Td>{r.customer}</Td>
                        <Td>{r.orderNumber ?? '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )
            }
          </Loadable>
        ) : report.key === 'storage' ? (
          <Loadable load={() => runReport(ctx, storageEnding)} what="the report">
            {(rows) =>
              rows.length === 0 ? (
                <Empty title="No storage ending in the next 30 days" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Order</Th>
                      <Th>Customer</Th>
                      <Th>Storage ends</Th>
                      <Th>Delivery arranged</Th>
                      <Th>Overdue</Th>
                      <Th>Due today</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.order.id}>
                        <Td>
                          <PageLink href={`${basePath}/orders/${r.order.id}`}>{r.order.orderNumber}</PageLink>
                        </Td>
                        <Td>{r.customer}</Td>
                        <Td>{r.order.storageExpirationDate ? formatDay(r.order.storageExpirationDate) : '—'}</Td>
                        <Td>{r.deliveryArranged ? 'Yes' : <Badge tone="amber">No</Badge>}</Td>
                        <Td>{r.overdue ? <Badge tone="red">Overdue</Badge> : '—'}</Td>
                        <Td>{r.due === 'charge' ? 'Overdue charge (switch is on)' : r.due === 'final_warning' ? 'Final warning' : r.due === 'notice' ? 'Storage-end notice' : '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )
            }
          </Loadable>
        ) : (
          <Loadable load={() => runReport(ctx, paidByYear)} what="the report">
            {(rows) =>
              rows.length === 0 ? (
                <Empty title="No payments yet" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Year</Th>
                      <Th className="text-right">Payments</Th>
                      <Th className="text-right">Received</Th>
                      <Th className="text-right">Refunded</Th>
                      <Th className="text-right">Net</Th>
                    </tr>
                  </thead>
                  <tbody data-testid="paid-by-year">
                    {rows.map((r) => (
                      <tr key={r.year}>
                        <Td>{r.year}</Td>
                        <Td className="text-right tabular-nums">{r.payments}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(Number(r.paidCents))}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(Number(r.refundedCents))}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(Number(r.paidCents) - Number(r.refundedCents))}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )
            }
          </Loadable>
        )}
      </Section>
    </div>
  );
}
