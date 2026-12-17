/** ADS: Cornell Freshman Register ads, one ad, and adding one by hand. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { addAdAction, advanceAdAction, advertiserContactedAction, updateAdAction } from '../actions';
import { P } from '../permissions';
import { AD_STEPS, nextStep } from '../rules';
import { AD_PACKAGES, adCounts, getAd, listAds, type AdRow } from '../services/ads';
import { PAGE_SIZE, pageOf, teamNames, todayFor } from '../services/common';
import { shopifyOrder } from '../shopify-links';
import { AdBadge, AssigneeField, BackLink, Chips, Due, Fact, Facts, NextButton, Notes, OutsideLink, PageLink, SeenAt, Select, StepTrack, formatDay, hrefWith } from './parts';

const nextLabel = (row: AdRow) => AD_STEPS.find((s) => s.key === row.stage)?.next ?? null;
const adName = (a: AdRow) => a.advertiser ?? a.buyerName ?? `Order #${a.orderNumber}`;

export async function AdsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/ads`;
  const { show, q } = searchParams;
  const page = pageOf(searchParams.page);
  const { list, counts } = await withScope(ctx, P.adsRead, async (s) => ({ list: await listAds(s, { show, q, page }), counts: await adCounts(s) }));
  const today = todayFor(ctx);
  const canWrite = can(ctx, P.adsWrite);
  const chip = (key: string, label: string, count: number) => ({ key, label, count, href: hrefWith(here, { q }, { show: key === 'open' ? undefined : key }) });
  const addButton = canWrite ? <Link href={`${here}/new`} className={buttonClass({ variant: 'primary' })}>Add an ad</Link> : null;

  return (
    <div className="space-y-4">
      <PageHeader title="Ads" description="Cornell Freshman Register ads, from payment to their place in the Register." actions={addButton} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips current={show ?? 'open'} items={[chip('open', 'To do', counts.open), ...AD_STEPS.map((s) => chip(s.key, s.key === 'paid' ? 'Paid, no files' : s.label, counts.byStage[s.key] ?? 0)), chip('all', 'All', counts.all), ...(counts.canceled ? [chip('canceled', 'Cancelled', counts.canceled)] : [])]} />
        <form action={here} className="flex w-full gap-2 sm:w-auto">
          {show ? <input type="hidden" name="show" value={show} /> : null}
          <input name="q" defaultValue={q ?? ''} placeholder="Business, name or order" aria-label="Find an ad" className={`${inputClass} sm:w-64`} />
          <button className={buttonClass({ variant: 'secondary' })}>Find</button>
        </form>
      </div>
      <Card flush>
        {list.rows.length === 0 ? (
          counts.all === 0 ? (
            <EmptyState title="No ads yet" action={<>{addButton}{can(ctx, P.importsWrite) ? <Link href={`${basePath}/dedications/update-data`} className={buttonClass({ variant: 'secondary' })}>Bring in Shopify orders</Link> : null}</>}>
              Ads are sold in Shopify. They show up here from Shopify’s orders, or add one by hand.
            </EmptyState>
          ) : <EmptyState title="No ads match">Try another status.</EmptyState>
        ) : (
          <>
            <Table>
              <thead><tr><Th>Business</Th><Th>Order</Th><Th>Package</Th><Th>Status</Th><Th>Assigned to</Th><Th>Due</Th><Th>Next step</Th></tr></thead>
              <tbody>
                {list.rows.map((a) => (
                  <RowLink key={a.id} href={`${here}/${a.id}`} testId="ad-row">
                    <Td><PageLink href={`${here}/${a.id}`}>{adName(a)}</PageLink><span className="block max-w-56 truncate text-xs text-zinc-600">{a.buyerEmail}</span><span className="mt-1 block sm:hidden"><AdBadge stage={a.stage} /></span></Td>
                    <Td className="whitespace-nowrap">#{a.orderNumber}<span className="block text-xs text-zinc-600">{formatDay(a.paidOn)}</span></Td>
                    <Td>{a.packageName ?? '—'}</Td>
                    <Td>{a.canceledInShopify ? <Badge tone="red">Cancelled in Shopify</Badge> : <AdBadge stage={a.stage} />}</Td>
                    <Td>{a.assignee ?? <span className="text-zinc-600">Nobody yet</span>}</Td>
                    <Td><Due day={a.dueOn} today={today} done={a.stage === 'placed'} /></Td>
                    <Td>{a.canceledInShopify || !canWrite ? null : <NextButton primary={false} action={advanceAdAction.bind(null, ctx.business.slug, ctx.environment, a.id, a.stage)} label={nextLabel(a)} />}</Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} hrefFor={(p) => hrefWith(here, { show, q }, { page: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}

export async function AdPage({ ctx, basePath, params }: PortalPageProps) {
  const [{ ad, shopifyId, notes }, team] = await Promise.all([withScope(ctx, P.adsRead, (s) => getAd(s, params.id)), teamNames(ctx)]);
  const canWrite = can(ctx, P.adsWrite);
  const bind = [ctx.business.slug, ctx.environment] as const;
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/ads`}>All ads</BackLink>
      <PageHeader title={adName(ad)} description={`${ad.packageName ?? 'Freshman Register ad'} · order #${ad.orderNumber}`} actions={<OutsideLink button href={shopifyOrder({ orderNumber: ad.orderNumber, shopifyId })}>Open in Shopify</OutsideLink>} />
      {ad.canceledInShopify ? <p role="status" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-900">This order was cancelled or refunded in Shopify. It is out of every to-do list.</p> : null}
      <Card title="Where it stands" tone="emerald">
        <div className="space-y-4">
          <StepTrack steps={AD_STEPS} current={ad.stage} />
          {canWrite && nextStep(AD_STEPS, ad.stage) && !ad.canceledInShopify ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-zinc-700">Next:</span>
              <NextButton size="md" action={advanceAdAction.bind(null, ...bind, ad.id, ad.stage)} label={nextLabel(ad)} />
              {ad.stage === 'paid' ? <ConfirmButton size="md" action={advertiserContactedAction.bind(null, ...bind, ad.id)} title="Remembers that you wrote to or called them yourself. Nothing is sent.">I contacted them</ConfirmButton> : null}
            </div>
          ) : null}
          {canWrite ? (
            <ActionForm action={updateAdAction.bind(null, ...bind, ad.id)} submitLabel="Save" submitVariant="secondary" resetOnSuccess={false} className="grid grid-cols-1 gap-3 space-y-0 sm:grid-cols-2 lg:grid-cols-3 [&>div:last-child]:col-span-full">
              <SeenAt row={ad} />
              <Field label="Business in the ad" htmlFor="ad-business"><input id="ad-business" name="advertiser" defaultValue={ad.advertiser ?? ''} maxLength={200} className={inputClass} /></Field>
              <Field label="Status" htmlFor="ad-stage"><Select key={ad.stage} id="ad-stage" name="stage" defaultValue={ad.stage}>{AD_STEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select></Field>
              <AssigneeField id="ad-assignee" team={team} current={ad.assignee} />
              <Field label="Due" htmlFor="ad-due"><input id="ad-due" type="date" name="dueOn" defaultValue={ad.dueOn ?? ''} className={inputClass} /></Field>
              <Field label="Link to the artwork" htmlFor="ad-file" help="A Google Drive or Dropbox link. Files stay where they are."><input id="ad-file" name="fileLink" type="url" defaultValue={ad.fileLink ?? ''} maxLength={1000} placeholder="https://" className={inputClass} /></Field>
              <Field label="Page in the Register" htmlFor="ad-page"><input id="ad-page" name="placedPage" defaultValue={ad.placedPage ?? ''} maxLength={40} placeholder="e.g. 18" className={inputClass} /></Field>
            </ActionForm>
          ) : null}
        </div>
      </Card>
      <Card title="Buyer and order" tone="sky">
        <Facts>
          <Fact label="Buyer">{ad.buyerName ?? '—'}</Fact>
          <Fact label="Email">{ad.buyerEmail ?? '—'}</Fact>
          <Fact label="Package">{ad.packageName ?? '—'}</Fact>
          <Fact label="Paid">{formatDay(ad.paidOn)}</Fact>
          <Fact label="Artwork">{ad.fileLink ? <OutsideLink href={ad.fileLink}>Open the file</OutsideLink> : 'Not linked yet'}</Fact>
          <Fact label="Last contacted by the team">{ad.contactedOn ? formatDay(ad.contactedOn) : '—'}</Fact>
        </Facts>
      </Card>
      <Notes ctx={ctx} subject={{ adId: ad.id }} notes={notes} />
    </div>
  );
}

export function NewAdPage({ ctx, basePath }: PortalPageProps) {
  return (
    <div className="max-w-2xl space-y-4">
      <BackLink href={`${basePath}/ads`}>All ads</BackLink>
      <PageHeader title="Add an ad" description="For an ad already sold in Shopify that is not in the list yet. This does not create an order." />
      <Card>
        <ActionForm action={addAdAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Add ad" className="grid grid-cols-1 gap-3 space-y-0 sm:grid-cols-2 [&>div:last-child]:col-span-full">
          <Field label="Shopify order number" htmlFor="new-ad-order"><input id="new-ad-order" name="orderNumber" required maxLength={40} placeholder="e.g. 1042" className={inputClass} /></Field>
          <Field label="Business in the ad" htmlFor="new-ad-business"><input id="new-ad-business" name="advertiser" maxLength={200} className={inputClass} /></Field>
          <Field label="Package" htmlFor="new-ad-package">
            <Select id="new-ad-package" name="packageName" defaultValue=""><option value="">Not sure</option>{AD_PACKAGES.map((p) => <option key={p}>{p}</option>)}</Select>
          </Field>
          <Field label="Paid on" htmlFor="new-ad-paid"><input id="new-ad-paid" type="date" name="paidOn" className={inputClass} /></Field>
          <Field label="Buyer" htmlFor="new-ad-buyer"><input id="new-ad-buyer" name="buyerName" maxLength={200} className={inputClass} /></Field>
          <Field label="Buyer’s email" htmlFor="new-ad-email"><input id="new-ad-email" type="email" name="buyerEmail" maxLength={200} className={inputClass} /></Field>
        </ActionForm>
      </Card>
    </div>
  );
}
