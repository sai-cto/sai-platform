/**
 * The Performance page's charts. They draw the same summary the number cards show (no other
 * queries), so a chart can never disagree with its card; tests/integration/hhmc-dashboard.test.ts
 * checks that each chart adds up to its card. Every value is also in the tables below the charts.
 *
 * Colours: the validated categorical slots (adjacent CVD ΔE ≥ 11.8), always with labels.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { formatMoney, formatMoneyShort, formatMonth, formatNumber } from '@/ui/format';
import type { DashboardList, DashboardRange, ListFilters, dashboardSummary } from '../services/dashboard';

export type Summary = Awaited<ReturnType<typeof dashboardSummary>>;

export const BLUE = '#257de0';
export const ORANGE = '#f47230';
export const TEAL = '#00b894';
export const YELLOW = '#f2a600';
export const PINK = '#ee7fac';
export const GREEN = '#008a17';
export const PURPLE = '#6a4ce2';
export const RED = '#ec4647';
const SLOTS = [BLUE, ORANGE, TEAL, YELLOW, PINK, GREEN, PURPLE, RED];
const GREY = '#a1a1aa';
const LIGHT_BLUE = '#84b9f3';

/** "1 job", "2 jobs". */
const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '—');

/** The same dates one year earlier (29 February becomes the 28th); none for an open-ended range. */
export function yearEarlier(range: DashboardRange): DashboardRange | null {
  if (!range.from || !range.to) return null;
  const back = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
    return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  };
  return { from: back(range.from), to: back(range.to) };
}

/** The month a year later ("2025-03" → "2026-03"): where last year's month sits on this year's chart. */
const yearLater = (month: string) => `${Number(month.slice(0, 4)) + 1}${month.slice(4)}`;

