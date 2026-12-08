/**
 * HHMC Settings: one simple page per area (managers: "The organization of the settings … is so
 * mixed up it's almost impossible to remember where everything is"; "Automations and tags are
 * all separate"). Areas: Line items (by cost category), Discounts, Automatic emails ("When X →
 * send Y", with the email text right there; no tags), Documents and branding, Trucks.
 * The numbers (deposit %, tax %, long-distance miles, Cornellian $/hr, branding)
 * are module settings in Business settings (an area of this Settings since the managers' feedback round 1).
 */
import { MERGE_FIELDS, TEMPLATE_KEYS } from '../services/email/compose';
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney } from '@/ui/format';
import { Card, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { addTruckAction, catalogItemAction, newCatalogItemAction, ruleAction, runDueEmailsAction, templateAction, termsPdfAction } from '../actions';
import { termsPdfInfo } from '../services/terms-pdf';
import { truckSizeOf } from '../rules';
import { CORE, P } from '../permissions';
import type { AutomationTrigger } from '../schema';
import { CATEGORIES, UNITS } from '../services/settings';
import { settingsPage } from '../services/views';
import { brandOf, loadSettings } from '../settings';
import { Disclosure } from './disclosure';
import { adminSettingsLinks } from '@/core/modules/portal';
import { SectionAreasNav } from '@/ui/section-nav';
import { areaClass } from './jobs';
import { Check, Select } from './parts';

export const SETTINGS_AREAS = [
  { key: 'items', label: 'Line items' },
  { key: 'discounts', label: 'Discounts' },
  { key: 'emails', label: 'Automatic emails' },
  { key: 'documents', label: 'Documents and branding' },
  { key: 'trucks', label: 'Trucks' },
] as const;
type Area = (typeof SETTINGS_AREAS)[number]['key'];

export const TRIGGER_TEXT: Record<AutomationTrigger, string> = {
  estimate_sent: 'an estimate is sent',
  lead_no_contact: 'a lead can’t be reached ("Couldn’t reach" on the lead)',
  payment_received: 'a payment comes in',
  job_booked: 'a move is booked',
  invoice_sent: 'an invoice is sent',
  invoice_paid: 'an invoice is paid in full',
  move_reminder: 'a booked move is coming up (the delay is counted back from the move’s start)',
};

function delayParts(minutes: number): { amount: number; unit: 'days' | 'hours' | 'minutes' } {
  const m = Math.abs(minutes);
  if (m % 1440 === 0) return { amount: m / 1440, unit: 'days' };
  if (m % 60 === 0) return { amount: m / 60, unit: 'hours' };
  return { amount: m, unit: 'minutes' };
}
/** Move reminders count back from the move's start ("2 days before the move"). */
const delayText = (minutes: number, trigger?: AutomationTrigger) => {
  if (minutes === 0) return trigger === 'move_reminder' ? 'at the move’s start' : 'straight away';
  const { amount, unit } = delayParts(minutes);
  const span = `${amount} ${amount === 1 ? unit.slice(0, -1) : unit}`;
  return trigger === 'move_reminder' ? `${span} before the move` : `after ${span}`;
};

export async function SettingsPage({ ctx, searchParams, basePath }: PortalPageProps) {
  const [data, settings] = await Promise.all([settingsPage(ctx), loadSettings(ctx)]);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canWrite = can(ctx, P.catalogWrite);
  const isTech = ctx.role === 'tech' || ctx.role === 'super_admin';
  const area: Area = SETTINGS_AREAS.find((a) => a.key === searchParams.area)?.key ?? 'items';
  const consoleSettings = can(ctx, 'business.settings.read') ? <Link className="underline" href={`/console/${slug}/settings`}>Business settings</Link> : 'Business settings';
  const templateFor = (key: string) => data.templates.find((t) => t.key === key);
  const brand = brandOf(settings, ctx.business.name);
  const termsPdf = area === 'documents' && can(ctx, CORE.filesRead) ? await termsPdfInfo(ctx) : null;

  return (
    <>
      <PageHeader title="Settings" description="Everything about how Hired Hands runs, one area at a time." />
      <SectionAreasNav
        label="Settings areas"
        links={[
          ...SETTINGS_AREAS.map((a) => ({ label: a.label, href: `${basePath}/settings?area=${a.key}`, active: a.key === area })),
          // Business settings and People and access, run from the app (adminInApp).
          ...adminSettingsLinks(ctx).map((l) => ({ label: l.label, href: l.href, active: false })),
        ]}
      />

      {area === 'items' ? (
        <div className="space-y-5">
          <p className="text-sm text-zinc-600">
            The ready-made lines you pick on an estimate, grouped by cost category. The estimate builder uses the &quot;N Men&quot;, truck (&quot;16&apos; Truck Local&quot;, &quot;… Long Distance - Day&quot; / &quot;- Mileage&quot;) and &quot;Packing Labor&quot; items by name. Long distance starts at {settings.longDistanceMiles} miles; the Cornellian discount is ${settings.cornellianDiscountPerHour}/hr ({consoleSettings}).
          </p>
          {canWrite ? (
            <Card title="Add a line item">
              <ActionForm action={newCatalogItemAction.bind(null, slug, mode)} submitLabel="Add line item">
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label="Name" htmlFor="ni-name"><input id="ni-name" name="name" required className={inputClass} placeholder="e.g. Moving Blankets" /></Field>
                  <Field label="Cost category" htmlFor="ni-cat">
                    <Select id="ni-cat" name="category" defaultValue="Packing Materials">
                      {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </Select>
                  </Field>
                  <Field label="Per" htmlFor="ni-unit">
                    <Select id="ni-unit" name="unit" defaultValue="each">
                      {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </Select>
                  </Field>
                  <Field label="Rate ($)" htmlFor="ni-rate"><input id="ni-rate" name="rate" required inputMode="decimal" className={inputClass} placeholder="e.g. 12.50" /></Field>
                </div>
              </ActionForm>
            </Card>
          ) : null}
          {CATEGORIES.filter((c) => data.catalog.some((i) => i.category === c)).map((category) => (
            <Card key={category} title={category} flush>
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th>Per</Th>
                    <Th className="text-right">Rate</Th>
                    <Th>{canWrite ? 'Change' : 'Active'}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.catalog.filter((i) => i.category === category).map((c) => (
                    <tr key={c.id}>
                      <Td>{c.name}{c.isDefaultForLocal ? <span className="block text-xs text-zinc-500">Added to every new local work request</span> : null}</Td>
                      <Td>{c.unit}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(c.rateCents)}</Td>
                      <Td>
                        {canWrite ? (
                          <ActionForm action={catalogItemAction.bind(null, slug, mode, c.id)} submitLabel="Save" submitVariant="ghost" resetOnSuccess={false} className="flex flex-wrap items-center gap-2 space-y-0">
                            <input aria-label={`Rate for ${c.name}`} name="rate" defaultValue={(c.rateCents / 100).toFixed(2)} inputMode="decimal" className={`${inputClass} w-24`} />
                            <Check name="isActive" label="Active" defaultChecked={c.isActive} />
                          </ActionForm>
                        ) : c.isActive ? 'Yes' : 'No'}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ))}
        </div>
      ) : null}

      {area === 'discounts' ? (
        <Card title="Discounts" description="Pick one on a work request's quote; it applies to every line. The Cornellian discount is per labor hour instead: tick “Cornellian” in the estimate builder.">
          <ul className="space-y-1 text-sm">
            {data.discounts.map((d) => <li key={d.id}>{`${d.name} · ${d.percentBp / 100}%${d.isActive ? '' : ' (off)'}`}</li>)}
            <li>{`Cornellian · $${settings.cornellianDiscountPerHour} per labor hour`}</li>
          </ul>
        </Card>
      ) : null}

      {area === 'emails' ? (
        <div className="space-y-5">
          <Card title="Estimate, invoice and booking emails" description="The emails a manager sends with “Email estimate to customer”, “Email invoice to customer” and “Email booking confirmation + calendar invite”. The text below fills the preview; the manager can still change it before pressing Send. Merge fields are written like {{firstName}}.">
            <ul className="divide-y divide-zinc-100">
              {(['estimate', 'invoice', 'booking'] as const).map((kind) => {
                const t = templateFor(TEMPLATE_KEYS[kind]);
                return (
                  <li key={kind} className="py-2" data-testid={`template-${kind}`}>
                    {t && canWrite ? (
                      <Disclosure summary={kind === 'estimate' ? 'Estimate email' : kind === 'invoice' ? 'Invoice email' : 'Booking confirmation (sent with the calendar invites)'}>
                        <ActionForm action={templateAction.bind(null, slug, mode, t.id)} submitLabel="Save email" resetOnSuccess={false}>
                          <Field label="Subject" htmlFor={`tpl-s-${t.id}`}><input id={`tpl-s-${t.id}`} name="subject" defaultValue={t.subject} className={inputClass} /></Field>
                          <Field label="Text" htmlFor={`tpl-b-${t.id}`}><textarea id={`tpl-b-${t.id}`} name="body" rows={10} defaultValue={t.body} className={areaClass} /></Field>
                          <p className="text-xs text-zinc-600">
                            {'Merge fields: '}
                            {MERGE_FIELDS.filter((f) => f.kinds.includes(kind)).map((f, i) => (
                              <span key={f.key}>{i ? ' · ' : ''}<code className="rounded bg-zinc-100 px-1">{`{{${f.key}}}`}</code>{` ${f.label}`}</span>
                            ))}
                          </p>
                        </ActionForm>
                      </Disclosure>
                    ) : (
                      <p className="text-sm">{t ? `${t.name}: “${t.subject}”` : `No ${kind} email template yet: a short default is used.`}</p>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-zinc-600">{`Sent from hiredhands@studentagencies.com. Live: ${settings.liveCustomerEmails ? 'customers can be emailed' : 'switched off, nothing is sent to customers'}. Test mode: to the typed address, marked [TEST]. Only a manager pressing Send emails anyone.`}</p>
          </Card>
          <p className="text-sm text-zinc-600">
            {settings.automaticCustomerEmails
              ? 'Automatic customer emails are ON. '
              : 'Automatic customer emails are OFF (Settings › "Automatic customer emails"): nothing below is sent to a customer; only a manager pressing Send emails them. '}
            Every automatic email in one place: when something happens, wait, then send. No tags. Marketing emails respect a work request&apos;s &quot;follow-up emails&quot; switch; receipts and notices always go.
          </p>
          {isTech && can(ctx, P.automationsRun) ? (
            <Card title="Send due emails now" description="There is no scheduler yet: queued emails go out when this is pressed (or when `npm run hhmc:automations` runs). Each is checked again before it is sent.">
              <ConfirmButton action={runDueEmailsAction.bind(null, slug, mode)} variant="primary" size="md">Run due emails</ConfirmButton>
            </Card>
          ) : null}
          <Card flush>
            <ul className="divide-y divide-zinc-100">
              {data.rules.map((r) => {
                const t = templateFor(r.templateKey);
                const { amount, unit } = delayParts(r.delayMinutes);
                return (
                  <li key={r.id} className="space-y-2 p-4">
                    <p className="text-sm">
                      <span className="text-zinc-500">When </span>
                      <span className="font-medium">{TRIGGER_TEXT[r.trigger]}</span>
                      <span className="text-zinc-500">{` → ${delayText(r.delayMinutes, r.trigger)} → send `}</span>
                      <span className="font-medium">{t ? `“${t.subject || t.name}”` : r.templateKey}</span>
                      {r.isActive ? null : <span className="ml-2 text-xs text-amber-700">(off)</span>}
                    </p>
                    {canWrite ? (
                      <ActionForm action={ruleAction.bind(null, slug, mode, r.id)} submitLabel="Save" submitVariant="ghost" resetOnSuccess={false} className="flex flex-wrap items-center gap-2 space-y-0">
                        <span className="text-xs text-zinc-500">{r.trigger === 'move_reminder' ? 'Send' : 'Wait'}</span>
                        {r.trigger === 'move_reminder' ? <input type="hidden" name="before" value="1" /> : null}
                        <input aria-label={`Wait for ${r.name}`} name="delay" defaultValue={amount} inputMode="numeric" className={`${inputClass} w-16`} />
                        <Select aria-label={`Wait unit for ${r.name}`} name="delayUnit" defaultValue={unit}>
                          <option value="minutes">minutes</option>
                          <option value="hours">hours</option>
                          <option value="days">days</option>
                        </Select>
                        {r.trigger === 'move_reminder' ? <span className="text-xs text-zinc-500">before the move</span> : null}
                        <Check name="isActive" label="On" defaultChecked={r.isActive} />
                      </ActionForm>
                    ) : null}
                    {t && canWrite ? (
                      <Disclosure summary="Edit the email">
                        <ActionForm action={templateAction.bind(null, slug, mode, t.id)} submitLabel="Save email" resetOnSuccess={false}>
                          <Field label="Subject" htmlFor={`tpl-s-${r.id}`}><input id={`tpl-s-${r.id}`} name="subject" defaultValue={t.subject} className={inputClass} /></Field>
                          <Field label="Text" htmlFor={`tpl-b-${r.id}`} help="{{firstName}}, {{link}}, {{estimateTotal}}, {{termsUrl}} (the Terms & Conditions link) and similar are filled in when sent."><textarea id={`tpl-b-${r.id}`} name="body" rows={6} defaultValue={t.body} className={areaClass} /></Field>
                        </ActionForm>
                      </Disclosure>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      ) : null}

      {area === 'documents' ? (
        <div className="space-y-5">
          <Card title="Branding on estimates and invoices" description={<>Changed in {consoleSettings}.</>}>
            <div className="overflow-hidden rounded-md border border-zinc-200 text-sm">
              <div className="px-4 py-3 text-on-accent" style={{ backgroundColor: brand.color }}>{brand.header}</div>
              <div className="space-y-1 px-4 py-3 text-zinc-600">
                <p>{brand.contact || 'No company details yet.'}</p>
                <p className="text-xs">{brand.footer}</p>
              </div>
            </div>
          </Card>
          <Card
            title="Terms & Conditions (PDF)"
            description="The full terms. Customers can open it from their estimate link before signing, and each signed estimate records which version they were shown."
          >
            {termsPdf ? (
              <p className="text-sm">
                {can(ctx, CORE.filesRead) ? (
                  <a className="underline" href={`/console/${slug}/${mode}/files/${termsPdf.fileId}`} target="_blank" rel="noopener noreferrer">{termsPdf.filename}</a>
                ) : (
                  termsPdf.filename
                )}
                <span className="block text-xs text-zinc-500">{`Version ${termsPdf.version} · uploaded ${formatDateTime(termsPdf.uploadedAt)}`}</span>
              </p>
            ) : (
              <p className="text-sm text-amber-800">No PDF yet: customers see only the terms text below until one is uploaded.</p>
            )}
            {canWrite && can(ctx, CORE.filesWrite) ? (
              <div className="mt-3">
                <ActionForm action={termsPdfAction.bind(null, slug, mode)} submitLabel={termsPdf ? 'Upload a new version' : 'Upload'} submitVariant="secondary">
                  <Field label="PDF file" htmlFor="terms-pdf" help="Up to 10 MB. Earlier versions are kept.">
                    <input id="terms-pdf" name="file" type="file" accept="application/pdf,.pdf" required className="block text-sm" />
                  </Field>
                </ActionForm>
              </div>
            ) : null}
          </Card>
          <Card title="Terms, valuation and other email wording" flush>
            <ul className="divide-y divide-zinc-100">
              {data.templates
                .filter((t) => t.kind === 'terms' || (!data.rules.some((r) => r.templateKey === t.key) && !Object.values(TEMPLATE_KEYS).includes(t.key)))
                .map((t) => (
                  <li key={t.id}>
                    {canWrite ? (
                      <Disclosure summary={t.name}>
                        <ActionForm action={templateAction.bind(null, slug, mode, t.id)} submitLabel="Save" resetOnSuccess={false}>
                          {t.kind === 'email' ? <Field label="Subject" htmlFor={`tpl-s-${t.id}`}><input id={`tpl-s-${t.id}`} name="subject" defaultValue={t.subject} className={inputClass} /></Field> : <input type="hidden" name="subject" value="" />}
                          <Field label="Text" htmlFor={`tpl-b-${t.id}`}><textarea id={`tpl-b-${t.id}`} name="body" rows={6} defaultValue={t.body} className={areaClass} /></Field>
                        </ActionForm>
                      </Disclosure>
                    ) : (
                      <p className="px-4 py-2.5 text-sm">{t.name}</p>
                    )}
                  </li>
                ))}
            </ul>
          </Card>
          <p className="text-sm text-zinc-600">{`Deposit ${settings.depositPercent}% · service tax ${settings.serviceTaxPercent}% · ${settings.roundingMinutes}-minute billing · estimates expire after ${settings.estimateExpiryDays} days.`} Changed in {consoleSettings}.</p>
        </div>
      ) : null}

      {area === 'trucks' ? (
        can(ctx, CORE.schedulingRead) ? (
          <Card title="Trucks" description="Each booked move day takes one truck per truck needed. Staff can pick specific trucks on a work request; put the size in the name (16', 22' or 26') so a picked truck adds the right truck line to the quote.">
            <ul className="mb-3 space-y-1 text-sm">
              {data.trucks.map((t) => {
                const size = truckSizeOf(t.name);
                return (
                  <li key={t.id}>
                    {t.name}
                    <span className="ml-2 text-xs text-zinc-500">{size ? `quotes as "${size}' Truck Local"` : 'no size in the name: quotes as the default truck line'}</span>
                  </li>
                );
              })}
            </ul>
            {can(ctx, CORE.schedulingWrite) ? (
              <ActionForm action={addTruckAction.bind(null, slug, mode)} submitLabel="Add truck" submitVariant="secondary">
                <Field label="Name" htmlFor="truck-name"><input id="truck-name" name="name" placeholder="Truck 4 · 22'" className={inputClass} /></Field>
              </ActionForm>
            ) : null}
          </Card>
        ) : (
          <p className="text-sm text-zinc-600">You do not have access to trucks.</p>
        )
      ) : null}
    </>
  );
}
