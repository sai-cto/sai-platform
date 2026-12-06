/**
 * PERFORMANCE (managers): revenue over a date range, by service and by order type, as HHMC's
 * Performance page has it. Every number links to the orders behind it. How each number is
 * counted is in services/performance.ts and at the bottom of the page.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { cn } from '@/ui/cn';
import { formatDay, formatMoney, formatMoneyShort, formatMonth, formatNumber } from '@/ui/format';
import { APPOINTMENT_TYPE_LABELS, ORDER_TYPE_LABELS } from '../constants';
import { parseRange, RANGE_PRESET_LABELS, RANGE_PRESETS, SERVICE_LABELS, SERVICES, type Bucket, type DayRange, type RangePreset, type Service } from '../rules';
import type { AppointmentType, OrderType } from '../schema';
import { today } from '../services/common';
import { performance, type Performance } from '../services/performance';
import { BrssBanner, hrefWith, Loadable } from './parts';

/** Categorical slots 1–5 (validated: adjacent CVD ΔE ≥ 11.8, normal-vision ΔE ≥ 20.5); values are always labelled too. */
const SERVICE_COLORS: Record<Service, string> = { storage: '#257de0', shipping: '#f47230', supplies: '#00b894', packing: '#f2a600', fees: '#ee7fac' };
const TYPE_COLORS: Record<OrderType, string> = { storage: '#257de0', ship_to_home: '#f47230', ship_to_cornell: '#6a4ce2', supplies: '#00b894', packing: '#f2a600' };
const VISIT_COLORS: Record<AppointmentType, string> = { pickup: '#257de0', delivery: '#f47230', supplies: '#00b894', packing: '#f2a600' };
const RED = '#B31B1B';

/** Dashboard | Performance: the two views of a manager's home page. */
export function HomeTabs({ basePath, current }: { basePath: string; current: 'dashboard' | 'performance' }) {
  const tabs = [
    { key: 'dashboard', label: 'Dashboard', href: basePath },
    { key: 'performance', label: 'Performance', href: `${basePath}/performance` },
  ] as const;
  return (
    <nav aria-label="Home views" className="-mt-2 mb-5 flex gap-1 border-b border-zinc-200 print:hidden" data-testid="home-tabs">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? 'page' : undefined}
          className={cn('-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium sm:min-h-9', t.key === current ? 'border-[#B31B1B] text-zinc-900' : 'border-transparent text-zinc-600 hover:border-zinc-300 hover:text-zinc-900')}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

function rangeText(r: DayRange): string {
  if (r.from && r.to) return `${formatDay(r.from)} – ${formatDay(r.to)}`;
  if (r.from) return `from ${formatDay(r.from)}`;
  if (r.to) return `up to ${formatDay(r.to)}`;
  return 'all time';
}

const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '—');

function bucketLabel(key: string, bucket: Bucket, short = false): string {
  if (bucket === 'year') return key;
  if (bucket === 'month') return short ? formatMonth(key, 'short').split(' ')[0] : formatMonth(key, 'short');
  const d = new Date(`${key}T12:00:00Z`);
  return short ? String(d.getUTCDate()) : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Up or down against the same dates a year earlier: an arrow and words, never colour alone. */
function Change({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return null;
  if (!before) return <span className="text-xs text-zinc-500">nothing the year before</span>;
  const change = (now - before) / before;
  const up = change >= 0;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', up ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
      <span aria-hidden>{up ? '▲' : '▼'}</span>
      {up ? 'Up' : 'Down'} {Math.abs(change * 100).toFixed(1)}% vs last year
    </span>
  );
}

/** A headline number: a coloured band, the value, a line of context; the card links to its records. */
function Headline({ label, value, hint, accent, href, testId, children }: { label: string; value: string; hint?: ReactNode; accent: string; href?: string; testId: string; children?: ReactNode }) {
  const body = (
    <>
      <span className="absolute inset-x-0 top-0 h-1.5 rounded-t-lg" style={{ backgroundColor: accent }} aria-hidden />
      <span className="block text-xs font-medium tracking-wide text-zinc-600 uppercase">{label}</span>
      <span className="mt-1 block truncate text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums" data-testid={`${testId}-value`}>
        {value}
      </span>
      {hint ? <span className="mt-0.5 block text-xs text-zinc-600">{hint}</span> : null}
      {children ? <span className="mt-2 block">{children}</span> : null}
    </>
  );
  const cls = 'relative block min-w-0 overflow-hidden rounded-lg border border-zinc-200 bg-white px-4 pt-4 pb-3 shadow-xs';
  return href ? (
    <Link href={href} className={cn(cls, 'hover:border-zinc-400')} data-testid={testId}>
      {body}
    </Link>
  ) : (
    <div className={cls} data-testid={testId}>
      {body}
    </div>
  );
}

function Panel({ title, subtitle, children, testId }: { title: string; subtitle?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 shadow-xs" data-testid={testId}>
      <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
      {subtitle ? <p className="mb-3 text-sm text-zinc-600">{subtitle}</p> : <div className="mb-3" />}
      {children}
    </section>
  );
}

/** Axis ticks: 0 and three round steps up to the top. */
function ticks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  return [0, step, step * 2, step * 3];
}

