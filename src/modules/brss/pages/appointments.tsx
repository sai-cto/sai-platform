/**
 * APPOINTMENTS: the list, one appointment (confirm, reschedule, cancel, no-show with their fee
 * rules), and the CALENDAR (a week, by day and 2-hour window, with counts against capacity).
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { fieldBasePath } from '@/core/modules/field-path';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatDay, formatMoney, formatPhone, formatWeekday } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { cn } from '@/ui/cn';
import { appointmentStatusAction, cancelAppointmentAction, noShowAction, rescheduleAction, setCrewAction, updateAppointmentAction } from '../actions';
import { APPOINTMENT_STATUSES, APPOINTMENT_STATUS_LABELS, APPOINTMENT_TYPES, APPOINTMENT_TYPE_LABELS, REGIONS, TIME_WINDOWS, TYPE_COLORS } from '../constants';
import { P } from '../permissions';
import { addDays, isClosedStatus, lateChangeFor } from '../rules';
import { calendarWeek, getAppointmentDetail, listAppointments } from '../services/appointments';
import { PAGE_SIZE, pageOf, today } from '../services/common';
import { mondayOf } from '../services/manager';
import { crewChoices, crewNames, namesOf } from '../services/crew-assignments';
import { AppointmentFields } from './appointment-fields';
import { DialogButton } from './dialog-button';
import { activeFilters, AppointmentStatusBadge, Check, Empty, ExportButton, Fact, Facts, FilterBar, FilterField, hrefWith, Loadable, Note, OrderTypes, PageLink, Section, Select, TestBadge, TypeDot } from './parts';

export function AppointmentsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const filters = { q: searchParams.q, from: searchParams.from, to: searchParams.to, status: searchParams.status, type: searchParams.type, building: searchParams.building, tests: searchParams.tests === '1', page };
  const here = `${basePath}/appointments`;
  return (
    <div className="space-y-4">
      <PageHeader title="Appointments" description="Pickups, deliveries, supplies drop-offs and packing visits." actions={<ExportButton ctx={ctx} list="appointments" searchParams={searchParams} />} />
      <FilterBar
        action={here}
        active={activeFilters(searchParams, ['from', 'to', 'status', 'type'])}
        clearHref={here}
        search={<input name="q" type="search" defaultValue={searchParams.q ?? ''} placeholder="Search: name, dorm, order or AP number" aria-label="Search appointments" className={inputClass} />}
      >
        <FilterField label="From" htmlFor="af-from" className="w-[calc(50%-0.375rem)] sm:w-40">
          <input id="af-from" type="date" name="from" defaultValue={searchParams.from ?? ''} className={inputClass} />
        </FilterField>
        <FilterField label="To" htmlFor="af-to" className="w-[calc(50%-0.375rem)] sm:w-40">
          <input id="af-to" type="date" name="to" defaultValue={searchParams.to ?? ''} className={inputClass} />
        </FilterField>
        <FilterField label="Status" htmlFor="af-status" className="w-[calc(50%-0.375rem)] sm:w-40">
          <Select id="af-status" name="status" defaultValue={searchParams.status ?? ''}>
            <option value="">Any status</option>
            <option value="open">Not finished</option>
            {APPOINTMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {APPOINTMENT_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Type" htmlFor="af-type" className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select id="af-type" name="type" defaultValue={searchParams.type ?? ''}>
            <option value="">Any type</option>
            {APPOINTMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {APPOINTMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>
      <Section title="Appointments" flush>
        <Loadable load={async () => ({ ...(await listAppointments(ctx, filters)), names: await crewNames(ctx) })} what="appointments">
          {({ rows, total, names }) =>
            rows.length === 0 ? (
              <Empty title="No appointments match" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Day</Th>
                      <Th className="max-sm:hidden">Window</Th>
                      <Th>Type</Th>
                      <Th className="max-md:hidden">Where</Th>
                      <Th className="max-sm:hidden">Customer</Th>
                      <Th className="max-lg:hidden">Order</Th>
                      <Th className="max-lg:hidden">Crew</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ appointment: a, orderNumber, firstName, lastName }) => (
                      <RowLink key={a.id} href={`${basePath}/appointments/${a.id}`} testId="appointment-row">
                        <Td className="whitespace-nowrap">
                          {a.day ? formatDay(a.day) : '—'}
                          <span className="block text-xs text-zinc-500 sm:hidden">{a.timeWindow ?? ''}</span>
                        </Td>
                        <Td className="whitespace-nowrap max-sm:hidden">{a.timeWindow ?? '—'}</Td>
                        <Td>
                          <TypeDot type={a.type} />
                          <span className="block max-w-40 truncate text-xs text-zinc-500 md:hidden">{[a.building, a.room].filter(Boolean).join(' ') || a.address1 || ''}</span>
                        </Td>
                        <Td className="max-md:hidden">{[a.building, a.room].filter(Boolean).join(' ') || a.address1 || '—'}</Td>
                        <Td className="max-sm:hidden">{a.contactName ?? (`${firstName ?? ''} ${lastName ?? ''}`.trim() || '—')}</Td>
                        <Td className="tabular-nums max-lg:hidden">{orderNumber ?? '—'}</Td>
                        <Td className="max-w-48 truncate max-lg:hidden">{namesOf(a.crewUserIds, names).join(', ') || <span className="text-zinc-400">Nobody yet</span>}</Td>
                        <Td>
                          <AppointmentStatusBadge status={a.status} />
                        </Td>
                      </RowLink>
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

export async function AppointmentPage({ ctx, params, basePath }: PortalPageProps) {
  const { appointment: a, order, trucks, settings, fees } = await getAppointmentDetail(ctx, params.id ?? '');
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canManage = can(ctx, P.appointmentsManage);
  const closed = isClosedStatus(a.status);
  const late = lateChangeFor({ now: new Date(), day: a.day, window: a.timeWindow, lateHours: settings.lateChangeHours, feeCents: 1 }).late;
  const people = canManage ? await crewChoices(ctx) : [];
  const crew = namesOf(a.crewUserIds, await crewNames(ctx));
  return (
    <div className="space-y-4" data-testid="appointment-page">
      <PageHeader
        title={`${APPOINTMENT_TYPE_LABELS[a.type]} ${a.appointmentNumber}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <AppointmentStatusBadge status={a.status} />
            {a.day ? `${formatWeekday(a.day)} · ${a.timeWindow ?? ''}` : 'No date'}
            {order?.isTest ? <TestBadge /> : null}
            {late && !closed ? <Badge tone="amber">Within {settings.lateChangeHours} h: late-change fees apply</Badge> : null}
          </span>
        }
        actions={
          <>
            <Link href={`${basePath}/visits/${a.id}`} className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-8" data-testid="open-visit">
              Crew view
            </Link>
            {canManage && a.status === 'unconfirmed' ? (
              <ConfirmButton action={appointmentStatusAction.bind(null, slug, mode, a.id, 'confirmed')} variant="primary">
                Confirm
              </ConfirmButton>
            ) : null}
            {canManage && !closed ? (
              <>
                <DialogButton label="Reschedule" title="Move this appointment" testId="reschedule">
                  <ActionForm action={rescheduleAction.bind(null, slug, mode, a.id)} submitLabel="Move">
                    {late ? <Note title={`This is a late change: a ${formatMoney(fees.reschedule)} fee (plus tax) is added unless you waive it.`} /> : <p className="text-sm text-zinc-600">More than {settings.lateChangeHours} hours ahead: no fee.</p>}
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="New day" htmlFor="rs-day">
                        <input id="rs-day" type="date" name="day" defaultValue={a.day ?? ''} className={inputClass} data-testid="rs-day" />
                      </Field>
                      <Field label="Window" htmlFor="rs-window">
                        <Select id="rs-window" name="timeWindow" defaultValue={a.timeWindow ?? TIME_WINDOWS[0]}>
                          {TIME_WINDOWS.map((w) => (
                            <option key={w}>{w}</option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                    <Check name="waiveFee" label="Waive the late fee" />
                    <Check name="override" label="Book anyway (blocked date / short notice)" />
                  </ActionForm>
                </DialogButton>
                <DialogButton label="Cancel" title="Cancel this appointment" variant="danger" testId="cancel-appointment">
                  <ActionForm action={cancelAppointmentAction.bind(null, slug, mode, a.id)} submitLabel="Cancel appointment" submitVariant="dangerSolid">
                    {late ? <Note title={`This is a late cancellation: a ${formatMoney(fees.cancel)} fee (plus tax) is added unless you waive it.`} /> : <p className="text-sm text-zinc-600">More than {settings.lateChangeHours} hours ahead: no fee.</p>}
                    <Check name="waiveFee" label="Waive the late fee" />
                  </ActionForm>
                </DialogButton>
                <DialogButton label="No show" title="The customer did not show" variant="danger" testId="no-show">
                  <ActionForm action={noShowAction.bind(null, slug, mode, a.id)} submitLabel="Mark No Show" submitVariant="dangerSolid">
                    <p className="text-sm">A {formatMoney(fees.noShow)} no-show fee (plus tax) is added to the order.</p>
                    <Check name="waiveFee" label="Waive the fee" />
                  </ActionForm>
                </DialogButton>
              </>
            ) : null}
            {canManage && closed && a.status !== 'cancelled' ? (
              <ConfirmButton action={appointmentStatusAction.bind(null, slug, mode, a.id, 'confirmed')} confirmTitle="Reopen this visit?" confirmBody="The crew can change it again." confirmLabel="Reopen">
                Reopen
              </ConfirmButton>
            ) : null}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Where and who" tone="sky">
          <Facts>
            <Fact label="Region">{a.region}</Fact>
            <Fact label="Building">{a.building}</Fact>
            <Fact label="Room">{a.room}</Fact>
            <Fact label="Elevator">{a.elevator ? 'Yes' : 'No'}</Fact>
            {a.address1 || a.city || a.zip ? (
              <Fact label="Address" wide>
                {[a.address1, a.address2, a.city, a.state, a.zip].filter(Boolean).join(', ')}
              </Fact>
            ) : null}
            <Fact label="Contact">{a.contactName}</Fact>
            <Fact label="Phone">{a.contactPhone ? <a href={`tel:${a.contactPhone}`} className="hover:underline">{formatPhone(a.contactPhone)}</a> : null}</Fact>
            <Fact label="Email" wide>
              {a.contactEmail}
            </Fact>
          </Facts>
        </Section>
        <Section title="Visit" tone="violet">
          <Facts>
            <Fact label="Order">{order ? <PageLink href={`${basePath}/orders/${order.id}`}>{order.orderNumber}</PageLink> : null}</Fact>
            <Fact label="Order types">{order ? <OrderTypes types={order.types} /> : null}</Fact>
            <Fact label="Truck">{trucks.find((t) => t.id === a.truckId)?.name}</Fact>
            <Fact label="Estimated">{`${a.estimatedBoxes ?? 0} boxes, ${a.estimatedNonBoxed ?? 0} non-boxed`}</Fact>
            <Fact label="Packing estimate">{a.packingEstimateHours != null ? `${a.packingEstimateHours} h` : null}</Fact>
            <Fact label="Packing answer">{a.packingAnswer ? (a.packingAnswer === 'yes' ? `Yes, ${a.packingHours} h` : 'No') : null}</Fact>
            <Fact label="Completed">{a.completedAt ? formatDateTime(a.completedAt) : null}</Fact>
            <Fact label="Last reminder">{a.lastReminderSentAt ? `${a.lastReminderType ?? ''} ${formatDateTime(a.lastReminderSentAt)}` : null}</Fact>
          </Facts>
          {a.notes ? <p className="mt-3 rounded bg-zinc-50 p-2 text-sm whitespace-pre-line">{a.notes}</p> : null}
        </Section>
      </div>
      <Section title="Crew on this visit" tone="emerald">
        <p className="mb-3 text-sm text-zinc-600" data-testid="crew-names">
          {crew.length ? crew.join(', ') : 'Nobody yet.'} Crew see a visit in their app (on the day) only when they are on it.
        </p>
        {canManage && people.some((p) => a.crewUserIds.includes(p.userId)) ? (
          <p className="mb-3 flex flex-wrap gap-x-4 text-sm" data-testid="crew-preview">
            {people
              .filter((p) => a.crewUserIds.includes(p.userId))
              .map((p) => (
                <Link key={p.userId} href={`${fieldBasePath(slug, mode)}/as/${p.userId}`} className="inline-flex min-h-11 items-center text-[#B31B1B] underline sm:min-h-0">
                  See {p.name}’s crew app
                </Link>
              ))}
          </p>
        ) : null}
        {canManage ? (
          <ActionForm action={setCrewAction.bind(null, slug, mode, a.id)} submitLabel="Save crew" resetOnSuccess={false}>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-zinc-800">Who goes</legend>
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3" data-testid="crew-choices">
                {people.map((p) => (
                  <label key={p.userId} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
                    <input type="checkbox" name="crew" value={p.userId} defaultChecked={a.crewUserIds.includes(p.userId)} className="size-4" />
                    {p.name}
                  </label>
                ))}
              </div>
            </fieldset>
          </ActionForm>
        ) : null}
      </Section>
      {canManage && !closed && order ? (
        <Section title="Edit details">
          <ActionForm action={updateAppointmentAction.bind(null, slug, mode, a.id)} submitLabel="Save appointment" resetOnSuccess={false}>
            <AppointmentFields orderTypes={order.types} manager value={a} trucks={trucks.filter((t) => t.isActive)} editing />
          </ActionForm>
        </Section>
      ) : null}
    </div>
  );
}

// ---- calendar --------------------------------------------------------------------------------

export function CalendarPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const start = mondayOf(searchParams.week && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.week) ? searchParams.week : today());
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const sunday = days[6] ?? start;
  const here = `${basePath}/calendar`;
  const capacity = Number(searchParams.capacity) > 0 ? Number(searchParams.capacity) : 12;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendar"
        description={`Week of ${formatDay(start)}. Each cell: visits booked in that 2-hour window (capacity ${capacity} per window).`}
        actions={
          <>
            <Link className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-8" href={hrefWith(here, searchParams, { week: addDays(start, -7) })}>
              ← Week before
            </Link>
            <Link className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-8" href={hrefWith(here, searchParams, { week: undefined })}>
              This week
            </Link>
            <Link className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-8" href={hrefWith(here, searchParams, { week: addDays(start, 7) })}>
              Next week →
            </Link>
          </>
        }
      />
      <FilterBar action={here} active={activeFilters(searchParams, ['type', 'region'])} clearHref={hrefWith(here, {}, { week: start })}>
        <input type="hidden" name="week" value={start} />
        <FilterField label="Type" htmlFor="cf-type" className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select id="cf-type" name="type" defaultValue={searchParams.type ?? ''}>
            <option value="">All types</option>
            {APPOINTMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {APPOINTMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Region" htmlFor="cf-region" className="w-[calc(50%-0.375rem)] sm:w-48">
          <Select id="cf-region" name="region" defaultValue={searchParams.region ?? ''}>
            <option value="">All regions</option>
            {REGIONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Capacity per window" htmlFor="cf-cap" className="w-36">
          <input id="cf-cap" name="capacity" defaultValue={capacity} inputMode="numeric" className={inputClass} />
        </FilterField>
      </FilterBar>
      <div className="flex flex-wrap gap-3 text-xs">
        {APPOINTMENT_TYPES.map((t) => (
          <span key={t} className="inline-flex items-center gap-1">
            <span className="inline-block size-3 rounded" style={{ backgroundColor: TYPE_COLORS[t] }} /> {APPOINTMENT_TYPE_LABELS[t]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className="inline-block size-3 rounded bg-zinc-300" /> Blocked
        </span>
      </div>
      <Section title="Week" flush>
        <Loadable load={() => calendarWeek(ctx, start, sunday, { type: searchParams.type, region: searchParams.region })} what="the calendar">
          {({ rows, blocked }) => (
            <div className="overflow-x-auto" data-testid="calendar">
              <table className="w-full min-w-[56rem] table-fixed border-collapse text-xs">
                <thead>
                  <tr>
                    <th className="w-28 border-b border-zinc-200 p-2 text-left text-zinc-500">Window</th>
                    {days.map((d) => {
                      const dayBlocked = blocked.find((b) => b.startDate <= d && b.endDate >= d && b.allDay && b.buildings.length === 0);
                      return (
                        <th key={d} className={cn('border-b border-zinc-200 p-2 text-left', d === today() && 'bg-amber-50')}>
                          <Link href={`${basePath}/today?day=${d}`} className="hover:underline">
                            {formatWeekday(d)}
                          </Link>
                          <span className="block font-normal text-zinc-500">{rows.filter((r) => r.day === d).length} visits</span>
                          {dayBlocked ? <span className="mt-1 block rounded bg-zinc-200 px-1 font-normal">Blocked{dayBlocked.reason ? `: ${dayBlocked.reason}` : ''}</span> : null}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {[...TIME_WINDOWS, null].map((w) => (
                    <tr key={w ?? 'none'} className="align-top">
                      <th className="border-b border-zinc-100 p-2 text-left font-medium text-zinc-600">{w ?? 'No window'}</th>
                      {days.map((d) => {
                        const here = rows.filter((r) => r.day === d && (r.timeWindow ?? null) === w);
                        const windowBlocked = w ? blocked.some((b) => b.startDate <= d && b.endDate >= d && !b.allDay && b.windows.includes(w)) : false;
                        const full = here.length >= capacity;
                        return (
                          <td key={d} className={cn('border-b border-l border-zinc-100 p-1', windowBlocked && 'bg-zinc-100', full && 'bg-red-50')}>
                            {here.length > 0 ? (
                              <span className={cn('mb-1 block text-right font-semibold tabular-nums', full ? 'text-red-700' : 'text-zinc-500')}>
                                {here.length}/{capacity}
                              </span>
                            ) : null}
                            <ul className="space-y-1">
                              {here.slice(0, 8).map((r) => (
                                <li key={r.id}>
                                  <Link href={`${basePath}/appointments/${r.id}`} className="block truncate rounded px-1 py-0.5 text-on-accent hover:opacity-90" style={{ backgroundColor: TYPE_COLORS[r.type] }} title={`${APPOINTMENT_TYPE_LABELS[r.type]} · ${r.building ?? ''} · ${r.contactName ?? ''}`}>
                                    {r.building ?? r.region ?? '—'}
                                    {r.status === 'unconfirmed' ? ' (?)' : ''}
                                  </Link>
                                </li>
                              ))}
                              {here.length > 8 ? (
                                <li>
                                  <Link className="text-zinc-600 underline" href={`${basePath}/appointments?from=${d}&to=${d}`}>
                                    +{here.length - 8} more
                                  </Link>
                                </li>
                              ) : null}
                            </ul>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loadable>
      </Section>
    </div>
  );
}
