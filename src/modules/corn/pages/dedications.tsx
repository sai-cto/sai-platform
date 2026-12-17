/** DEDICATIONS: the list with its filters, one dedication with the buyer's form, and unmatched form answers. */
import type { PortalPageProps } from '@/core/modules/contract';
import Link from 'next/link';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { advanceDedicationAction, buyerContactedAction, matchResponseAction, placeDedicationAction, unmatchResponseAction, updateDedicationAction } from '../actions';
import { hasWords, linkLabel, linksIn } from '../import-parse';
import { P } from '../permissions';
import { DEDICATION_STEPS, SIZES, addDays, nextStep, sizeLabel } from '../rules';
import { PAGE_SIZE, pageOf, teamNames, todayFor } from '../services/common';
import { countUnmatched, dedicationCounts, getDedication, listDedications, matchOptions, missingForm, unmatchedResponses, type DedicationRow } from '../services/dedications';
import { loadSettings } from '../settings';
import { shopifyOrder } from '../shopify-links';
import { AssigneeField, BackLink, Chips, DedicationBadge, Due, Fact, Facts, NextButton, Notes, OutsideLink, PageLink, SeenAt, Select, StepTrack, formatDay, hrefWith } from './parts';

const nextLabel = (row: DedicationRow) => DEDICATION_STEPS.find((s) => s.key === row.stage)?.next ?? null;

function FormState({ row }: { row: DedicationRow }) {
  if (row.formSubmitted) return <Badge tone="green">{row.formSubmittedOn ? `In · ${formatDay(row.formSubmittedOn)}` : 'In'}</Badge>;
  return missingForm(row) ? <Badge tone="amber">Not yet</Badge> : <Badge>Marked by hand</Badge>;
}