/**
 * Columns over time. Each column is one period; `parts` stack bottom-up with a 2px gap; hover or
 * focus a column for its numbers. The table below the chart has every value.
 */
function Columns({ data, bucket, colors, labels, testId }: { data: { key: string; parts: Record<string, number> }[]; bucket: Bucket; colors: Record<string, string>; labels: Record<string, string>; testId: string }) {
  const totals = data.map((d) => Object.values(d.parts).reduce((a, b) => a + b, 0));
  const top = ticks(Math.max(0, ...totals)).at(-1) || 1;
  const every = data.length > 16 ? Math.ceil(data.length / 12) : 1;
  return (
    <div className="relative" data-testid={testId}>
      <div className="relative h-56 pl-14">
        {ticks(Math.max(0, ...totals)).map((t) => (
          <div key={t} className="absolute right-0 left-14 border-t border-zinc-100" style={{ bottom: `${(t / top) * 100}%` }}>
            <span className="absolute -top-2 -left-14 w-12 text-right text-[11px] text-zinc-500 tabular-nums">{formatMoneyShort(t)}</span>
          </div>
        ))}
        <div className="absolute inset-0 left-14 flex items-end gap-[2px] border-b border-zinc-300">
          {data.map((d, i) => {
            const total = totals[i];
            const order = Object.keys(colors).filter((k) => d.parts[k] > 0);
            return (
              <div key={d.key} tabIndex={0} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end outline-none" aria-label={`${bucketLabel(d.key, bucket)}: ${formatMoney(total)}`}>
                <div className="flex w-full flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px] transition-opacity group-hover:opacity-90" style={{ height: `${(total / top) * 100}%` }}>
                  {order.map((k) => (
                    <div key={k} style={{ flexGrow: d.parts[k], flexBasis: 0, backgroundColor: colors[k], minHeight: 1 }} />
                  ))}
                </div>
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-52 -translate-x-1/2 rounded-md border border-zinc-200 bg-white p-2 text-xs shadow-lg group-hover:block group-focus:block">
                  <div className="mb-1 font-semibold text-zinc-900">{bucketLabel(d.key, bucket)}</div>
                  {Object.keys(colors).map((k) =>
                    d.parts[k] ? (
                      <div key={k} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-zinc-700">
                          <span className="size-2.5 rounded-sm" style={{ backgroundColor: colors[k] }} />
                          {labels[k]}
                        </span>
                        <span className="text-zinc-900 tabular-nums">{formatMoney(d.parts[k])}</span>
                      </div>
                    ) : null,
                  )}
                  {Object.keys(colors).length > 1 ? (
                    <div className="mt-1 flex justify-between border-t border-zinc-100 pt-1 font-semibold">
                      <span>Total</span>
                      <span className="tabular-nums">{formatMoney(total)}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex gap-[2px] pl-14">
        {data.map((d, i) => (
          <div key={d.key} className="min-w-0 flex-1 truncate text-center text-[11px] text-zinc-500">
            {i % every === 0 ? bucketLabel(d.key, bucket, true) : ''}
          </div>
        ))}
      </div>
    </div>
  );
}

function Legend({ items }: { items: { color: string; label: string; value?: string }[] }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5 text-zinc-700">
          <span className="size-3 rounded-sm" style={{ backgroundColor: it.color }} aria-hidden />
          {it.label}
          {it.value ? <span className="font-medium text-zinc-900 tabular-nums">{it.value}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export async function PerformancePage({ ctx, basePath, searchParams }: PortalPageProps) {
  const day = today();
  const { range, preset } = parseRange(searchParams, day);
  const here = `${basePath}/performance`;
  const ordersHref = (extra: Record<string, string | undefined> = {}) => hrefWith(`${basePath}/orders`, {}, { from: range.from ?? undefined, to: range.to ?? undefined, ...extra });

  return (
    <div className="space-y-5" data-testid="brss-performance">
      <BrssBanner title="Performance" subtitle={preset === 'all' ? 'All time, every order since BRSS started in Salesforce' : `${preset ? RANGE_PRESET_LABELS[preset] : 'Custom range'} · ${rangeText(range)}`} />
      <HomeTabs basePath={basePath} current="performance" />

      <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-3 shadow-xs lg:flex-row lg:items-end lg:justify-between">
        <nav aria-label="Date range" className="flex flex-wrap gap-1" data-testid="range-presets">
          {RANGE_PRESETS.map((p: RangePreset) => (
            <Link
              key={p}
              href={hrefWith(here, {}, { range: p })}
              aria-current={p === preset ? 'page' : undefined}
              data-testid={`range-${p}`}
              className={cn('inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium sm:min-h-8', p === preset ? 'bg-[#B31B1B] text-white' : 'text-zinc-700 hover:bg-zinc-100')}
            >
              {RANGE_PRESET_LABELS[p]}
            </Link>
          ))}
        </nav>
        <form action={here} method="get" className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-zinc-600">
            From
            <input type="date" name="from" defaultValue={preset ? '' : (range.from ?? '')} className="mt-0.5 block h-11 rounded-md border border-zinc-300 px-2 text-sm sm:h-9" data-testid="range-from" />
          </label>
          <label className="text-xs text-zinc-600">
            To
            <input type="date" name="to" defaultValue={preset ? '' : (range.to ?? '')} className="mt-0.5 block h-11 rounded-md border border-zinc-300 px-2 text-sm sm:h-9" data-testid="range-to" />
          </label>
          <button className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium hover:bg-zinc-50 sm:h-9">Show</button>
        </form>
      </div>

      <Loadable load={() => performance(ctx, range)} what="the numbers">
        {(p) => <Body p={p} ordersHref={ordersHref} />}
      </Loadable>
    </div>
  );
}

function Body({ p, ordersHref }: { p: Performance; ordersHref: (extra?: Record<string, string | undefined>) => string }) {
  const { collected: c, orders: o } = p;
  const servicesTotal = SERVICES.reduce((a, k) => a + p.services[k].cents, 0);
  const visitsTotal = Object.values(p.visits).reduce((a, b) => a + b, 0);
  return (
    <>
      <section aria-label="Headline numbers" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Headline label="Collected" value={formatMoney(c.netCents)} accent="#0aac23" testId="perf-collected" hint={`${formatNumber(c.payments)} payments${c.refundedCents ? `, ${formatMoney(c.refundedCents)} refunded` : ''}`}>
          <Change now={c.netCents} before={p.lastYear?.netCents} />
        </Headline>
        <Headline label="Charged on orders placed" value={formatMoney(o.totalCents)} accent={RED} href={ordersHref()} testId="perf-charged" hint="Order totals, tax and tips included">
          <Change now={o.totalCents} before={p.lastYear?.totalCents} />
        </Headline>
        <Headline label="Orders placed" value={formatNumber(o.count)} accent="#257de0" href={ordersHref()} testId="perf-orders" hint={`${o.count ? formatMoney(Math.round(o.totalCents / o.count)) : '—'} average · ${formatNumber(o.cancelled)} cancelled`}>
          <Change now={o.count} before={p.lastYear?.orders} />
        </Headline>
        <Headline label="Still owed" value={formatMoney(o.outstandingCents)} accent="#f2a600" href={ordersHref({ unpaid: '1' })} testId="perf-owed" hint={`${formatNumber(o.outstandingOrders)} orders placed in this range with unpaid charges`} />
      </section>

      <div className="grid gap-5 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <Panel title="Revenue by service" subtitle="Charges on the orders placed in each period, before tax, discounts and tips." testId="perf-services-chart">
            <Legend items={SERVICES.map((k) => ({ color: SERVICE_COLORS[k], label: SERVICE_LABELS[k] }))} />
            <Columns data={p.series.map((s) => ({ key: s.key, parts: s.services }))} bucket={p.bucket} colors={SERVICE_COLORS} labels={SERVICE_LABELS} testId="services-columns" />
          </Panel>
        </div>
        <div className="xl:col-span-2">
          <Panel title="Service mix" subtitle={`${formatMoney(servicesTotal)} in charges`} testId="perf-services">
            <div className="mb-4 flex h-4 w-full gap-[2px] overflow-hidden rounded-full bg-zinc-100" aria-hidden>
              {SERVICES.filter((k) => p.services[k].cents > 0).map((k) => (
                <div key={k} style={{ flexGrow: p.services[k].cents, flexBasis: 0, backgroundColor: SERVICE_COLORS[k] }} />
              ))}
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-zinc-500">
                  <th className="pb-1 font-medium">Service</th>
                  <th className="pb-1 text-right font-medium">Charges</th>
                  <th className="pb-1 text-right font-medium">Share</th>
                </tr>
              </thead>
              <tbody>
                {SERVICES.map((k) => (
                  <tr key={k} className="border-t border-zinc-100" data-testid={`service-${k}`}>
                    <td className="py-1.5">
                      <span className="flex items-center gap-2">
                        <span className="size-3 rounded-sm" style={{ backgroundColor: SERVICE_COLORS[k] }} aria-hidden />
                        {SERVICE_LABELS[k]}
                      </span>
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{formatMoney(p.services[k].cents)}</td>
                    <td className="py-1.5 text-right text-zinc-600 tabular-nums">{pct(p.services[k].cents, servicesTotal)}</td>
                  </tr>
                ))}
                <tr className="border-t border-zinc-200 text-zinc-600">
                  <td className="py-1">+ Tax</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(o.taxCents)}</td>
                  <td />
                </tr>
                <tr className="text-zinc-600">
                  <td className="py-1">− Discounts</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(o.discountCents)}</td>
                  <td />
                </tr>
                <tr className="text-zinc-600">
                  <td className="py-1">+ Tips</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(o.tipCents)}</td>
                  <td />
                </tr>
                <tr className="border-t border-zinc-300 font-semibold">
                  <td className="py-1.5">Charged on orders</td>
                  <td className="py-1.5 text-right tabular-nums" data-testid="services-reconciled">{formatMoney(servicesTotal + o.taxCents - o.discountCents + o.tipCents)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </Panel>
        </div>
      </div>

      <Panel title="Money collected" subtitle={`Payments by the day they were made (New York time), refunds taken off.${c.withoutOrder ? ` Includes ${formatMoney(c.withoutOrderCents)} from ${formatNumber(c.withoutOrder)} payments not linked to an order.` : ''}`} testId="perf-collected-chart">
        <Columns data={p.series.map((s) => ({ key: s.key, parts: { collected: s.collectedCents } }))} bucket={p.bucket} colors={{ collected: RED }} labels={{ collected: 'Collected' }} testId="collected-columns" />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Orders by type" subtitle="An order with two types (say Storage and Ship to Home) counts under both." testId="perf-types">
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {p.orderTypes.map((t) => (
              <li key={t.type ?? 'none'}>
                <Link href={ordersHref(t.type ? { type: t.type } : {})} className="flex items-center justify-between gap-3 rounded-md border border-zinc-200 px-3 py-2 hover:border-zinc-400" style={{ borderLeft: `6px solid ${t.type ? TYPE_COLORS[t.type] : '#a1a1aa'}` }} data-testid={`type-${t.type ?? 'none'}`}>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-zinc-900">{t.type ? ORDER_TYPE_LABELS[t.type] : 'No type in Salesforce'}</span>
                    <span className="block text-xs text-zinc-600">{formatNumber(t.count)} orders</span>
                  </span>
                  <span className="text-right text-sm font-semibold text-zinc-900 tabular-nums">{formatMoney(t.totalCents)}</span>
                </Link>
              </li>
            ))}
            {p.orderTypes.length === 0 ? <li className="text-sm text-zinc-600">No orders were placed in this range.</li> : null}
          </ul>
        </Panel>
        <Panel title="Visits" subtitle="Visits booked on these days, not counting cancellations and no-shows." testId="perf-visits">
          <ul className="grid grid-cols-2 gap-2">
            {(Object.keys(p.visits) as AppointmentType[]).map((t) => (
              <li key={t} className="rounded-md px-3 py-2" style={{ backgroundColor: `${VISIT_COLORS[t]}14`, borderLeft: `6px solid ${VISIT_COLORS[t]}` }}>
                <span className="block text-xs text-zinc-700">{APPOINTMENT_TYPE_LABELS[t]}</span>
                <span className="block text-xl font-semibold text-zinc-900 tabular-nums">{formatNumber(p.visits[t])}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-zinc-600">{formatNumber(visitsTotal)} visits in all.</p>
        </Panel>
      </div>

      <details className="rounded-lg border border-zinc-200 bg-white p-4 shadow-xs">
        <summary className="cursor-pointer text-sm font-medium text-zinc-900">Show every period as a table</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm" data-testid="perf-table">
            <thead>
              <tr className="text-left text-xs text-zinc-500">
                <th className="pr-3 pb-1 font-medium">Period</th>
                {SERVICES.map((k) => (
                  <th key={k} className="pr-3 pb-1 text-right font-medium">
                    {SERVICE_LABELS[k]}
                  </th>
                ))}
                <th className="pr-3 pb-1 text-right font-medium">Charges</th>
                <th className="pb-1 text-right font-medium">Collected</th>
              </tr>
            </thead>
            <tbody>
              {p.series.map((s) => (
                <tr key={s.key} className="border-t border-zinc-100">
                  <td className="py-1 pr-3 whitespace-nowrap">{bucketLabel(s.key, p.bucket)}</td>
                  {SERVICES.map((k) => (
                    <td key={k} className="py-1 pr-3 text-right tabular-nums">
                      {formatMoney(s.services[k])}
                    </td>
                  ))}
                  <td className="py-1 pr-3 text-right font-medium tabular-nums">{formatMoney(SERVICES.reduce((a, k) => a + s.services[k], 0))}</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(s.collectedCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <section className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700">
        <h2 className="mb-1 font-semibold text-zinc-900">How these numbers are counted</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Collected</strong>: payments on the day they were made, New York time, minus refunds. $1 card checks and $0 records are not money. Per year this matches Salesforce&apos;s own payment totals to the cent.
          </li>
          <li>
            <strong>Charged</strong> and <strong>orders placed</strong>: orders by the day they were placed, test orders left out. Cancelled orders are included because late-cancel fees stay on them.
          </li>
          <li>
            <strong>Revenue by service</strong>: each charge line by what it is for. Storage includes overdue storage and insurance. Shipping includes ship to home, ship to Cornell, flat-rate and pre-arrival. Fees and other covers the peak fee, late changes, no-shows, fuel surcharge, overweight and miscellaneous fees. The lines add up to the orders&apos; subtotal.
          </li>
          <li>
            <strong>Still owed</strong>: the unpaid balance on orders placed in this range that are not cancelled.
          </li>
        </ul>
      </section>
    </>
  );
}
