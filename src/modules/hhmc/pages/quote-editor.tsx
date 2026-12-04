'use client';

/**
 * The Quote editor's interactive part, rendered from the server Job page. It shows the lines
 * by section with live totals while a new line is typed (and when the tax / card-fee boxes
 * change). The server prices everything again when it saves; this is only the display.
 */
import { useState } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { inputClass } from '@/ui/layout';
import {
  computeDeposit,
  computeTotals,
  formatQty,
  lineTotalCents,
  parseMoney,
  parseQty,
  SECTIONS,
  type PriceLine,
  type SectionKey,
} from '../services/pricing';
import { formatMoney } from '@/ui/format';
import { LineEditButton } from './line-edit';
import { CHARGE_GROUPS, chargeGroupOf, GROUP_SECTION, sectionOfItem, type ChargeGroup } from '../charge-groups';

type Action = (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>;

export type EditorLine = PriceLine & { id: string; name: string; unit: string; description: string | null; catalogItemId?: string | null };
export type EditorItem = { id: string; name: string; section: SectionKey; unit: string; rateCents: number; category: string };

const usd = formatMoney;
const pct = (bp: number) => `${bp / 100}%`;

export function QuoteEditor({
  lines,
  catalog,
  options,
  editable,
  addLine,
  removeLine,
  editLine = null,
  routeMiles = null,
  saveOptions,
}: {
  lines: EditorLine[];
  catalog: EditorItem[];
  options: { serviceTaxOn: boolean; convenienceFeeOn: boolean; serviceTaxBp: number; convenienceFeeBp: number; depositBp: number };
  editable: boolean;
  addLine: Action;
  /** One bound server action per line id (functions cannot cross to the browser otherwise). */
  removeLine: Record<string, () => Promise<ActionResult>> | null;
  /** One bound "save this line" action per line id. */
  editLine?: Record<string, Action> | null;
  /** The route's miles ("212.4"), filled into a per-mile item's quantity when it is picked. */
  routeMiles?: string | null;
  saveOptions: Action;
}) {
  const [group, setGroup] = useState<ChargeGroup>('Moving');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [rate, setRate] = useState('');
  const [section, setSection] = useState<SectionKey>('transportation_labor');
  const [discountType, setDiscountType] = useState('');
  const [discount, setDiscount] = useState('');
  const [taxOn, setTaxOn] = useState(options.serviceTaxOn);

  const item = catalog.find((c) => c.id === itemId);
  // Picking a group filters the Item list (charge-groups.ts says which item is in which group).
  const groupItems = catalog.filter((c) => chargeGroupOf(c) === group);
  const draftQty = parseQty(qty || '0');
  const draftRate = rate ? parseMoney(rate) : (item?.rateCents ?? null);
  const draftDiscount = discountType ? (discountType === 'percent' ? parseQty(discount || '0') : parseMoney(discount || '0')) : null;
  const draft: PriceLine | null =
    draftQty && draftRate !== null
      ? { section: item ? sectionOfItem(item) : section, qtyHundredths: draftQty, rateCents: draftRate, discountType: (discountType || null) as PriceLine['discountType'], discountValue: draftDiscount }
      : null;
  const priced = { ...options, serviceTaxOn: taxOn, convenienceFeeOn: false };
  const totals = computeTotals(draft ? [...lines, draft] : lines, priced);
  const deposit = computeDeposit(totals, options.depositBp, { byCard: false, convenienceFeeBp: 0 });

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="text-xs text-zinc-500">
              <th className="min-w-40 border-b border-zinc-200 px-3 py-2 font-medium">Item</th>
              <th className="border-b border-zinc-200 px-3 py-2 text-right font-medium">Qty</th>
              <th className="border-b border-zinc-200 px-3 py-2 text-right font-medium">Rate</th>
              <th className="border-b border-zinc-200 px-3 py-2 text-right font-medium">Total</th>
              {editable && removeLine ? <th className="relative border-b border-zinc-200 px-3 py-2"><span className="sr-only">Remove</span></th> : null}
            </tr>
          </thead>
          {SECTIONS.filter((sec) => lines.some((l) => l.section === sec.key)).map((sec) => (
            <tbody key={sec.key}>
              <tr>
                <td colSpan={5} className="bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-700">{sec.label}</td>
              </tr>
              {lines
                .filter((l) => l.section === sec.key)
                .map((l) => (
                  <tr key={l.id}>
                    <td className="border-b border-zinc-100 px-3 py-2">
                      {l.name}
                      {l.discountType && l.discountValue ? (
                        <span className="ml-1 text-xs text-emerald-700">−{l.discountType === 'percent' ? pct(l.discountValue) : usd(l.discountValue)}</span>
                      ) : null}
                      {l.description ? <span className="block text-xs text-zinc-500">{l.description}</span> : null}
                    </td>
                    <td className="border-b border-zinc-100 px-3 py-2 text-right whitespace-nowrap tabular-nums">{formatQty(l.qtyHundredths)} {l.unit}</td>
                    <td className="border-b border-zinc-100 px-3 py-2 text-right tabular-nums">{usd(l.rateCents)}</td>
                    <td className="border-b border-zinc-100 px-3 py-2 text-right tabular-nums">{usd(lineTotalCents(l))}</td>
                    {editable && removeLine ? (
                      <td className="border-b border-zinc-100 bg-white px-3 py-2 text-right whitespace-nowrap sm:sticky sm:right-0">
                        <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:justify-end">
                        {editLine?.[l.id] ? (
                          <LineEditButton
                            idPrefix="qled"
                            line={{ id: l.id, name: l.name, section: l.section, unit: l.unit, qty: formatQty(l.qtyHundredths), rate: (l.rateCents / 100).toFixed(2) }}
                            action={editLine[l.id]}
                            hidden={{
                              catalogItemId: l.catalogItemId ?? '',
                              description: l.description ?? '',
                              discountType: l.discountType && l.discountValue ? l.discountType : '',
                              discount: l.discountType && l.discountValue ? (l.discountValue / 100).toFixed(2) : '',
                            }}
                            help={l.unit === 'mile' ? `Per-mile line: it follows the route${routeMiles ? ` (${routeMiles} mi)` : ''}. Changing the miles here is logged on the work request.` : undefined}
                          />
                        ) : null}
                        <ConfirmButton action={removeLine[l.id]} variant="ghost" title={`Remove ${l.name}`}>Remove</ConfirmButton>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              <tr>
                <td colSpan={3} className="px-3 py-1.5 text-right text-xs text-zinc-500">{sec.label} total</td>
                <td className="px-3 py-1.5 text-right text-xs font-medium tabular-nums">{usd(totals.sections[sec.key] - (draft && draft.section === sec.key ? lineTotalCents(draft) : 0))}</td>
              </tr>
            </tbody>
          ))}
        </table>
        {lines.length === 0 ? <p className="px-3 py-4 text-sm text-zinc-500">No lines yet.</p> : null}
      </div>

      {editable ? (
        <div className="border-t border-zinc-200 p-4">
          <ActionForm
            action={addLine}
            submitLabel="+ Add line"
            onSuccess={() => {
              setItemId('');
              setSection(GROUP_SECTION[group]);
              setQty('');
              setRate('');
              setDiscountType('');
              setDiscount('');
            }}
          >
            {/* Like the Movegistics "Additional Line Items" form the managers know: headings with the
                boxes under them, then a full-width Description. A line not in the list is named by its
                Description. */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] border-collapse text-left text-sm" data-testid="quote-line-form">
                <thead>
                  <tr className="text-xs font-medium text-zinc-600">
                    <th className="w-[15%] pr-2 pb-1 font-medium"><label htmlFor="ql-group">Category</label></th>
                    <th className="w-[24%] pr-2 pb-1 font-medium"><label htmlFor="ql-item">Item</label></th>
                    <th className="w-[9%] pr-2 pb-1 font-medium"><label htmlFor="ql-unit">Unit</label></th>
                    <th className="w-[9%] pr-2 pb-1 font-medium"><label htmlFor="ql-qty">Qty</label></th>
                    <th className="w-[11%] pr-2 pb-1 font-medium"><label htmlFor="ql-rate">Rate ($)</label></th>
                    <th className="w-[10%] pr-2 pb-1 font-medium"><label htmlFor="ql-discount">Discount</label></th>
                    <th className="w-[10%] pr-2 pb-1 font-medium"><label htmlFor="ql-dtype">Type</label></th>
                    <th className="w-[12%] pb-1 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="align-top">
                    <td className="pr-2">
                      <select
                        id="ql-group"
                        value={group}
                        onChange={(e) => {
                          const next = e.target.value as ChargeGroup;
                          setGroup(next);
                          setItemId('');
                          setSection(GROUP_SECTION[next]);
                        }}
                        className={inputClass}
                      >
                        {CHARGE_GROUPS.map((g) => (
                          <option key={g} value={g}>{`${g} (${catalog.filter((c) => chargeGroupOf(c) === g).length})`}</option>
                        ))}
                      </select>
                    </td>
                    <td className="pr-2">
                      <select
                        id="ql-item"
                        name="catalogItemId"
                        value={itemId}
                        onChange={(e) => {
                          setItemId(e.target.value);
                          // A per-mile item starts at the route's miles (Google Maps); it can be changed.
                          const picked = catalog.find((c) => c.id === e.target.value);
                          if (picked?.unit === 'mile' && routeMiles && !qty) setQty(routeMiles);
                        }}
                        className={inputClass}
                      >
                        <option value="">Other (type it in Description)</option>
                        {groupItems.map((c) => (
                          <option key={c.id} value={c.id}>{`${c.name} · ${usd(c.rateCents)}/${c.unit}`}</option>
                        ))}
                      </select>
                      <input type="hidden" name="section" value={item ? sectionOfItem(item) : section} />
                    </td>
                    <td className="pr-2">
                      {item ? (
                        <input id="ql-unit" value={item.unit} readOnly className={cn(inputClass, 'bg-zinc-50 text-zinc-600')} />
                      ) : (
                        <input id="ql-unit" name="unit" placeholder="hour" className={inputClass} />
                      )}
                    </td>
                    <td className="pr-2">
                      <input id="ql-qty" name="qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="1" className={inputClass} />
                    </td>
                    <td className="pr-2">
                      <input id="ql-rate" name="rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={item ? (item.rateCents / 100).toFixed(2) : '195'} className={inputClass} />
                    </td>
                    <td className="pr-2">
                      <input id="ql-discount" name="discount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} disabled={!discountType} placeholder={discountType === 'percent' ? '10' : discountType === 'amount' ? '25.00' : '0'} className={inputClass} />
                    </td>
                    <td className="pr-2">
                      <select id="ql-dtype" name="discountType" value={discountType} onChange={(e) => setDiscountType(e.target.value)} className={inputClass}>
                        <option value="">None</option>
                        <option value="percent">%</option>
                        <option value="amount">$</option>
                      </select>
                    </td>
                    <td className="py-2 text-right text-base font-semibold whitespace-nowrap tabular-nums" data-testid="quote-line-draft-total">
                      {usd(draft ? lineTotalCents(draft) : 0)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={8} className="pt-3">
                      <label htmlFor="ql-description" className="mb-1 block text-xs font-medium text-zinc-600">
                        Description
                      </label>
                      <textarea
                        id="ql-description"
                        // A line not in the list is named by its Description; a listed item keeps its name and shows this under it.
                        name={item ? 'description' : 'name'}
                        rows={2}
                        maxLength={item ? 1000 : 200}
                        placeholder={item ? 'Optional: shown under the item on the estimate' : 'What the customer sees on the estimate, e.g. Piano moving'}
                        className={inputClass}
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </ActionForm>
        </div>
      ) : null}

      <div className="grid gap-4 border-t border-zinc-200 p-4 sm:grid-cols-2">
        <div>
          {editable ? (
            <ActionForm action={saveOptions} submitLabel="Save options" submitVariant="secondary" resetOnSuccess={false}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="serviceTaxOn" checked={taxOn} onChange={(e) => setTaxOn(e.target.checked)} className="size-4" />
                Service tax {pct(options.serviceTaxBp)}
              </label>
            </ActionForm>
          ) : (
            <p className="text-sm text-zinc-600">
              The quote is locked. Service tax {taxOn ? 'on' : 'off'}.
            </p>
          )}
        </div>
        <dl aria-label="Quote totals" className="space-y-1 text-sm tabular-nums">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{usd(totals.subtotalCents)}</dd></div>
          {taxOn ? <div className="flex justify-between"><dt>Service tax {pct(options.serviceTaxBp)}</dt><dd>{usd(totals.serviceTaxCents)}</dd></div> : null}
          <div className="flex justify-between border-t border-zinc-200 pt-1 font-semibold"><dt>Total</dt><dd data-testid="quote-total">{usd(totals.subtotalCents + totals.serviceTaxCents)}</dd></div>
          <div className="flex justify-between text-xs text-zinc-600">
            <dt>Deposit {pct(options.depositBp)}</dt>
            <dd>{usd(deposit.depositCents)}</dd>
          </div>
          {draft ? <p className="text-xs text-amber-700">Includes the line being typed (not saved yet).</p> : null}
        </dl>
      </div>
    </div>
  );
}
