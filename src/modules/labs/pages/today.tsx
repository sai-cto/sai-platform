/**
 * TODAY: the first screen. What is broken, about to break, renewing, owed or forgotten, worst first,
 * each with the button that does the next thing.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { Badge, type BadgeTone } from '@/ui/badge';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney, formatRelative, formatWeekday } from '@/ui/format';
import { EmptyState, PageHeader } from '@/ui/layout';
import { checkNowAction, draftInvoicesAction, markRotatedAction } from '../actions';
import { P } from '../permissions';
import { ASSET_KINDS, inDays, labelOf, owedCents } from '../rules';
import { loadToday } from '../services/today';
import { Mono, StateDot, formatDay, kindLabel } from './parts';

function Item({ href, title, tag, detail, tone, children }: { href?: string | null; title: ReactNode; tag?: ReactNode; detail: ReactNode; tone?: 'red' | 'amber'; children?: ReactNode }) {
  return (
    <li data-testid="today-item" className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-l-4 px-3 py-2.5', tone === 'red' ? 'border-l-red-500' : tone === 'amber' ? 'border-l-amber-400' : 'border-l-transparent')}>
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {href ? <Link href={href} className="inline-flex min-h-11 items-center font-semibold break-all text-zinc-900 hover:underline sm:min-h-0">{title}</Link> : <span className="font-semibold text-zinc-900">{title}</span>}
          {tag}
        </p>
        <p className="text-sm break-words text-zinc-600">{detail}</p>
      </div>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </li>
  );
}

function Section<T>({ id, title, help, tone, rows, empty, max = 8, seeAll, render }: { id: string; title: string; help: string; tone: BadgeTone; rows: T[]; empty: string; max?: number; seeAll?: string; render: (row: T) => ReactNode }) {
  return (
    <section aria-labelledby={`today-${id}`} data-testid={`today-${id}`} className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 id={`today-${id}`} className="flex items-center gap-2 text-base font-semibold text-zinc-900">
          {title}
          {rows.length ? <Badge tone={tone}>{rows.length}</Badge> : null}
        </h2>
        {seeAll && rows.length > max ? <Link href={seeAll} className="inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-sky-800 hover:underline sm:min-h-0">{`See all ${rows.length} →`}</Link> : null}
      </div>
      <p className="mb-2 text-sm text-zinc-600">{help}</p>
      {rows.length ? (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">{rows.slice(0, max).map(render)}</ul>
      ) : (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">✓ {empty}</p>
      )}
    </section>
  );
}

export async function TodayPage({ ctx, basePath }: PortalPageProps) {
  const t = await loadToday(ctx);
  const { slug } = ctx.business;
  const mode = ctx.environment;
  const canEstate = can(ctx, P.estateWrite);
  const canMoney = can(ctx, P.moneyWrite);
  const down = t.broken.filter((b) => b.monitor.state === 'down').length;
  const todo = t.broken.length + t.expiring.length + t.assetRenewals.length + t.rotations.length + t.noLogin.length + t.quiet.length + t.unowned.length + t.termsEnded.length + t.overdue.length + t.toDraft.length + t.planRenewals.length;

  return (
    <>
      <PageHeader
        title="Today"
        description={`${formatWeekday(t.today)}, ${t.today.slice(0, 4)}`}
        actions={
          t.can.estate ? (
            <span data-testid="sweep-status" className="text-xs text-zinc-600">
              {!t.monitorsOn ? (mode === 'live' ? 'Monitors are switched off (Settings)' : 'Test mode: monitor results are made up') : t.sweep ? `Monitors ran ${formatRelative(t.sweep.ranAt)}` : 'Monitors have not run yet'}
            </span>
          ) : null
        }
      />

      {t.schedulerStale ? (
        <p role="alert" className="mb-5 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="scheduler-stale">
          <strong>The monitors have not run for over 90 minutes.</strong> The schedule that runs them every 15 minutes may have stopped, so the states below may be out of date. Check System health.
        </p>
      ) : null}

      {todo === 0 ? (
        <div className="mb-6 rounded-lg border border-emerald-200 bg-emerald-50">
          <EmptyState title="All clear">Nothing is broken, renewing, owed or forgotten.</EmptyState>
        </div>
      ) : null}

      <div className="grid gap-x-6 gap-y-7 lg:grid-cols-2">
        <div className="min-w-0 space-y-7">
          {t.can.estate ? (
            <Section
              id="broken" title="Broken now" tone={down ? 'red' : 'amber'} rows={t.broken} seeAll={`${basePath}/monitors`}
              help="Monitors that are down or warning, longest first."
              empty="Every monitor is up."
              render={(b) => (
                <Item key={b.monitor.id} href={`${basePath}/monitors/${b.monitor.id}`} tone={b.monitor.state === 'down' ? 'red' : 'amber'} title={<span className="inline-flex items-center gap-2"><StateDot state={b.monitor.state} /><Mono>{b.monitor.target}</Mono></span>} tag={<Badge>{kindLabel(b.monitor.kind)}</Badge>} detail={`${b.clientName} · ${b.monitor.detail ?? ''}${b.monitor.lastChangeAt ? ` · since ${formatRelative(b.monitor.lastChangeAt)}` : ''}`}>
                  {canEstate && mode === 'live' ? <ConfirmButton action={checkNowAction.bind(null, slug, mode, b.monitor.id)} variant="secondary">Check now</ConfirmButton> : null}
                </Item>
              )}
            />
          ) : null}
          {t.can.estate ? (
            <Section
              id="expiring" title="Certificates and domains expiring" tone="amber" rows={t.expiring}
              help={`Within ${t.settings.certWarnDays} days for certificates, ${t.settings.domainWarnDays} for domains.`}
              empty="Nothing expires soon."
              render={(e) => (
                <Item key={e.monitor.id} href={`${basePath}/monitors/${e.monitor.id}`} tone="amber" title={<Mono>{e.monitor.target}</Mono>} tag={<Badge tone="amber">{e.monitor.expiresOn ? inDays(e.monitor.expiresOn, t.today) : '?'}</Badge>} detail={`${kindLabel(e.monitor.kind)} · ${e.clientName} · ${formatDay(e.monitor.expiresOn)}`} />
              )}
            />
          ) : null}
          {t.can.money ? (
            <Section
              id="overdue" title="Overdue invoices" tone="red" rows={t.overdue} seeAll={`${basePath}/money/invoices?show=overdue`}
              help="Sent, unpaid, past the due day."
              empty="Nobody owes us late."
              render={(o) => (
                <Item key={o.invoice.id} href={`${basePath}/money/invoices/${o.invoice.id}`} tone="red" title={`${o.invoice.number} · ${o.clientName}`} tag={<Badge tone="red">{`due ${inDays(o.invoice.dueOn ?? t.today, t.today)}`}</Badge>} detail={`${formatMoney(owedCents(o.invoice))} owed · ${o.invoice.description}`} />
              )}
            />
          ) : null}
          {t.can.money && t.toDraft.length ? (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950" data-testid="today-to-draft">
              <p className="font-semibold">{`${t.toDraft.length} recurring plan${t.toDraft.length === 1 ? '' : 's'} not invoiced this month`}</p>
              <p className="mt-0.5">{t.toDraft.slice(0, 4).map((d) => d.clientName).join(', ')}{t.toDraft.length > 4 ? ` and ${t.toDraft.length - 4} more` : ''}. Drafts are made here; send them from wherever invoices go, then mark them sent.</p>
              {canMoney ? <div className="mt-2"><ConfirmButton action={draftInvoicesAction.bind(null, slug, mode)} variant="primary">Draft this month’s invoices</ConfirmButton></div> : null}
            </div>
          ) : null}
          {t.can.clients ? (
            <Section
              id="unowned" title="Clients without an owner or backup" tone="amber" rows={t.unowned}
              help="Every active client needs two people who know it: the team changes every year."
              empty="Every client has an owner and a backup."
              render={(c) => <Item key={c.id} href={`${basePath}/clients/${c.id}`} title={c.name} detail={!c.owner && !c.backup ? 'No owner, no backup' : !c.owner ? `No owner · backup ${c.backup}` : `Owner ${c.owner} · no backup`} />}
            />
          ) : null}
        </div>

        <div className="min-w-0 space-y-7">
          {t.can.estate ? (
            <Section
              id="renewals" title="Renewing soon" tone="blue" rows={t.assetRenewals}
              help={`Domains, hosting and accounts renewing in the next ${t.settings.renewalDays} days (or past due).`}
              empty="Nothing renews soon."
              render={(r) => (
                <Item key={r.asset.id} href={`${basePath}/estate/${r.asset.id}`} tone={r.asset.renewsOn && r.asset.renewsOn < t.today ? 'red' : undefined} title={<Mono>{r.asset.name}</Mono>} tag={<Badge tone={r.asset.renewsOn && r.asset.renewsOn < t.today ? 'red' : 'blue'}>{r.asset.renewsOn ? inDays(r.asset.renewsOn, t.today) : ''}</Badge>} detail={`${labelOf(ASSET_KINDS, r.asset.kind)} · ${r.clientName}${r.asset.provider ? ` · ${r.asset.provider}` : ''}${r.asset.accountOwner === 'sai' && r.asset.costCents ? ` · ${formatMoney(r.asset.costCents)} on our card` : ''}`} />
              )}
            />
          ) : null}
          {t.can.money ? (
            <Section
              id="plan-renewals" title="Plans renewing" tone="blue" rows={t.planRenewals}
              help="Yearly plans and licences: invoice them, and confirm the client is staying."
              empty="No plan renews soon."
              render={(r) => <Item key={r.engagement.id} href={`${basePath}/clients/${r.engagement.clientId}`} title={`${r.engagement.name} · ${r.clientName}`} tag={<Badge tone="blue">{inDays(r.engagement.renewsOn ?? t.today, t.today)}</Badge>} detail={`${formatMoney(r.engagement.recurringCents)} per ${r.engagement.interval ?? 'year'}`} />}
            />
          ) : null}
          {t.can.estate ? (
            <Section
              id="rotations" title="Logins to rotate" tone="amber" rows={t.rotations} seeAll={`${basePath}/vault?show=due`}
              help="Change the password in Dashlane, then mark it here. The console never sees it."
              empty="No rotation is due."
              render={(r) => (
                <Item key={r.ref.id} href={`${basePath}/vault/${r.ref.id}`} tone={r.due < t.today ? 'red' : 'amber'} title={r.ref.label} tag={<Badge tone={r.due < t.today ? 'red' : 'amber'}>{`due ${inDays(r.due, t.today)}`}</Badge>} detail={<>Dashlane: <Mono>{r.ref.dashlaneItem}</Mono>{r.clientName ? ` · ${r.clientName}` : ' · SAI'}</>}>
                  {canEstate ? <ConfirmButton action={markRotatedAction.bind(null, slug, mode, r.ref.id)} variant="secondary" confirmTitle="Rotated in Dashlane?" confirmBody="Only mark this after the password was changed and saved in Dashlane." confirmLabel="It is rotated">Rotated today</ConfirmButton> : null}
                </Item>
              )}
            />
          ) : null}
          {t.can.estate ? (
            <Section
              id="no-login" title="Our accounts with no Dashlane reference" tone="amber" rows={t.noLogin} seeAll={`${basePath}/estate?show=no-login`}
              help="Accounts in SAI’s name where nobody wrote down which Dashlane item opens them."
              empty="Every account of ours says where its login is."
              render={(r) => <Item key={r.asset.id} href={`${basePath}/estate/${r.asset.id}`} title={<Mono>{r.asset.name}</Mono>} detail={`${labelOf(ASSET_KINDS, r.asset.kind)} · ${r.clientName}${r.asset.provider ? ` · ${r.asset.provider}` : ''}`} />}
            />
          ) : null}
          {t.can.clients ? (
            <Section
              id="contacts" title="Contacts whose term is ending" tone="amber" rows={t.termsEnded}
              help="Student org officers change: find out who takes over before the old one leaves."
              empty="No contact’s term ends in the next two weeks."
              render={(r) => <Item key={r.contact.id} href={`${basePath}/clients/${r.contact.clientId}`} title={`${r.contact.name} · ${r.clientName}`} tag={<Badge tone={(r.contact.endsOn ?? '') < t.today ? 'red' : 'amber'}>{`term ends ${inDays(r.contact.endsOn ?? t.today, t.today)}`}</Badge>} detail={r.contact.role ?? 'Contact'} />}
            />
          ) : null}
          {t.can.clients ? (
            <Section
              id="quiet" title="Quiet clients" tone="neutral" rows={t.quiet}
              help={`Active clients nobody has called, met or emailed in ${t.settings.quietClientDays} days.`}
              empty="Every active client has heard from us recently."
              render={(c) => <Item key={c.id} href={`${basePath}/clients/${c.id}`} title={c.name} detail={`${c.lastContactOn ? `Last contact ${formatDay(c.lastContactOn)} (${inDays(c.lastContactOn, t.today)})` : 'No contact recorded'}${c.owner ? ` · ${c.owner}` : ''}`} />}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