export async function DedicationsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/dedications`;
  const { show, size, help, who, q } = searchParams;
  const page = pageOf(searchParams.page);
  const newSince = addDays(todayFor(ctx), -(await loadSettings(ctx)).newOrderDays);
  const [{ list, counts, unmatched }, team] = await Promise.all([
    withScope(ctx, P.dedicationsRead, async (s) => ({ list: await listDedications(s, { show, size, help, who, q, page, newSince }), counts: await dedicationCounts(s), unmatched: await countUnmatched(s) })),
    teamNames(ctx),
  ]);
  const { rows, total } = list;
  const today = todayFor(ctx);
  const filters = { show, size, help, who, q };
  const chip = (key: string, label: string, count: number) => ({ key, label, count, href: hrefWith(here, filters, { show: key === 'open' ? undefined : key }) });
  const filtered = Boolean(size || help || who || q);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dedications"
        description="Every dedication bought in Shopify, from payment to its page in the book. Open one to read the buyer’s text and photos."
        actions={can(ctx, P.importsWrite) ? <Link href={`${basePath}/dedications/update-data`} className={buttonClass({ variant: 'secondary' })}>Update data</Link> : null}
      />
      {unmatched ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {`${unmatched} form answer${unmatched === 1 ? ' has' : 's have'} an order number that matches nothing. `}
          <Link href={`${here}/unmatched`} className="font-medium underline">Match {unmatched === 1 ? 'it' : 'them'}</Link>
        </p>
      ) : null}
      <Chips
        current={show ?? 'open'}
        items={[
          chip('open', 'To do', counts.open),
          ...(show === 'new' ? [chip('new', 'New', total)] : []),
          chip('missing', 'Missing form', counts.missing),
          ...DEDICATION_STEPS.map((s) => chip(s.key, s.label, counts.byStage[s.key] ?? 0)),
          chip('all', 'All', counts.all),
          ...(counts.canceled ? [chip('canceled', 'Cancelled', counts.canceled)] : []),
        ]}
      />
      <form action={here} className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap" data-testid="dedication-filters">
        {show ? <input type="hidden" name="show" value={show} /> : null}
        <Field label="Find" htmlFor="ded-q" className="col-span-2 sm:w-64"><input id="ded-q" name="q" defaultValue={q ?? ''} placeholder="Order number, name or email" className={inputClass} /></Field>
        <Field label="Size" htmlFor="ded-size">
          <Select id="ded-size" name="size" defaultValue={size ?? ''}>
            <option value="">Any size</option>
            {SIZES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </Select>
        </Field>
        <Field label="Design help" htmlFor="ded-help">
          <Select id="ded-help" name="help" defaultValue={help ?? ''}>
            <option value="">Yes or no</option>
            <option value="yes">Wants help</option>
            <option value="no">No help</option>
          </Select>
        </Field>
        <Field label="Assigned to" htmlFor="ded-who">
          <Select id="ded-who" name="who" defaultValue={who ?? ''}>
            <option value="">Anyone</option>
            <option value="nobody">Nobody yet</option>
            {team.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        <div className="flex items-center gap-2">
          <button className={buttonClass({ variant: 'primary' })}>Show</button>
          {filtered ? <Link href={hrefWith(here, {}, { show })} className={buttonClass({ variant: 'ghost' })}>Clear</Link> : null}
        </div>
      </form>
      <Card flush>
        {rows.length === 0 ? (
          counts.all === 0 ? (
            <EmptyState title="No dedications yet" action={can(ctx, P.importsWrite) ? <Link href={`${basePath}/dedications/update-data`} className={buttonClass({ variant: 'primary' })}>Bring in the sheet</Link> : null}>
              Bring in the Dedication Orders sheet and every order shows up here.
            </EmptyState>
          ) : <EmptyState title="No dedications match">Try another status, or clear the filters.</EmptyState>
        ) : (
          <>
            <Table>
              <thead><tr><Th>Order</Th><Th>Buyer</Th><Th>Size</Th><Th>Form</Th><Th>Status</Th><Th>Assigned to</Th><Th>Due</Th><Th>Next step</Th></tr></thead>
              <tbody>
                {rows.map((d) => (
                  <RowLink key={d.id} href={`${here}/${d.id}`} testId="dedication-row">
                    <Td className="whitespace-nowrap"><PageLink href={`${here}/${d.id}`}>#{d.orderNumber}{d.ordinal > 1 ? ` (${d.ordinal})` : ''}</PageLink><span className="block text-xs text-zinc-600">{formatDay(d.paidOn)}</span></Td>
                    <Td><span className="block max-w-56 truncate">{d.buyerName ?? '—'}</span><span className="block max-w-56 truncate text-xs text-zinc-600">{d.buyerEmail}</span>{/* On a phone the Status column is off the screen. */}<span className="mt-1 block sm:hidden"><DedicationBadge stage={d.stage} /></span></Td>
                    <Td className="whitespace-nowrap">{sizeLabel(d.size)}{d.designHelp ? <span className="block text-xs text-zinc-600">Wants design help</span> : null}</Td>
                    <Td><FormState row={d} /></Td>
                    <Td>{d.canceledInShopify ? <Badge tone="red">Cancelled in Shopify</Badge> : <DedicationBadge stage={d.stage} />}</Td>
                    <Td>{d.assignee ?? <span className="text-zinc-600">Nobody yet</span>}</Td>
                    <Td><Due day={d.dueOn} today={today} done={d.stage === 'placed'} /></Td>
                    <Td>
                      {d.canceledInShopify || !can(ctx, P.dedicationsWrite) ? null : d.stage === 'approved' ? (
                        <Link href={`${here}/${d.id}#work`} className={buttonClass({ variant: 'secondary', size: 'sm' })}>{nextLabel(d)}</Link>
                      ) : (
                        <NextButton primary={false} action={advanceDedicationAction.bind(null, ctx.business.slug, ctx.environment, d.id, d.stage)} label={nextLabel(d)} />
                      )}
                    </Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, filters, { page: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}

type Response = Awaited<ReturnType<typeof unmatchedResponses>>[number];