/** Up or down against the same dates a year earlier: an arrow and words, never colour alone. */
export function Change({ now, before }: { now: number | null | undefined; before: number | null | undefined }) {
  if (now === null || now === undefined || before === null || before === undefined) return null;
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

export function Panel({ title, subtitle, children, testId, className }: { title: string; subtitle?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-lg border border-zinc-200 bg-white p-4 shadow-xs', className)} data-testid={testId}>
      <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
      {subtitle ? <p className="mb-3 text-sm text-zinc-600">{subtitle}</p> : <div className="mb-3" />}
      {children}
    </section>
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

/** Axis ticks: 0 and three round steps up to the top (whole numbers for counts). */
function ticks(max: number, whole = false): number[] {
  if (max <= 0) return [0];
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const found = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const step = whole ? Math.max(1, Math.ceil(found)) : found;
  return [0, step, step * 2, step * 3];
}

/**
 * Columns by month, side by side for each series; hover or focus a month for its numbers. Each
 * month links to its list when `href` is given.
 */
function MonthColumns({
  data,
  series,
  testId,
  money = true,
  href,
}: {
  data: { month: string; values: Record<string, number> }[];
  series: { key: string; label: string; color: string }[];
  testId: string;
  money?: boolean;
  href?: (month: string) => string;
}) {
  const fmt = (v: number) => (money ? formatMoney(v) : formatNumber(v));
  const max = Math.max(0, ...data.flatMap((d) => series.map((s) => d.values[s.key] ?? 0)));
  const marks = ticks(max, !money);
  const top = marks.at(-1) || 1;
  const every = data.length > 16 ? Math.ceil(data.length / 12) : 1;
  const manyYears = new Set(data.map((d) => d.month.slice(0, 4))).size > 1;
  const short = (m: string) => `${formatMonth(m, 'short').split(' ')[0]}${manyYears ? ` ’${m.slice(2, 4)}` : ''}`;
  return (
    <div className="relative" data-testid={testId}>
      <div className="relative h-56 pl-14">
        {marks.map((t) => (
          <div key={t} className="absolute right-0 left-14 border-t border-zinc-100" style={{ bottom: `${(t / top) * 100}%` }}>
            <span className="absolute -top-2 -left-14 w-12 text-right text-[11px] text-zinc-500 tabular-nums">{money ? formatMoneyShort(t) : formatNumber(t)}</span>
          </div>
        ))}
        <div className="absolute inset-0 left-14 flex items-end gap-[3px] border-b border-zinc-300">
          {data.map((d) => {
            const label = formatMonth(d.month, 'short');
            const columns = (
              <div className="flex h-full w-full items-end justify-center gap-[2px] transition-opacity group-hover:opacity-90">
                {series.map((s) => (
                  <div key={s.key} className="min-w-0 flex-1 rounded-t-[4px]" style={{ height: `${((d.values[s.key] ?? 0) / top) * 100}%`, backgroundColor: s.color, minHeight: d.values[s.key] ? 2 : 0 }} />
                ))}
              </div>
            );
            const tip = (
              <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-52 -translate-x-1/2 rounded-md border border-zinc-200 bg-white p-2 text-xs shadow-lg group-hover:block group-focus:block">
                <span className="mb-1 block font-semibold text-zinc-900">{label}</span>
                {series.map((s) => (
                  <span key={s.key} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-zinc-700">
                      <span className="size-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
                      {s.label}
                    </span>
                    <span className="text-zinc-900 tabular-nums">{fmt(d.values[s.key] ?? 0)}</span>
                  </span>
                ))}
              </span>
            );
            const aria = `${label}: ${series.map((s) => `${s.label} ${fmt(d.values[s.key] ?? 0)}`).join(', ')}`;
            const cls = 'group relative flex h-full min-w-0 flex-1 flex-col justify-end outline-none';
            return href ? (
              <Link key={d.month} href={href(d.month)} className={cls} aria-label={aria}>
                {columns}
                {tip}
              </Link>
            ) : (
              <div key={d.month} tabIndex={0} className={cls} aria-label={aria}>
                {columns}
                {tip}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex gap-[3px] pl-14">
        {data.map((d, i) => (
          <div key={d.month} className="min-w-0 flex-1 truncate text-center text-[11px] text-zinc-500">
            {i % every === 0 ? short(d.month) : ''}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A ring of coloured arcs (2px gaps) with the total in the middle; the list beside it carries every value. */
function Donut({ items, centre, sub, testId }: { items: { key: string; label: string; detail?: string; color: string; value: number; href?: string }[]; centre: string; sub: string; testId: string }) {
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
        {items.map((i) => {
          const row = (
            <>
              <span className="flex min-w-0 items-center gap-2 text-zinc-700">
                <span className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: i.color }} aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate">{i.label}</span>
                  {i.detail ? <span className="block text-xs text-zinc-500 tabular-nums">{i.detail}</span> : null}
                </span>
              </span>
              <span className="shrink-0 text-zinc-900 tabular-nums">{pct(i.value, total)}</span>
            </>
          );
          return (
            <li key={i.key}>
              {i.href ? (
                <Link href={i.href} className="flex items-center justify-between gap-2 rounded-md hover:bg-zinc-50">
                  {row}
                </Link>
              ) : (
                <span className="flex items-center justify-between gap-2">{row}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Horizontal bars; each row links to its list. */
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
              <span className="w-36 shrink-0 text-right text-xs text-zinc-600">{r.detail}</span>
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

/** The month-by-month numbers the charts draw, with last year's collected moved onto this year's months. */
export function chartMonths(summary: Summary, lastYear: Summary | null) {
  const before = new Map((lastYear?.byMonth ?? []).map((m) => [yearLater(m.month), m.collectedCents ?? 0]));
  return summary.byMonth.map((m) => ({ ...m, lastYearCollectedCents: lastYear ? (before.get(m.month) ?? 0) : null }));
}

/** All the charts, in the order a manager reads them: money, the pipeline, where jobs come from. */
export function PerformanceCharts({
  summary,
  lastYear,
  rangeLabel,
  listHref,
}: {
  summary: Summary;
  lastYear: Summary | null;
  rangeLabel: string;
  listHref: (list: DashboardList, extra?: ListFilters) => string;
}) {
  const months = chartMonths(summary, lastYear);
  const seesMoney = summary.invoicedCents !== null;
  const seesPayments = summary.collectedCents !== null;
  const { estimates, booked, leads, requests } = summary;
  const notYetDue = summary.open && summary.pastDue ? summary.open.cents - summary.pastDue.cents : 0;
  const sources = summary.bySource;
  const sourceColor = (i: number) => SLOTS[i % SLOTS.length];

  const funnel = [
    ...(leads ? [{ key: 'leads', label: 'Leads created', value: leads.count, list: 'leads' as const, detail: `of ${formatNumber(leads.enquiries)} enquiries` }] : []),
    { key: 'requests', label: 'New work requests', value: requests.count, list: 'requests' as const, detail: 'unique moves opened' },
    { key: 'sent', label: 'Estimates sent', value: estimates.sent, list: 'sent' as const, detail: `for ${count(estimates.sentJobs, 'work request')}` },
    { key: 'viewed', label: 'Viewed', value: estimates.viewed, list: 'viewed' as const, detail: `${pct(estimates.viewed, estimates.sent)} of sent` },
    { key: 'signed', label: 'Signed', value: estimates.signed, list: 'signed' as const, detail: `${pct(estimates.signed, estimates.sent)} of sent` },
    { key: 'booked', label: 'Jobs booked', value: booked.count, list: 'booked' as const, detail: booked.amountCents !== null ? formatMoney(booked.amountCents) : 'booked in this range' },
  ];
  const FUNNEL_COLORS = [BLUE, ORANGE, TEAL, YELLOW, PINK, GREEN];

  return (
    <div className="mb-5 space-y-5" data-testid="performance-charts">
      {seesMoney ? (
        <div className="grid gap-5 xl:grid-cols-5">
          <Panel
            className="xl:col-span-3"
            title="Money by month"
            subtitle="Booked revenue (signed estimates, no card fee), invoiced and collected, by the month they happened. Click a month for its jobs."
            testId="chart-money"
          >
            <Legend
              items={[
                { color: ORANGE, label: 'Booked', value: formatMoney(booked.amountCents ?? 0) },
                { color: BLUE, label: 'Invoiced', value: formatMoney(summary.invoicedCents ?? 0) },
                ...(seesPayments ? [{ color: TEAL, label: 'Collected', value: formatMoney(summary.collectedCents ?? 0) }] : []),
              ]}
            />
            <MonthColumns
              testId="money-columns"
              data={months.map((m) => ({ month: m.month, values: { booked: m.bookedCents ?? 0, invoiced: m.invoicedCents ?? 0, collected: m.collectedCents ?? 0 } }))}
              series={[
                { key: 'booked', label: 'Booked', color: ORANGE },
                { key: 'invoiced', label: 'Invoiced', color: BLUE },
                ...(seesPayments ? [{ key: 'collected', label: 'Collected', color: TEAL }] : []),
              ]}
              href={(month) => listHref('booked', { month })}
            />
          </Panel>
          <Panel className="xl:col-span-2" title="Money still owed" subtitle="Invoices sent and not yet paid, as of today" testId="chart-owed">
            <Donut
              testId="owed-donut"
              centre={formatMoneyShort(summary.open?.cents ?? 0)}
              sub="owed"
              items={[
                { key: 'past_due', label: 'Past due', detail: `${formatMoney(summary.pastDue?.cents ?? 0)} · ${count(summary.pastDue?.count ?? 0, 'invoice')}`, color: RED, value: summary.pastDue?.cents ?? 0, href: listHref('past_due') },
                { key: 'not_due', label: 'Not yet due', detail: formatMoney(notYetDue), color: YELLOW, value: notYetDue, href: listHref('open') },
              ]}
            />
          </Panel>
        </div>
      ) : null}

      {seesPayments && lastYear ? (
        <Panel title="Money collected, against a year earlier" subtitle="Payments by the month they were made, net of refunds, beside the same dates one year before." testId="chart-collected">
          <Legend
            items={[
              { color: TEAL, label: 'This period', value: formatMoney(summary.collectedCents ?? 0) },
              { color: LIGHT_BLUE, label: 'A year earlier', value: formatMoney(lastYear.collectedCents ?? 0) },
            ]}
          />
          <MonthColumns
            testId="collected-columns"
            data={months.map((m) => ({ month: m.month, values: { now: m.collectedCents ?? 0, before: m.lastYearCollectedCents ?? 0 } }))}
            series={[
              { key: 'now', label: 'This period', color: TEAL },
              { key: 'before', label: 'A year earlier', color: LIGHT_BLUE },
            ]}
            href={(month) => listHref('collected', { month })}
          />
        </Panel>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="From lead to booked job" subtitle={`Each step in ${rangeLabel}. Click a step for the people and jobs in it.`} testId="chart-funnel">
          <Bars
            testId="funnel"
            rows={funnel.map((f, i) => ({ key: f.key, label: f.label, color: FUNNEL_COLORS[i], value: f.value, display: formatNumber(f.value), detail: f.detail, href: listHref(f.list) }))}
          />
        </Panel>
        <Panel title="Where jobs come from" subtitle={seesMoney ? 'Booked revenue by lead source, with leads and jobs booked.' : 'Jobs booked by lead source.'} testId="chart-sources">
          <Bars
            testId="source"
            rows={sources.map((r, i) => ({
              key: r.source,
              label: r.source,
              color: r.source === 'Unknown' || r.source === 'Other' ? GREY : sourceColor(i),
              value: seesMoney ? (r.bookedCents ?? 0) : r.booked,
              display: seesMoney ? formatMoney(r.bookedCents ?? 0) : count(r.booked, 'job'),
              detail: `${r.leads !== null ? `${count(r.leads, 'lead')} · ` : ''}${count(r.booked, 'job')}`,
              href: listHref('booked', { source: r.source }),
            }))}
          />
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel className="xl:col-span-3" title={leads ? 'Leads and jobs booked by month' : 'Jobs booked by month'} subtitle="Counts by the month they were created or booked. Click a month for its jobs." testId="chart-counts">
          <Legend items={[...(leads ? [{ color: BLUE, label: 'Leads', value: formatNumber(leads.count) }] : []), { color: ORANGE, label: 'Jobs booked', value: formatNumber(booked.count) }]} />
          <MonthColumns
            testId="counts-columns"
            money={false}
            data={months.map((m) => ({ month: m.month, values: { leads: m.leads ?? 0, booked: m.booked } }))}
            series={[...(leads ? [{ key: 'leads', label: 'Leads', color: BLUE }] : []), { key: 'booked', label: 'Jobs booked', color: ORANGE }]}
            href={(month) => listHref('booked', { month })}
          />
        </Panel>
        <Panel className="xl:col-span-2" title="Jobs booked by source" subtitle={`${count(booked.count, 'job')} booked`} testId="chart-source-mix">
          <Donut
            testId="sources-donut"
            centre={formatNumber(booked.count)}
            sub="jobs booked"
            items={sources
              .filter((r) => r.booked > 0)
              .map((r) => ({ key: r.source, label: r.source, detail: count(r.booked, 'job'), color: r.source === 'Unknown' || r.source === 'Other' ? GREY : sourceColor(sources.indexOf(r)), value: r.booked, href: listHref('booked', { source: r.source }) }))}
          />
        </Panel>
      </div>
    </div>
  );
}
