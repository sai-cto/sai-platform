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
function Columns({ data, bucket, colors, labels, testId, grouped = false, money = true }: { data: { key: string; parts: Record<string, number> }[]; bucket: Bucket; colors: Record<string, string>; labels: Record<string, string>; testId: string; grouped?: boolean; money?: boolean }) {
  const fmt = (v: number) => (money ? formatMoney(v) : formatNumber(v));
  const totals = data.map((d) => (grouped ? Math.max(0, ...Object.values(d.parts)) : Object.values(d.parts).reduce((a, b) => a + b, 0)));
  const top = ticks(Math.max(0, ...totals)).at(-1) || 1;
  const every = data.length > 16 ? Math.ceil(data.length / 12) : 1;
  return (
    <div className="relative" data-testid={testId}>
      <div className="relative h-56 pl-14">
        {ticks(Math.max(0, ...totals)).map((t) => (
          <div key={t} className="absolute right-0 left-14 border-t border-zinc-100" style={{ bottom: `${(t / top) * 100}%` }}>
            <span className="absolute -top-2 -left-14 w-12 text-right text-[11px] text-zinc-500 tabular-nums">{money ? formatMoneyShort(t) : formatNumber(t)}</span>
          </div>
        ))}
        <div className="absolute inset-0 left-14 flex items-end gap-[2px] border-b border-zinc-300">
          {data.map((d, i) => {
            const total = totals[i];
            const order = Object.keys(colors).filter((k) => d.parts[k] > 0);
            return (
              <div key={d.key} tabIndex={0} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end outline-none" aria-label={`${bucketLabel(d.key, bucket)}: ${Object.keys(colors).map((k) => `${labels[k]} ${fmt(d.parts[k] ?? 0)}`).join(', ')}`}>
                {grouped ? (
                  <div className="flex h-full w-full items-end justify-center gap-[2px] transition-opacity group-hover:opacity-90">
                    {Object.keys(colors).map((k) => (
                      <div key={k} className="min-w-0 flex-1 rounded-t-[4px]" style={{ height: `${((d.parts[k] ?? 0) / top) * 100}%`, backgroundColor: colors[k] }} />
                    ))}
                  </div>
                ) : (
                  <div className="flex w-full flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px] transition-opacity group-hover:opacity-90" style={{ height: `${(total / top) * 100}%` }}>
                    {order.map((k) => (
                      <div key={k} style={{ flexGrow: d.parts[k], flexBasis: 0, backgroundColor: colors[k], minHeight: 1 }} />
                    ))}
                  </div>
                )}
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-52 -translate-x-1/2 rounded-md border border-zinc-200 bg-white p-2 text-xs shadow-lg group-hover:block group-focus:block">
                  <div className="mb-1 font-semibold text-zinc-900">{bucketLabel(d.key, bucket)}</div>
                  {Object.keys(colors).map((k) =>
                    d.parts[k] || grouped ? (
                      <div key={k} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-zinc-700">
                          <span className="size-2.5 rounded-sm" style={{ backgroundColor: colors[k] }} />
                          {labels[k]}
                        </span>
                        <span className="text-zinc-900 tabular-nums">{fmt(d.parts[k] ?? 0)}</span>
                      </div>
                    ) : null,
                  )}
                  {Object.keys(colors).length > 1 && !grouped ? (
                    <div className="mt-1 flex justify-between border-t border-zinc-100 pt-1 font-semibold">
                      <span>Total</span>
                      <span className="tabular-nums">{fmt(total)}</span>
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

      <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-3 shadow-xs lg:flex-row lg:items-end lg:justify-between">
        <nav aria-label="Date range" className="flex flex-wrap gap-1" data-testid="range-presets">
          {RANGE_PRESETS.map((p: RangePreset) => (
            <Link
              key={p}
              href={hrefWith(here, {}, { range: p })}
              aria-current={p === preset ? 'page' : undefined}
              data-testid={`range-${p}`}
              className={cn('inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium sm:min-h-8', p === preset ? 'bg-[#B31B1B] text-on-accent' : 'text-zinc-700 hover:bg-zinc-100')}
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

/** A ring of coloured arcs (2px gaps) with the total in the middle; the list beside it carries every value. */
function Donut({ items, centre, sub, testId }: { items: { key: string; label: string; detail?: string; color: string; value: number }[]; centre: string; sub: string; testId: string }) {
  const total = items.reduce((a, i) => a + i.value, 0);
  const r = 70;
  const c = 2 * Math.PI * r;
  const gap = items.filter((i) => i.value > 0).length > 1 ? 2 : 0;
  let at = 0;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center" data-testid={testId}>
      <svg viewBox="0 0 180 180" className="size-44 shrink-0" role="img" aria-label={`${sub}: ${items.map((i) => `${i.label} ${pct(i.value, total)}`).join(', ')}`}>
        <circle cx="90" cy="90" r={r} fill="none" stroke="#f4f4f5" strokeWidth="26" />
        {total > 0
          ? items.map((i) => {
              const len = (i.value / total) * c;
              const seg = (
                <circle key={i.key} cx="90" cy="90" r={r} fill="none" stroke={i.color} strokeWidth="26" strokeDasharray={`${Math.max(len - gap, 0)} ${c}`} strokeDashoffset={-at} transform="rotate(-90 90 90)">
                  <title>{`${i.label}: ${pct(i.value, total)}`}</title>
                </circle>
              );
              at += len;
              return seg;
            })
          : null}
        <text x="90" y="88" textAnchor="middle" className="fill-zinc-900 text-[17px] font-semibold">
          {centre}
        </text>
        <text x="90" y="106" textAnchor="middle" className="fill-zinc-500 text-[10px]">
          {sub}
        </text>
      </svg>
      <ul className="w-full min-w-0 space-y-1.5 text-sm">
        {items.map((i) => (
          <li key={i.key} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2 text-zinc-700">
              <span className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: i.color }} aria-hidden />
              <span className="min-w-0">
                <span className="block truncate">{i.label}</span>
                {i.detail ? <span className="block text-xs text-zinc-500 tabular-nums">{i.detail}</span> : null}
              </span>
            </span>
            <span className="shrink-0 text-zinc-900 tabular-nums">
              {pct(i.value, total)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars, longest first; each row links to its records. */
function Bars({ rows, testId }: { rows: { key: string; label: string; color: string; value: number; display: string; detail: string; href?: string }[]; testId: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5" data-testid={testId}>
      {rows.map((r) => {
        const inner = (
          <>
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium text-zinc-900">{r.label}</span>
              <span className="shrink-0 font-semibold text-zinc-900 tabular-nums">{r.display}</span>
            </span>
            <span className="mt-1 flex items-center gap-2">
              <span className="h-3 min-w-0 flex-1 rounded-full bg-zinc-100">
                <span className="block h-3 rounded-full" style={{ width: `${Math.max((r.value / max) * 100, r.value ? 1.5 : 0)}%`, backgroundColor: r.color }} />
              </span>
              <span className="w-40 shrink-0 text-right text-xs text-zinc-600">{r.detail}</span>
            </span>
          </>
        );
        return (
          <li key={r.key} data-testid={`${testId}-${r.key}`}>
            {r.href ? (
              <Link href={r.href} className="block rounded-md px-1 py-0.5 hover:bg-zinc-50">
                {inner}
              </Link>
            ) : (
              <div className="px-1 py-0.5">{inner}</div>
            )}
          </li>
        );
      })}
      {rows.length === 0 ? <li className="text-sm text-zinc-600">Nothing in this range.</li> : null}
    </ul>
  );
}

const REFERRER_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const BRAND_COLORS: Record<string, string> = { Visa: '#257de0', MasterCard: '#f47230', 'American Express': '#00b894', Discover: '#f2a600', 'Diners Club': '#ee7fac' };
const OTHER_COLORS = ['#008a17', '#6a4ce2', '#ec4647'];

function Body({ p, ordersHref }: { p: Performance; ordersHref: (extra?: Record<string, string | undefined>) => string }) {
  const { collected: c, orders: o } = p;
  const servicesTotal = SERVICES.reduce((a, k) => a + p.services[k].cents, 0);
  const visitsTotal = Object.values(p.visits).reduce((a, b) => a + b, 0);
  const hasLastYear = p.lastYear !== null;
  let other = 0;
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
        <div className="min-w-0 xl:col-span-3">
          <Panel title="Revenue by service" subtitle="Charges on the orders placed in each period, before tax, discounts and tips. Hover a column for its numbers." testId="perf-services-chart">
            <Legend items={SERVICES.map((k) => ({ color: SERVICE_COLORS[k], label: SERVICE_LABELS[k] }))} />
            <Columns data={p.series.map((s) => ({ key: s.key, parts: s.services }))} bucket={p.bucket} colors={SERVICE_COLORS} labels={SERVICE_LABELS} testId="services-columns" />
          </Panel>
        </div>
        <div className="min-w-0 xl:col-span-2">
          <Panel title="Service mix" subtitle={`${formatMoney(servicesTotal)} in charges`} testId="perf-services">
            <Donut testId="services-donut" centre={formatMoneyShort(servicesTotal)} sub="in charges" items={SERVICES.map((k) => ({ key: k, label: SERVICE_LABELS[k], color: SERVICE_COLORS[k], value: p.services[k].cents }))} />
            <table className="mt-4 w-full text-sm">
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
                  </tr>
                ))}
                <tr className="border-t border-zinc-200 text-zinc-600">
                  <td className="py-1">+ Tax</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(o.taxCents)}</td>
                </tr>
                <tr className="text-zinc-600">
                  <td className="py-1">− Discounts</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(o.discountCents)}</td>
                </tr>
                <tr className="text-zinc-600">
                  <td className="py-1">+ Tips</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(o.tipCents)}</td>
                </tr>
                <tr className="border-t border-zinc-300 font-semibold">
                  <td className="py-1.5">Charged on orders</td>
                  <td className="py-1.5 text-right tabular-nums" data-testid="services-reconciled">
                    {formatMoney(servicesTotal + o.taxCents - o.discountCents + o.tipCents)}
                  </td>
                </tr>
              </tbody>
            </table>
          </Panel>
        </div>
      </div>

      <Panel
        title={hasLastYear ? 'Money collected, against a year earlier' : 'Money collected'}
        subtitle={`Payments by the day they were made (New York time), refunds taken off.${c.withoutOrder ? ` Includes ${formatMoney(c.withoutOrderCents)} from ${formatNumber(c.withoutOrder)} payments not linked to an order.` : ''}`}
        testId="perf-collected-chart"
      >
        {hasLastYear ? (
          <>
            <Legend items={[{ color: RED, label: 'This period', value: formatMoney(c.netCents) }, { color: '#84b9f3', label: 'Same dates a year earlier', value: formatMoney(p.lastYear!.netCents) }]} />
            <Columns grouped data={p.series.map((s) => ({ key: s.key, parts: { now: s.collectedCents, before: s.lastYearCents ?? 0 } }))} bucket={p.bucket} colors={{ now: RED, before: '#84b9f3' }} labels={{ now: 'This period', before: 'A year earlier' }} testId="collected-columns" />
          </>
        ) : (
          <Columns data={p.series.map((s) => ({ key: s.key, parts: { collected: s.collectedCents } }))} bucket={p.bucket} colors={{ collected: RED }} labels={{ collected: 'Collected' }} testId="collected-columns" />
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Revenue by order type" subtitle="Order totals. An order with two types (say Storage and Ship to Home) counts under both." testId="perf-types">
          <Bars
            testId="type"
            rows={p.orderTypes.map((t) => ({
              key: t.type ?? 'none',
              label: t.type ? ORDER_TYPE_LABELS[t.type] : 'No type in Salesforce',
              color: t.type ? TYPE_COLORS[t.type] : '#a1a1aa',
              value: t.totalCents,
              display: formatMoney(t.totalCents),
              detail: `${formatNumber(t.count)} orders · ${t.count ? formatMoney(Math.round(t.totalCents / t.count)) : '—'} avg`,
              href: ordersHref(t.type ? { type: t.type } : {}),
            }))}
          />
        </Panel>
        <Panel title="Where customers come from" subtitle="Orders placed, by how the customer heard about BRSS (from their Salesforce profile)." testId="perf-referrers">
          <Bars
            testId="referrer"
            rows={p.referrers.map((r, i) => ({
              key: r.referrer ?? 'none',
              label: r.referrer ?? 'Not given',
              color: r.referrer ? REFERRER_COLORS[i % REFERRER_COLORS.length] : '#a1a1aa',
              value: r.orders,
              display: `${formatNumber(r.orders)} orders`,
              detail: `${formatMoney(r.totalCents)} · ${pct(r.orders, o.count)}`,
            }))}
          />
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-5">
        <div className="min-w-0 xl:col-span-3">
          <Panel title="Visits" subtitle={`${formatNumber(visitsTotal)} visits on these days, not counting cancellations and no-shows.`} testId="perf-visits">
            <Legend items={(Object.keys(p.visits) as AppointmentType[]).map((t) => ({ color: VISIT_COLORS[t], label: APPOINTMENT_TYPE_LABELS[t], value: formatNumber(p.visits[t]) }))} />
            <Columns money={false} data={p.series.map((s) => ({ key: s.key, parts: s.visits }))} bucket={p.bucket} colors={VISIT_COLORS} labels={APPOINTMENT_TYPE_LABELS} testId="visits-columns" />
          </Panel>
        </div>
        <div className="min-w-0 xl:col-span-2">
          <Panel title="How customers paid" subtitle={`${formatMoney(c.netCents)} collected, by card`} testId="perf-cards">
            <Donut
              testId="cards-donut"
              centre={formatNumber(c.payments)}
              sub="payments"
              items={p.cardBrands.map((b) => ({ key: b.brand, label: b.brand, detail: formatMoney(b.cents), color: BRAND_COLORS[b.brand] ?? OTHER_COLORS[other++ % OTHER_COLORS.length], value: b.cents }))}
            />
          </Panel>
        </div>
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
                <th className="pr-3 pb-1 text-right font-medium">Collected</th>
                {hasLastYear ? <th className="pr-3 pb-1 text-right font-medium">A year earlier</th> : null}
                <th className="pb-1 text-right font-medium">Visits</th>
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
                  <td className="py-1 pr-3 text-right tabular-nums">{formatMoney(s.collectedCents)}</td>
                  {hasLastYear ? <td className="py-1 pr-3 text-right text-zinc-600 tabular-nums">{formatMoney(s.lastYearCents ?? 0)}</td> : null}
                  <td className="py-1 text-right tabular-nums">{formatNumber(Object.values(s.visits).reduce((x, y) => x + y, 0))}</td>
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
          <li>
            <strong>A year earlier</strong>: the same dates one year before. Not shown for all time.
          </li>
        </ul>
      </section>
    </>
  );
}
