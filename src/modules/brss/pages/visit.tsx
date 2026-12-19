/**
 * A CREW VISIT, step by step, made for a phone: 1 arrive, 2 items, 3 locations, 4 packing,
 * 5 charges, 6 record payment and finish. A delivery is: check the items and their locations,
 * then Delivered. Every button is a big tap target; every submit is safe to repeat.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney, formatPhone, telHref } from '@/ui/format';
import { Field, inputClass } from '@/ui/layout';
import { cn } from '@/ui/cn';
import {
  addItemsAction,
  completeVisitAction,
  crewNoShowAction,
  deliveredAction,
  earlierItemsAction,
  enRouteAction,
  packingAction,
  removeItemAction,
  removeVisitLineAction,
  reportIssueAction,
  visitLineAction,
  visitLocationsAction,
  visitCardPaymentAction,
  visitPaymentAction,
} from '../actions';
import { APPOINTMENT_TYPE_LABELS, ARTICLE_TYPE_LABELS, ORDER_TYPE_LABELS, ORDER_WAREHOUSES, PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from '../constants';
import { formatLongDay, hasLocation, locationText } from '../rules';
import { getVisit, visitCardOptions } from '../services/crew';
import { CardAttemptNotes, CardPayForm, CardsOff, TipDiscountFields } from './card-pay';
import { actionMode } from './action-mode';
import { AttemptKey } from './attempt-key';
import { AppointmentStatusBadge, Check, ItemStatusBadge, LocationFields, Note, Select, TestBadge, TypeDot } from './parts';

const big = 'h-12 text-base sm:h-10 sm:text-sm';

function Step({ n, title, children, done, testId }: { n: number; title: string; children: ReactNode; done?: boolean; testId: string }) {
  return (
    <section data-testid={testId} className="rounded-lg border border-zinc-200 bg-white shadow-xs">
      <h2 className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3 text-base font-semibold text-zinc-900">
        <span className={cn('inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold', done ? 'bg-emerald-600 text-on-accent' : 'bg-[#B31B1B] text-on-accent')}>{done ? '✓' : n}</span>
        {title}
      </h2>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

export async function VisitPage({ ctx, params, basePath }: PortalPageProps) {
  const v = await getVisit(ctx, params.id ?? '');
  const slug = ctx.business.slug;
  const mode = actionMode(ctx, basePath);
  const a = v.appointment;
  const id = a.id;
  const isPickup = a.type === 'pickup' || a.type === 'packing';
  const isDelivery = a.type === 'delivery';
  const storage = v.order.types.includes('storage');
  const cornell = v.order.types.includes('ship_to_cornell');
  const stillHere = v.items.filter(({ article }) => article.status !== 'delivered' && article.status !== 'shipped');
  const dueCents = v.due.totalCents;
  const cards = !v.locked && v.unpaid.length > 0 ? await visitCardOptions(ctx, id) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4" data-testid="crew-visit">
      <header className="rounded-lg border-2 p-4" style={{ borderColor: '#C9A47E', backgroundColor: '#FBF8F2' }}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-zinc-600">{a.day ? formatLongDay(a.day) : 'No date'} · {a.timeWindow ?? 'No time'}</p>
            <h1 className="text-2xl font-bold text-zinc-900">
              <TypeDot type={a.type} />
            </h1>
            <p className="text-base text-zinc-800">{[a.building, a.room ? `room ${a.room}` : null, a.address1, a.city].filter(Boolean).join(', ') || 'No address'}</p>
            <p className="text-sm text-zinc-700">
              {a.contactName ?? (v.customer ? `${v.customer.firstName} ${v.customer.lastName}` : 'Customer')}
              {a.elevator ? ' · elevator in building' : ''}
            </p>
            <p className="text-xs text-zinc-500">
              Order {v.order.orderNumber} · {v.order.types.map((t) => ORDER_TYPE_LABELS[t]).join(', ')}
              {storage && v.order.storageTermMonths ? ` · ${v.order.storageTermMonths}-month term` : ''}
              {v.order.shipHomeZone ? ` · zone ${v.order.shipHomeZone}` : ''}
            </p>
            <p className="text-xs text-zinc-500" data-testid="visit-crew-names">Crew: {v.crew.length ? v.crew.join(', ') : 'nobody yet'}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <AppointmentStatusBadge status={a.status} />
            {v.order.isTest ? <TestBadge /> : null}
          </div>
        </div>
        {a.notes ? <p className="mt-2 rounded bg-white/70 p-2 text-sm whitespace-pre-line text-zinc-800">{a.notes}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {a.contactPhone || v.customer?.phone ? (
            <a href={telHref(a.contactPhone ?? v.customer?.phone ?? '')} className="inline-flex h-12 items-center rounded-md border border-zinc-300 bg-white px-4 text-base font-medium">
              Call {formatPhone(a.contactPhone ?? v.customer?.phone ?? '')}
            </a>
          ) : null}
          {!v.locked && (a.status === 'unconfirmed' || a.status === 'confirmed') ? (
            <ConfirmButton action={enRouteAction.bind(null, slug, mode, id)} variant="secondary">
              Truck en route
            </ConfirmButton>
          ) : null}
        </div>
      </header>

      {v.locked ? (
        <Note tone="green" title={`This visit is closed (${a.status.replace(/_/g, ' ')}).`} testId="visit-locked">
          To change anything on it, contact a manager.
        </Note>
      ) : null}

      {/* ---- items ---- */}
      <Step n={1} title={isDelivery ? 'Items to deliver' : 'Items'} done={v.items.length > 0} testId="step-items">
        {v.items.length === 0 ? (
          <p className="text-sm text-zinc-600">No items on this order yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100 rounded-md border border-zinc-200" data-testid="visit-items">
            {v.items.map(({ article, link }) => (
              <li key={article.id} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="min-w-0 text-sm">
                  <span className="font-semibold">{article.articleNumber}</span> · {ARTICLE_TYPE_LABELS[article.type]}
                  {article.description ? ` · ${article.description}` : ''}
                  {article.billableWeight ? ` · ${article.billableWeight} lb` : ''}
                  <span className={cn('block text-xs', hasLocation(article) ? 'text-zinc-500' : 'font-semibold text-amber-700')}>{hasLocation(article) ? locationText(article) : 'No location yet'}</span>
                  {cornell ? <span className="block text-xs text-zinc-500">{link.cornellShippingAccount ? `Cornell account · from ${link.receivedFromZip ?? '?'}` : 'Third-party label'}</span> : null}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <ItemStatusBadge status={article.status} />
                  {!v.locked && isPickup && !link.sfId ? (
                    <ConfirmButton action={removeItemAction.bind(null, slug, mode, id, article.id)} variant="ghost" size="sm" confirmTitle={`Remove item ${article.articleNumber}?`} confirmBody="Its charge comes off the order." confirmLabel="Remove">
                      Remove
                    </ConfirmButton>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!v.locked && isPickup ? (
          <ActionForm action={addItemsAction.bind(null, slug, mode, id)} submitLabel="Add items" resetOnSuccess={false}>
            {storage && !cornell ? (
              <Field label="What is it?" htmlFor="item-type">
                <Select id="item-type" name="type" defaultValue="standard_box" className={big} data-testid="item-type">
                  <option value="standard_box">Standard box (weigh and measure)</option>
                  <option value="flat_rate_box">Flat-rate box</option>
                  <option value="non_boxed">Non-boxed item (couch, fridge, other…)</option>
                </Select>
              </Field>
            ) : null}
            {storage && !cornell ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Flat-rate box or non-boxed item" htmlFor="item-product" help="Only for flat-rate boxes and non-boxed items.">
                  <Select id="item-product" name="productId" defaultValue="" className={big} data-testid="item-product">
                    <option value="">—</option>
                    <optgroup label="Flat-rate boxes">
                      {v.flatRateProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Non-boxed items">
                      {v.nonBoxedProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </Select>
                </Field>
                <Field label={'"Other" item: price for the whole term ($)'} htmlFor="item-other" help="One flat price, never times the term.">
                  <input id="item-other" name="otherPrice" inputMode="decimal" className={cn(inputClass, big)} />
                </Field>
              </div>
            ) : null}
            <div className="grid grid-cols-4 gap-2">
              <Field label="Weight (lb)" htmlFor="item-weight">
                <input id="item-weight" name="weight" inputMode="decimal" className={cn(inputClass, big)} data-testid="item-weight" />
              </Field>
              <Field label="L (in)" htmlFor="item-length">
                <input id="item-length" name="length" inputMode="decimal" className={cn(inputClass, big)} data-testid="item-length" />
              </Field>
              <Field label="W (in)" htmlFor="item-width">
                <input id="item-width" name="width" inputMode="decimal" className={cn(inputClass, big)} data-testid="item-width" />
              </Field>
              <Field label="H (in)" htmlFor="item-height">
                <input id="item-height" name="height" inputMode="decimal" className={cn(inputClass, big)} data-testid="item-height" />
              </Field>
            </div>
            {cornell ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Check name="cornellAccount" label="Shipped on the Cornell account" defaultChecked />
                <Field label="Shipped from zip" htmlFor="item-zip">
                  <input id="item-zip" name="receivedFromZip" inputMode="numeric" className={cn(inputClass, big)} />
                </Field>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Field label="How many like this?" htmlFor="item-qty" help="1 to 50, all the same.">
                  <input id="item-qty" name="quantity" inputMode="numeric" defaultValue="1" className={cn(inputClass, big)} data-testid="item-quantity" />
                </Field>
                <Field label="Description (optional)" htmlFor="item-desc">
                  <input id="item-desc" name="description" className={cn(inputClass, big)} />
                </Field>
              </div>
            )}
          </ActionForm>
        ) : null}
        {!v.locked && v.earlierItems.length > 0 ? (
          <details className="rounded-md border border-zinc-200 p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-medium">Returning customer: {v.earlierItems.length} item(s) from earlier orders</summary>
            <ActionForm action={earlierItemsAction.bind(null, slug, mode, id)} submitLabel="Store these again" submitVariant="secondary">
              {v.earlierItems.map((article) => (
                <Check key={article.id} name="articleIds" value={article.id} label={`${article.articleNumber} · ${ARTICLE_TYPE_LABELS[article.type]}${article.description ? ` · ${article.description}` : ''}`} />
              ))}
            </ActionForm>
          </details>
        ) : null}
      </Step>

      {/* ---- locations ---- */}
      {stillHere.length > 0 || isPickup ? (
        <Step n={2} title={isDelivery ? 'Where the items are' : 'Locations'} done={v.missingLocations === 0 && stillHere.length > 0} testId="step-locations">
          {v.missingLocationWarning ? <Note title={v.missingLocationWarning} testId="missing-location-warning" /> : null}
          {v.order.orderLocation || v.order.warehouseNotes ? (
            <p className="text-sm text-zinc-700">
              Order is in: <strong>{[v.order.warehouseNotes, v.order.orderLocation].filter(Boolean).join(' · ')}</strong>
            </p>
          ) : null}
          {!v.locked || v.isManager ? (
            <ActionForm action={visitLocationsAction.bind(null, slug, mode, id)} submitLabel="Save location" resetOnSuccess={false}>
              {stillHere.length > 0 ? (
                <fieldset className="space-y-1">
                  <legend className="text-sm font-medium text-zinc-800">Which items?</legend>
                  {stillHere.map(({ article }) => (
                    <Check key={article.id} name="articleIds" value={article.id} defaultChecked={!hasLocation(article)} testId="location-item" label={`${article.articleNumber}${hasLocation(article) ? ` (now ${locationText(article)})` : ''}`} />
                  ))}
                </fieldset>
              ) : null}
              <LocationFields idPrefix="visit" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Order warehouse" htmlFor="visit-wn">
                  <Select id="visit-wn" name="warehouseNotes" defaultValue="" className={big}>
                    <option value="">Leave as is</option>
                    {ORDER_WAREHOUSES.map((w) => (
                      <option key={w}>{w}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Order location note" htmlFor="visit-ol">
                  <input id="visit-ol" name="orderLocation" className={cn(inputClass, big)} placeholder="e.g. pallet 12, by the door" />
                </Field>
              </div>
            </ActionForm>
          ) : null}
        </Step>
      ) : null}

      {/* ---- packing ---- */}
      {isPickup ? (
        <Step n={3} title="Packing" done={!!a.packingAnswer} testId="step-packing">
          <p className="text-sm text-zinc-700">Did you pack for the customer?</p>
          {a.packingAnswer ? <p className="text-sm font-medium">Answered: {a.packingAnswer === 'yes' ? `Yes, ${a.packingHours} h` : 'No'}</p> : null}
          {!v.locked ? (
            <ActionForm action={packingAction.bind(null, slug, mode, id)} submitLabel="Save answer" resetOnSuccess={false}>
              <div className="flex gap-4">
                <label className="flex min-h-12 items-center gap-2 text-base">
                  <input type="radio" name="answer" value="no" defaultChecked={a.packingAnswer === 'no'} className="size-5" data-testid="packing-no" /> No
                </label>
                <label className="flex min-h-12 items-center gap-2 text-base">
                  <input type="radio" name="answer" value="yes" defaultChecked={a.packingAnswer === 'yes'} className="size-5" data-testid="packing-yes" /> Yes
                </label>
              </div>
              <Field label="Hours packed (if yes)" htmlFor="packing-hours" help="Charged in half hours, at least 1 hour.">
                <input id="packing-hours" name="hours" inputMode="decimal" defaultValue={a.packingHours ?? ''} className={cn(inputClass, big)} />
              </Field>
            </ActionForm>
          ) : null}
        </Step>
      ) : null}

      {/* ---- charges and payment ---- */}
      <Step n={isPickup ? 4 : 3} title="What is due on this visit" done={v.unpaid.length === 0} testId="step-charges">
        {v.unpaid.length === 0 ? (
          <p className="text-sm text-zinc-600" data-testid="nothing-due">Nothing is due.</p>
        ) : (
          <table className="w-full text-sm" data-testid="due-lines">
            <tbody className="divide-y divide-zinc-100">
              {v.unpaid.map((line) => (
                <tr key={line.id}>
                  <td className="py-2 pr-2">
                    {line.description}
                    {line.quantityHundredths !== 100 ? <span className="text-zinc-500"> × {line.quantityHundredths / 100}</span> : null}
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(line.totalCents)}</td>
                  <td className="w-10 py-2 text-right">
                    {!v.locked && !line.automatic && !line.sfId ? (
                      <ConfirmButton action={removeVisitLineAction.bind(null, slug, mode, id, line.id)} variant="ghost" size="sm" confirmTitle="Remove this charge?" confirmLabel="Remove">
                        ×
                      </ConfirmButton>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-zinc-300">
              <tr>
                <td className="py-1 text-zinc-600">Subtotal</td>
                <td className="py-1 text-right tabular-nums">{formatMoney(v.due.subtotalCents)}</td>
                <td />
              </tr>
              <tr>
                <td className="py-1 text-zinc-600">Tax ({v.settings.taxPercent}%)</td>
                <td className="py-1 text-right tabular-nums">{formatMoney(v.due.taxCents)}</td>
                <td />
              </tr>
              <tr className="text-base font-semibold">
                <td className="py-1">Due now</td>
                <td className="py-1 text-right tabular-nums" data-testid="due-total">{formatMoney(dueCents)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
        <p className="text-xs text-zinc-500">{v.insuranceText}</p>
        {!v.locked ? (
          <details className="rounded-md border border-zinc-200 p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-medium">Add a charge (supplies, shrink-wrap, 2-person item…)</summary>
            <ActionForm action={visitLineAction.bind(null, slug, mode, id)} submitLabel="Add charge" submitVariant="secondary">
              <Field label="What" htmlFor="line-product">
                <Select id="line-product" name="productId" className={big} defaultValue="">
                  <option value="">—</option>
                  {v.manualProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatMoney(p.priceCents)})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="How many" htmlFor="line-qty">
                <input id="line-qty" name="quantity" inputMode="decimal" defaultValue="1" className={cn(inputClass, big)} />
              </Field>
            </ActionForm>
          </details>
        ) : null}
      </Step>

      {!v.locked ? (
        <Step n={isPickup ? 5 : 4} title={isDelivery ? 'Finish the delivery' : 'Record payment and finish'} testId="step-finish">
          {v.unpaid.length > 0 ? (
            <>
              {cards ? <CardAttemptNotes options={cards} /> : null}
              {cards?.available && !cards.open ? (
                <div className="space-y-2 rounded-md border border-zinc-200 p-3" data-testid="visit-card">
                  <p className="text-sm font-medium">Pay by card</p>
                  <CardPayForm
                    action={visitCardPaymentAction.bind(null, slug, mode, id)}
                    options={cards}
                    dueCents={dueCents}
                    submitLabel="Charge card and complete"
                    big
                    extra={<TipDiscountFields idPrefix="card" big tipHelp={`Suggested ${formatMoney(v.suggestedTipCents)} (${v.settings.minTipPercent}%). Not taxed.`} discountHelp={v.isManager ? undefined : `Up to ${v.settings.maxDiscountPercent}%.`} />}
                  />
                </div>
              ) : cards && !cards.available ? (
                <CardsOff reason={cards.reason} />
              ) : null}
              <p className="pt-1 text-sm font-medium text-zinc-800">{cards?.available ? 'Or record a payment taken another way (cash, check)' : 'Record the payment (card terminal, cash or check)'}</p>
              <ActionForm action={visitPaymentAction.bind(null, slug, mode, id)} submitLabel={`Record payment and complete`}>
                <AttemptKey />
                <Field label="How did they pay?" htmlFor="pay-method">
                  <Select id="pay-method" name="method" defaultValue={cards?.available ? 'cash' : 'card'} className={big} data-testid="pay-method">
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_METHOD_LABELS[m]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Card last 4 (optional)" htmlFor="pay-last4">
                    <input id="pay-last4" name="cardLast4" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" className={cn(inputClass, big)} />
                  </Field>
                  <Field label="Receipt or check # (optional)" htmlFor="pay-ref">
                    <input id="pay-ref" name="reference" className={cn(inputClass, big)} />
                  </Field>
                  <Field label="Tip ($)" htmlFor="pay-tip" help={`Suggested ${formatMoney(v.suggestedTipCents)} (${v.settings.minTipPercent}%). Not taxed.`}>
                    <input id="pay-tip" name="tip" inputMode="decimal" className={cn(inputClass, big)} />
                  </Field>
                  <Field label="Discount ($)" htmlFor="pay-discount" help={v.isManager ? undefined : `Up to ${v.settings.maxDiscountPercent}%.`}>
                    <input id="pay-discount" name="discount" inputMode="decimal" className={cn(inputClass, big)} />
                  </Field>
                </div>
              </ActionForm>
              <div className="border-t border-zinc-100 pt-3">
                <ConfirmButton
                  action={completeVisitAction.bind(null, slug, mode, id)}
                  variant="secondary"
                  confirmTitle="Complete without payment?"
                  confirmBody="The charges stay on the order as unpaid, and a manager follows up."
                  confirmLabel="Complete without payment"
                >
                  Complete without payment
                </ConfirmButton>
              </div>
            </>
          ) : isDelivery ? null : (
            <ConfirmButton action={completeVisitAction.bind(null, slug, mode, id)} variant="primary" confirmTitle="Complete this visit?" confirmBody="It is locked once completed." confirmLabel="Complete">
              Complete visit
            </ConfirmButton>
          )}
          {isDelivery ? (
            <div className="space-y-2">
              <p className="text-sm text-zinc-700">When everything is handed over:</p>
              <ConfirmButton action={deliveredAction.bind(null, slug, mode, id)} variant="primary" confirmTitle="Mark Delivered?" confirmBody={`All ${stillHere.length} item(s) become Delivered and the visit is completed.`} confirmLabel="Delivered">
                Delivered
              </ConfirmButton>
            </div>
          ) : null}
          <div className="border-t border-zinc-100 pt-3">
            <ConfirmButton action={crewNoShowAction.bind(null, slug, mode, id)} variant="danger" confirmTitle="Customer did not show?" confirmBody="The visit becomes No Show and the no-show fee is added to the order." confirmLabel="Mark No Show">
              Customer no-show
            </ConfirmButton>
          </div>
        </Step>
      ) : null}

      <details className="rounded-lg border border-zinc-200 bg-white p-4">
        <summary className="min-h-11 cursor-pointer text-sm font-medium">Report a problem to the managers</summary>
        <ActionForm action={reportIssueAction.bind(null, slug, mode, `${APPOINTMENT_TYPE_LABELS[a.type]} ${a.appointmentNumber}`)} submitLabel="Send to managers" submitVariant="secondary">
          <input type="hidden" name="area" value="Crew visit" />
          <Field label="What happened?" htmlFor="issue-msg">
            <textarea id="issue-msg" name="message" rows={3} className={inputClass} />
          </Field>
        </ActionForm>
      </details>

      <p className="text-center">
        <Link href={basePath} className="inline-flex min-h-12 items-center px-4 text-base text-[#B31B1B] underline">
          ← Back to today
        </Link>
      </p>
    </div>
  );
}
