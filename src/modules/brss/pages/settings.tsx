/**
 * SETTINGS (managers): tax, fees, peak dates, insurance, notice, switches; blocked dates;
 * trucks. And the PRICE LIST: products and fees, zip → FedEx zone, and zone × weight rates.
 */
import type { PortalPageProps } from '@/core/modules/contract';
import { adminSettingsLinks } from '@/core/modules/portal';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDay, formatMoney } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { SectionAreasNav } from '@/ui/section-nav';
import {
  addBlockedDateAction,
  createProductAction,
  removeBlockedDateAction,
  removeZipZoneAction,
  saveSettingsAction,
  saveTruckAction,
  saveZipZoneAction,
  saveZoneRateAction,
  updateProductAction,
} from '../actions';
import { ALL_BUILDINGS, TIME_WINDOWS } from '../constants';
import { listBlockedDates, listTrucks } from '../services/appointments';
import { FAMILIES, getCatalog, listZipZones, listZoneRates, ROLE_LABELS, ROLES, type Product } from '../services/catalog';
import { today } from '../services/common';
import { getSettings } from '../services/settings';
import { SWITCHES, type BrssSettings } from '../settings';
import { DialogButton } from './dialog-button';
import { Check, Empty, hrefWith, Loadable, Note, Pills, Section, Select } from './parts';

/** The areas of Settings (also the manifest's settingsAreas), followed by the console's Business settings and People and access. */
export const SETTINGS_AREAS = [
  { key: 'general', label: 'Rules and switches' },
  { key: 'blocked', label: 'Blocked dates' },
  { key: 'trucks', label: 'Trucks' },
] as const;

function Tabs({ here, active, tabs }: { here: string; active: string; tabs: readonly { key: string; label: string }[] }) {
  return <Pills label="Sections" items={tabs.map((t) => ({ key: t.key, label: t.label, href: hrefWith(here, {}, { tab: t.key }), active: t.key === active }))} />;
}

function NumberField({ s, k, label, help, dollars }: { s: BrssSettings; k: keyof BrssSettings; label: string; help?: string; dollars?: boolean }) {
  const value = s[k] as number;
  return (
    <Field label={label} htmlFor={`set-${k}`} help={help}>
      <input id={`set-${k}`} name={k} inputMode="decimal" defaultValue={dollars ? value / 100 : value} className={inputClass} data-testid={`setting-${k}`} />
    </Field>
  );
}