/** What the buyer wrote, question by question. Photos open in Google Drive. */
function Answers({ response }: { response: Response }) {
  return (
    <dl className="space-y-3">
      {response.answers.map((a, n) => {
        const links = linksIn(a.answer);
        return (
          <div key={`${n} ${a.question}`}>
            <dt className="text-xs font-medium text-zinc-600">{a.question}</dt>
            <dd className="mt-0.5 text-sm break-words whitespace-pre-wrap text-zinc-900">
              {links.length === 0 || hasWords(a.answer) ? a.answer : null}
              {links.length ? (
                <ul className="space-y-1">
                  {links.map((link, i) => <li key={link}><OutsideLink href={link}>{linkLabel(link, i + 1)}</OutsideLink></li>)}
                </ul>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export async function DedicationPage({ ctx, basePath, params }: PortalPageProps) {
  const here = `${basePath}/dedications`;
  const [{ dedication: d, responses, shopifyId, sameOrder, notes }, team] = await Promise.all([withScope(ctx, P.dedicationsRead, (s) => getDedication(s, params.id)), teamNames(ctx)]);
  const canWrite = can(ctx, P.dedicationsWrite);
  const bind = [ctx.business.slug, ctx.environment] as const;
  const next = nextStep(DEDICATION_STEPS, d.stage);

  return (
    <div className="space-y-4">
      <BackLink href={here}>All dedications</BackLink>
      <PageHeader
        title={`#${d.orderNumber} ${d.buyerName ?? ''}`.trim()}
        description={`${sizeLabel(d.size)} dedication · paid ${formatDay(d.paidOn)}`}
        actions={<OutsideLink button href={shopifyOrder({ orderNumber: d.orderNumber, shopifyId })}>Open in Shopify</OutsideLink>}
      />
      {d.canceledInShopify ? <p role="status" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-900">This order was cancelled or refunded in Shopify. It is out of every to-do list.</p> : null}

      <Card title="Where it stands" tone="emerald" className="scroll-mt-4">
        <div id="work" className="space-y-4">
          <StepTrack steps={DEDICATION_STEPS} current={d.stage} />
          {canWrite && next && next.key !== 'placed' && !d.canceledInShopify ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-zinc-700">Next:</span>
              <NextButton size="md" action={advanceDedicationAction.bind(null, ...bind, d.id, d.stage)} label={nextLabel(d)} />
              {missingForm(d) ? <ConfirmButton size="md" action={buyerContactedAction.bind(null, ...bind, d.id)} title="Remembers that you wrote to or called the buyer yourself. Nothing is sent.">I contacted the buyer</ConfirmButton> : null}
            </div>
          ) : null}
          {canWrite && next?.key === 'placed' && !d.canceledInShopify ? (
            <ActionForm action={placeDedicationAction.bind(null, ...bind, d.id)} submitLabel="Placed on page" className="flex flex-wrap items-end gap-3 space-y-0">
              <Field label="Next: the page it is on in the book" htmlFor="ded-place"><input id="ded-place" name="placedPage" required defaultValue={d.placedPage ?? ''} maxLength={40} placeholder="e.g. 214" className={inputClass} /></Field>
            </ActionForm>
          ) : null}
          {canWrite ? (
            <ActionForm action={updateDedicationAction.bind(null, ...bind, d.id)} submitLabel="Save" submitVariant="secondary" resetOnSuccess={false} className="grid grid-cols-1 gap-3 space-y-0 sm:grid-cols-2 lg:grid-cols-4 [&>div:last-child]:col-span-full">
              <SeenAt row={d} />
              <Field label="Status" htmlFor="ded-stage">
                <Select key={d.stage} id="ded-stage" name="stage" defaultValue={d.stage}>{DEDICATION_STEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
              </Field>
              <AssigneeField id="ded-assignee" team={team} current={d.assignee} />
              <Field label="Due" htmlFor="ded-due"><input id="ded-due" type="date" name="dueOn" defaultValue={d.dueOn ?? ''} className={inputClass} /></Field>
              {d.stage === 'approved' ? (
                // Its own box above is the one to fill in now.
                <input type="hidden" name="placedPage" value={d.placedPage ?? ''} />
              ) : (
                <Field label="Page in the book" htmlFor="ded-page" help="Needed for “Placed on page”."><input id="ded-page" name="placedPage" defaultValue={d.placedPage ?? ''} maxLength={40} placeholder="e.g. 214" className={inputClass} /></Field>
              )}
            </ActionForm>
          ) : (
            <Facts><Fact label="Assigned to">{d.assignee ?? 'Nobody yet'}</Fact><Fact label="Due">{formatDay(d.dueOn)}</Fact><Fact label="Page in the book">{d.placedPage ?? '—'}</Fact></Facts>
          )}
        </div>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Buyer and order" tone="sky">
          <Facts half>
            <Fact label="Buyer">{d.buyerName ?? '—'}</Fact>
            <Fact label="Email">{d.buyerEmail ?? '—'}</Fact>
            <Fact label="Order">#{d.orderNumber}</Fact>
            <Fact label="Size">{sizeLabel(d.size)}</Fact>
            <Fact label="Design help">{d.designHelp === null ? 'Not known' : d.designHelp ? 'Yes, please' : 'No'}</Fact>
            <Fact label="Product">{d.product ?? '—'}</Fact>
            {d.withHoodie ? <Fact label="Also on the order">Cornellian Hoodie</Fact> : null}
            <Fact label="Instructions email">{d.emailSent ? (d.emailSentOn ? `Sent ${formatDay(d.emailSentOn)}` : 'Sent') : 'Not recorded'}</Fact>
            <Fact label="Reminder email">{d.reminderSent ? (d.reminderSentOn ? `Sent ${formatDay(d.reminderSentOn)}` : 'Sent') : 'Not recorded'}</Fact>
            <Fact label="Last contacted by the team">{d.contactedOn ? formatDay(d.contactedOn) : '—'}</Fact>
          </Facts>
          {sameOrder.length ? (
            <p className="mt-4 text-sm text-zinc-700">
              Same order: {sameOrder.map((o, i) => <span key={o.id}>{i ? ', ' : ''}<PageLink href={`${here}/${o.id}`}>{sizeLabel(o.size).toLowerCase()} ({o.ordinal})</PageLink></span>)}
            </p>
          ) : null}
        </Card>

        <Card title="What the buyer sent" tone="violet" description={responses.length > 1 ? `${responses.length} answers, newest first` : undefined}>
          {responses.length === 0 ? (
            <p className="text-sm text-zinc-700">
              {d.formSubmitted ? 'The sheet says the form is in, but its answers have not been brought in here yet. Use Update data › Form answers.' : 'Nothing yet. The text and photo links show here once the form answers are brought in.'}
            </p>
          ) : (
            <ul className="space-y-6">
              {responses.map((r) => (
                <li key={r.id} data-testid="form-answer">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-zinc-900">Sent {formatDateTime(r.submittedAt)}{r.matchedBy === 'email' ? <> <Badge tone="amber">Matched by email: check it</Badge></> : null}</p>
                    {canWrite ? <ConfirmButton action={unmatchResponseAction.bind(null, ...bind, r.id)} variant="ghost" confirmTitle="Not this buyer’s answer?" confirmBody="It moves to the list of answers without an order, where you can match it to the right one. Nothing is deleted." confirmLabel="Take it off this order">Wrong order?</ConfirmButton> : null}
                  </div>
                  <Answers response={r} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Notes ctx={ctx} subject={{ dedicationId: d.id }} notes={notes} />
    </div>
  );
}

export async function UnmatchedPage({ ctx, basePath }: PortalPageProps) {
  const here = `${basePath}/dedications`;
  const { responses, total, options } = await withScope(ctx, P.dedicationsRead, async (s) => ({ responses: await unmatchedResponses(s), total: await countUnmatched(s), options: await matchOptions(s) }));
  return (
    <div className="space-y-4">
      <BackLink href={here}>All dedications</BackLink>
      <PageHeader title="Form answers without an order" description="The order number the buyer typed matches no dedication. Choose the right one; it is remembered." />
      {total > responses.length ? <p className="text-sm text-zinc-700">{`The newest ${responses.length} of ${total}. The rest appear as you match these.`}</p> : null}
      {responses.length === 0 ? (
        <Card><EmptyState title="Every form answer has its order" /></Card>
      ) : (
        responses.map((r) => (
          <Card key={r.id} title={`Typed “${r.orderNumberTyped ?? 'nothing'}”`} description={`${r.email ?? 'No email'} · sent ${formatDateTime(r.submittedAt)}`} tone="amber">
            {can(ctx, P.dedicationsWrite) ? (
              <ActionForm action={matchResponseAction.bind(null, ctx.business.slug, ctx.environment, r.id)} submitLabel="Match" className="mb-4">
                <Field label="Belongs to" htmlFor={`match-${r.id}`} className="max-w-xl">
                  <Select id={`match-${r.id}`} name="dedicationId" defaultValue="" required>
                    <option value="" disabled>Choose the order</option>
                    {options.map((o) => <option key={o.id} value={o.id}>{`#${o.orderNumber}${o.ordinal > 1 ? ` (${o.ordinal})` : ''} ${o.buyerName ?? ''} · ${sizeLabel(o.size)}${o.formSubmitted ? ' · form already in' : ''}`}</option>)}
                  </Select>
                </Field>
              </ActionForm>
            ) : null}
            <Answers response={r} />
          </Card>
        ))
      )}
    </div>
  );
}