export async function SettingsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const tab = SETTINGS_AREAS.find((t) => t.key === (searchParams.area ?? searchParams.tab))?.key ?? 'general';
  const here = `${basePath}/settings`;
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Settings" description="Values migrated from Salesforce. Every change is in the activity log. Fee amounts are on the Price list." />
      <SectionAreasNav
        label="Settings areas"
        links={[
          ...SETTINGS_AREAS.map((a) => ({ label: a.label, href: `${here}?area=${a.key}`, active: a.key === tab })),
          // Business settings and People and access, run from the app (adminInApp), as in HHMC.
          ...adminSettingsLinks(ctx).map((l) => ({ label: l.label, href: l.href, active: false })),
        ]}
      />
      {tab === 'general' ? (
        <Loadable load={() => getSettings(ctx)} what="the settings">
          {(s) => (
            <ActionForm action={saveSettingsAction.bind(null, slug, mode)} submitLabel="Save settings" resetOnSuccess={false}>
              <input type="hidden" name="switches" value="1" />
              <Section title="Money">
                <div className="grid gap-3 sm:grid-cols-3">
                  <NumberField s={s} k="taxPercent" label="Sales tax (%)" help="On every charge, after any discount. Tips are not taxed." />
                  <NumberField s={s} k="minTipPercent" label="Suggested tip (%)" help="Of the subtotal before discount." />
                  <NumberField s={s} k="maxDiscountPercentStaff" label="Most a crew member may discount (%)" />
                  <NumberField s={s} k="suppliesMinimumCents" label="Supplies order minimum ($)" help="Delivery fee included." dollars />
                </div>
              </Section>
              <Section title="Booking">
                <div className="grid gap-3 sm:grid-cols-3">
                  <NumberField s={s} k="minNoticeDays" label="Minimum notice (days)" />
                  <NumberField s={s} k="lateChangeHours" label="Late change window (hours)" help="Reschedule or cancel inside this: fee." />
                  <Field label="Peak fee from (MM-DD)" htmlFor="set-peakStart">
                    <input id="set-peakStart" name="peakFeeStart" defaultValue={s.peakFeeStart} className={inputClass} />
                  </Field>
                  <Field label="Peak fee to (MM-DD)" htmlFor="set-peakEnd">
                    <input id="set-peakEnd" name="peakFeeEnd" defaultValue={s.peakFeeEnd} className={inputClass} />
                  </Field>
                  <Field label="Packing peak months (1–12, comma separated)" htmlFor="set-ppm">
                    <input id="set-ppm" name="packingPeakMonths" defaultValue={s.packingPeakMonths.join(', ')} className={inputClass} />
                  </Field>
                </div>
              </Section>
              <Section title="Insurance">
                <div className="grid gap-3 sm:grid-cols-4">
                  <NumberField s={s} k="insuranceBaseCoverCents" label="Included per item ($)" dollars />
                  <NumberField s={s} k="insuranceStepCents" label="Sold in steps of ($)" dollars />
                  <NumberField s={s} k="insurancePricePerStepCents" label="Price per step ($)" dollars />
                  <NumberField s={s} k="insuranceMaxCoverCents" label="Most cover per item ($)" dollars />
                </div>
              </Section>
              <Section title="Boxes and storage">
                <div className="grid gap-3 sm:grid-cols-4">
                  <NumberField s={s} k="overweightThresholdLbs" label="Overweight from (lb)" />
                  <NumberField s={s} k="maxBoxWeightLbs" label="Heaviest box (lb)" />
                  <NumberField s={s} k="dimensionalDivisor" label="Dimensional divisor" help="Billable = max(weight, L×W×H ÷ this)." />
                  <NumberField s={s} k="storageGraceDays" label="Grace days after storage ends" />
                </div>
                <Field label="Manager alert email" htmlFor="set-alert" className="mt-3">
                  <input id="set-alert" name="managerAlertEmail" defaultValue={s.managerAlertEmail} className={inputClass} />
                </Field>
              </Section>
              <Section title="Emails">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Test inbox" htmlFor="set-test-inbox" help="Every email goes here, marked [TEST], until customers are emailed (and always in Test mode). Empty: emails are held, nothing is sent.">
                    <input id="set-test-inbox" name="testInboxEmail" type="email" defaultValue={s.testInboxEmail} className={inputClass} data-testid="test-inbox" />
                  </Field>
                  <NumberField s={s} k="emailDelayMinutes" label="Automatic emails wait (minutes)" help="Time to edit or skip an email in Emails before it goes." />
                </div>
              </Section>
              <Section title="Switches">
                <ul className="space-y-3">
                  {SWITCHES.map((sw) => (
                    <li key={sw.key}>
                      <Check name={sw.key} label={<span className="font-medium">{sw.label}</span>} defaultChecked={s[sw.key] as boolean} testId={`switch-${sw.key}`} />
                      <p className="ml-7 text-xs text-zinc-600">{sw.help}</p>
                    </li>
                  ))}
                </ul>
              </Section>
            </ActionForm>
          )}
        </Loadable>
      ) : tab === 'blocked' ? (
        <>
          <Section title="Block a day or windows">
            <ActionForm action={addBlockedDateAction.bind(null, slug, mode)} submitLabel="Block">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="First day" htmlFor="b-start">
                  <input id="b-start" type="date" name="startDate" className={inputClass} />
                </Field>
                <Field label="Last day (blank = same day)" htmlFor="b-end">
                  <input id="b-end" type="date" name="endDate" className={inputClass} />
                </Field>
                <Field label="Reason" htmlFor="b-reason">
                  <input id="b-reason" name="reason" className={inputClass} />
                </Field>
              </div>
              <fieldset>
                <legend className="text-sm font-medium">Only these windows (none ticked = the whole day)</legend>
                <div className="flex flex-wrap gap-x-4">
                  {TIME_WINDOWS.map((w) => (
                    <Check key={w} name="windows" value={w} label={w} />
                  ))}
                </div>
              </fieldset>
              <Field label="Only these buildings (none = everywhere)" htmlFor="b-bld">
                <select id="b-bld" name="buildings" multiple className={`${inputClass} h-32`}>
                  {ALL_BUILDINGS.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </Field>
            </ActionForm>
          </Section>
          <Section title="Blocked from today" flush>
            <Loadable load={() => listBlockedDates(ctx, today())} what="blocked dates">
              {(rows) =>
                rows.length === 0 ? (
                  <Empty title="Nothing blocked" />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Days</Th>
                        <Th>Windows</Th>
                        <Th>Buildings</Th>
                        <Th>Reason</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((b) => (
                        <tr key={b.id}>
                          <Td>{b.startDate === b.endDate ? formatDay(b.startDate) : `${formatDay(b.startDate)} – ${formatDay(b.endDate)}`}</Td>
                          <Td>{b.allDay ? 'All day' : b.windows.join(', ')}</Td>
                          <Td>{b.buildings.length ? b.buildings.join(', ') : 'Everywhere'}</Td>
                          <Td>{b.reason ?? '—'}</Td>
                          <Td className="text-right">
                            <ConfirmButton action={removeBlockedDateAction.bind(null, slug, mode, b.id)} variant="ghost" size="sm" confirmTitle="Unblock?" confirmLabel="Unblock">
                              Unblock
                            </ConfirmButton>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )
              }
            </Loadable>
          </Section>
        </>
      ) : (
        <Section title="Trucks" flush>
          <Loadable load={() => listTrucks(ctx)} what="trucks">
            {(rows) => (
              <>
                {rows.length === 0 ? (
                  <Empty title="No trucks" />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Truck</Th>
                        <Th>Crew</Th>
                        <Th>Active</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((t) => (
                        <tr key={t.id}>
                          <Td>{t.name}</Td>
                          <Td>{t.crew ?? '—'}</Td>
                          <Td>{t.isActive ? 'Yes' : 'No'}</Td>
                          <Td className="text-right">
                            <DialogButton label="Edit" title={`Edit ${t.name}`}>
                              <ActionForm action={saveTruckAction.bind(null, slug, mode, t.id)} submitLabel="Save" resetOnSuccess={false}>
                                <Field label="Name" htmlFor={`t-${t.id}`}>
                                  <input id={`t-${t.id}`} name="name" defaultValue={t.name} className={inputClass} />
                                </Field>
                                <Field label="Crew" htmlFor={`tc-${t.id}`}>
                                  <input id={`tc-${t.id}`} name="crew" defaultValue={t.crew ?? ''} className={inputClass} />
                                </Field>
                                <Check name="isActive" label="In use" defaultChecked={t.isActive} />
                              </ActionForm>
                            </DialogButton>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
                <div className="border-t border-zinc-100 p-4">
                  <ActionForm action={saveTruckAction.bind(null, slug, mode, null)} submitLabel="Add truck">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Name" htmlFor="t-new">
                        <input id="t-new" name="name" className={inputClass} />
                      </Field>
                      <Field label="Crew" htmlFor="tc-new">
                        <input id="tc-new" name="crew" className={inputClass} />
                      </Field>
                    </div>
                  </ActionForm>
                </div>
              </>
            )}
          </Loadable>
        </Section>
      )}
    </div>
  );
}

// ---- price list ------------------------------------------------------------------------------

const PRICE_TABS = [
  { key: 'products', label: 'Products and fees' },
  { key: 'zones', label: 'Zip → zone' },
  { key: 'rates', label: 'Zone × weight rates' },
] as const;

function ProductFields({ value }: { value?: Product }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Name" htmlFor={`pn-${value?.id ?? 'new'}`}>
        <input id={`pn-${value?.id ?? 'new'}`} name="name" defaultValue={value?.name ?? ''} className={inputClass} />
      </Field>
      <Field label="Price ($)" htmlFor={`pp-${value?.id ?? 'new'}`}>
        <input id={`pp-${value?.id ?? 'new'}`} name="price" inputMode="decimal" defaultValue={value ? value.priceCents / 100 : ''} className={inputClass} />
      </Field>
      <Field label="Family" htmlFor={`pf-${value?.id ?? 'new'}`}>
        <Select id={`pf-${value?.id ?? 'new'}`} name="family" defaultValue={value?.family ?? 'Misc'}>
          {FAMILIES.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </Select>
      </Field>
      <Field label="Used by the rules as" htmlFor={`pr-${value?.id ?? 'new'}`}>
        <Select id={`pr-${value?.id ?? 'new'}`} name="role" defaultValue={value?.role ?? ''}>
          <option value="">— (a plain product)</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Description" htmlFor={`pd-${value?.id ?? 'new'}`} className="sm:col-span-2">
        <input id={`pd-${value?.id ?? 'new'}`} name="description" defaultValue={value?.description ?? ''} className={inputClass} />
      </Field>
      <Check name="nonBoxed" label="Non-boxed item" defaultChecked={value?.nonBoxed} />
      {value ? <Check name="isActive" label="Active (offered)" defaultChecked={value.isActive} /> : null}
    </div>
  );
}

export async function PricesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const tab = PRICE_TABS.find((t) => t.key === searchParams.tab)?.key ?? 'products';
  const here = `${basePath}/prices`;
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const zone = Number(searchParams.zone) > 0 ? Number(searchParams.zone) : 2;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Price list"
        description="Products, storage-term prices and fees (late change, no-show, peak, packing, overweight…), FedEx zones and shipping rates."
        actions={
          tab === 'products' ? (
            <DialogButton label="Add product or fee" title="New product or fee" wide testId="new-product">
              <ActionForm action={createProductAction.bind(null, slug, mode)} submitLabel="Add">
                <ProductFields />
              </ActionForm>
            </DialogButton>
          ) : null
        }
      />
      <Tabs here={here} active={tab} tabs={PRICE_TABS} />
      {tab === 'products' ? (
        <Section title="Products and fees" flush>
          <Loadable load={() => getCatalog(ctx)} what="the price list">
            {(catalog) => (
              <Table>
                <thead>
                  <tr>
                    <Th>Product</Th>
                    <Th className="max-sm:hidden">Used as</Th>
                    <Th className="text-right">Price</Th>
                    <Th className="max-sm:hidden">Active</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody data-testid="price-list">
                  {/* Grouped by family (Storage, Shipping, Supplies, Misc …), each with its own heading row. */}
                  {[...new Set(catalog.products.map((p) => p.family))]
                    .sort((a, b) => a.localeCompare(b))
                    .flatMap((family) => [
                      <tr key={`family-${family}`}>
                        <th colSpan={5} scope="colgroup" className="border-b border-zinc-200 bg-zinc-50/70 px-3 pt-4 pb-1.5 text-left text-xs font-semibold text-zinc-700">
                          {family} <span className="font-normal text-zinc-500">· {catalog.products.filter((p) => p.family === family).length}</span>
                        </th>
                      </tr>,
                      ...catalog.products
                        .filter((p) => p.family === family)
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map((p) => {
                          const term = catalog.termProducts.find((t) => t.productId === p.id);
                          return (
                            <tr key={p.id} className={p.isActive ? undefined : 'text-zinc-500'}>
                              <Td>
                                {p.name}
                                {term ? <span className="block text-xs text-zinc-500">{`${term.termMonths}-month term${term.isOverweight ? ', overweight' : ''}`}</span> : null}
                                {p.role ? <span className="block text-xs text-zinc-500 sm:hidden">{ROLE_LABELS[p.role]}</span> : null}
                              </Td>
                              <Td className="text-zinc-600 max-sm:hidden">{p.role ? ROLE_LABELS[p.role] : ''}</Td>
                              <Td className="text-right tabular-nums">{formatMoney(p.priceCents)}</Td>
                              <Td className="max-sm:hidden">{p.isActive ? 'Yes' : <Badge>Off</Badge>}</Td>
                              <Td className="text-right">
                                <DialogButton label="Edit" title={`Edit ${p.name}`} wide>
                                  <ActionForm action={updateProductAction.bind(null, slug, mode, p.id)} submitLabel="Save" resetOnSuccess={false}>
                                    <ProductFields value={p} />
                                  </ActionForm>
                                </DialogButton>
                              </Td>
                            </tr>
                          );
                        }),
                    ])}
                </tbody>
              </Table>
            )}
          </Loadable>
        </Section>
      ) : tab === 'zones' ? (
        <>
          <Section title="Add a zip range">
            <ActionForm action={saveZipZoneAction.bind(null, slug, mode)} submitLabel="Save range">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="From (3 or 5 digits)" htmlFor="z-low">
                  <input id="z-low" name="zipLow" inputMode="numeric" className={inputClass} />
                </Field>
                <Field label="To" htmlFor="z-high">
                  <input id="z-high" name="zipHigh" inputMode="numeric" className={inputClass} />
                </Field>
                <Field label="Zone" htmlFor="z-zone">
                  <input id="z-zone" name="zone" inputMode="numeric" className={inputClass} />
                </Field>
              </div>
            </ActionForm>
          </Section>
          <Section title="Zip ranges" flush>
            <Note tone="blue" title="How a zip finds its zone">A 5-digit range is checked first, then the 3-digit prefix. ZIP+4 uses its first 5 digits.</Note>
            <Loadable load={() => listZipZones(ctx)} what="zip ranges">
              {(rows) =>
                rows.length === 0 ? (
                  <Empty title="No zip ranges" />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>From</Th>
                        <Th>To</Th>
                        <Th>Zone</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((z) => (
                        <tr key={z.id}>
                          <Td>{z.zipLow}</Td>
                          <Td>{z.zipHigh}</Td>
                          <Td>{z.zone}</Td>
                          <Td className="text-right">
                            <ConfirmButton action={removeZipZoneAction.bind(null, slug, mode, z.id)} variant="ghost" size="sm" confirmTitle="Remove this range?" confirmLabel="Remove">
                              Remove
                            </ConfirmButton>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )
              }
            </Loadable>
          </Section>
        </>
      ) : (
        <>
          <form action={here} className="flex items-end gap-2">
            <input type="hidden" name="tab" value="rates" />
            <label className="text-sm">
              Zone
              <input name="zone" defaultValue={zone} inputMode="numeric" className={`${inputClass} w-24`} />
            </label>
            <button className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-9">Show</button>
          </form>
          <Section title={`Zone ${zone}: Ship to Home price by billable weight`}>
            <ActionForm action={saveZoneRateAction.bind(null, slug, mode)} submitLabel="Save rate">
              <input type="hidden" name="zone" value={zone} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Weight (lb)" htmlFor="r-w">
                  <input id="r-w" name="weightLbs" inputMode="numeric" className={inputClass} />
                </Field>
                <Field label="Ship to Home price ($, never 0)" htmlFor="r-p">
                  <input id="r-p" name="shipHome" inputMode="decimal" className={inputClass} />
                </Field>
              </div>
            </ActionForm>
          </Section>
          <Section title="Rates" flush>
            <Loadable load={() => listZoneRates(ctx, zone)} what="rates">
              {(rows) =>
                rows.length === 0 ? (
                  <Empty title="No rates for this zone" />
                ) : (
                  <div className="grid grid-cols-2 gap-x-6 p-4 text-sm sm:grid-cols-4 lg:grid-cols-6">
                    {rows.map((r) => (
                      <div key={r.weightLbs} className="flex justify-between border-b border-zinc-100 py-1">
                        <span>{r.weightLbs} lb</span>
                        <span className="tabular-nums">
                          {formatMoney(r.shipHomeCents)}
                          {r.shipCornellCents ? <span className="text-xs text-zinc-500"> / {formatMoney(r.shipCornellCents)}</span> : null}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              }
            </Loadable>
          </Section>
        </>
      )}
    </div>
  );
}
