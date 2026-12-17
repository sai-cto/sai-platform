/**
 * The fields of SAI Labs' forms, shared by the "add" and "edit" dialogs. Each form posts to a
 * server action bound to the record; the service checks everything again.
 */
import type { ReactNode } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Field, inputClass } from '@/ui/layout';
import { ACCOUNT_OWNERS, ASSET_KINDS, CLIENT_KINDS, CLIENT_STATUSES, DNS_TYPES, ENGAGEMENT_KINDS, ENGAGEMENT_STATUSES, HELD_BY, INTERVALS, MONITOR_KINDS } from '../rules';
import type { labsAssets, labsClients, labsContacts, labsEngagements, labsMonitors, labsVaultRefs } from '../schema';
import { NoSecretsHint, PersonField, SeenAt, Select, TextArea, dollars } from './parts';

type FormAction = (previous: ActionResult | null, form: FormData) => Promise<ActionResult>;
type Opt = { value: string; label: string };

const Grid = ({ children }: { children: ReactNode }) => <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
const Wide = ({ children }: { children: ReactNode }) => <div className="sm:col-span-2">{children}</div>;

function Input({ id, name, label, defaultValue, type = 'text', placeholder, help, required, mono }: { id: string; name: string; label: string; defaultValue?: string | number | null; type?: string; placeholder?: string; help?: ReactNode; required?: boolean; mono?: boolean }) {
  return (
    <Field label={label} htmlFor={id} help={help}>
      <input id={id} name={name} type={type} defaultValue={defaultValue ?? ''} placeholder={placeholder} required={required} autoComplete="off" spellCheck={mono ? false : undefined} className={`${inputClass}${mono ? ' font-mono' : ''}`} />
    </Field>
  );
}

function Choice({ id, name, label, options, defaultValue, blank }: { id: string; name: string; label: string; options: Opt[]; defaultValue?: string | null; blank?: string }) {
  return (
    <Field label={label} htmlFor={id}>
      <Select id={id} name={name} defaultValue={defaultValue ?? ''}>
        {blank !== undefined ? <option value="">{blank}</option> : null}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    </Field>
  );
}

function Check({ id, name, label, defaultChecked }: { id: string; name: string; label: string; defaultChecked?: boolean }) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm text-zinc-800">
      <input id={id} name={name} type="checkbox" defaultChecked={defaultChecked} className="size-4" />
      {label}
    </label>
  );
}

const opts = (list: readonly { key: string; label: string }[]): Opt[] => list.map((c) => ({ value: c.key, label: c.label }));

// ---- clients --------------------------------------------------------------------------------------

export function ClientForm({ action, row, team, submitLabel }: { action: FormAction; row?: typeof labsClients.$inferSelect; team: string[]; submitLabel: string }) {
  const p = row ? 'edit-client' : 'new-client';
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!row}>
      {row ? <SeenAt row={row} /> : null}
      <Grid>
        <Wide><Input id={`${p}-name`} name="name" label="Name" defaultValue={row?.name} required /></Wide>
        <Choice id={`${p}-kind`} name="kind" label="Kind" options={opts(CLIENT_KINDS)} defaultValue={row?.kind ?? 'business'} />
        <Choice id={`${p}-status`} name="status" label="Status" options={opts(CLIENT_STATUSES)} defaultValue={row?.status ?? 'prospect'} />
        <PersonField id={`${p}-owner`} name="owner" label="Owner" team={team} current={row?.owner ?? null} help="Answers for this client." />
        <PersonField id={`${p}-backup`} name="backup" label="Backup" team={team} current={row?.backup ?? null} help="Covers when the owner is away or graduates." />
        <Input id={`${p}-website`} name="website" label="Website" type="url" defaultValue={row?.website} placeholder="https://" />
        <Input id={`${p}-started`} name="startedOn" label="Client since" type="date" defaultValue={row?.startedOn} />
      </Grid>
    </ActionForm>
  );
}

export function ContactForm({ action, row, idPrefix, submitLabel }: { action: FormAction; row?: typeof labsContacts.$inferSelect; idPrefix: string; submitLabel: string }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!row}>
      <Grid>
        <Input id={`${idPrefix}-name`} name="name" label="Name" defaultValue={row?.name} required />
        <Input id={`${idPrefix}-role`} name="role" label="Role" defaultValue={row?.role} placeholder="Owner, President, Treasurer…" />
        <Input id={`${idPrefix}-email`} name="email" label="Email" type="email" defaultValue={row?.email} />
        <Input id={`${idPrefix}-phone`} name="phone" label="Phone" type="tel" defaultValue={row?.phone} />
        <Input id={`${idPrefix}-ends`} name="endsOn" label="Term ends" type="date" defaultValue={row?.endsOn} help="Student org officers: when they hand over." />
        <div className="flex flex-col justify-end gap-1">
          <Check id={`${idPrefix}-primary`} name="isPrimary" label="Main contact" defaultChecked={row?.isPrimary} />
          <Check id={`${idPrefix}-billing`} name="isBilling" label="Gets the invoices" defaultChecked={row?.isBilling} />
        </div>
      </Grid>
    </ActionForm>
  );
}

// ---- money ----------------------------------------------------------------------------------------

export function EngagementForm({ action, row, idPrefix, submitLabel }: { action: FormAction; row?: typeof labsEngagements.$inferSelect; idPrefix: string; submitLabel: string }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!row}>
      {row ? <SeenAt row={row} /> : null}
      <Grid>
        <Choice id={`${idPrefix}-kind`} name="kind" label="What they buy" options={ENGAGEMENT_KINDS.map((k) => ({ value: k.key, label: k.label }))} defaultValue={row?.kind ?? 'care_plan'} />
        <Choice id={`${idPrefix}-status`} name="status" label="Status" options={opts(ENGAGEMENT_STATUSES)} defaultValue={row?.status ?? 'active'} />
        <Wide><Input id={`${idPrefix}-name`} name="name" label="Name" defaultValue={row?.name} placeholder="Care plan (Standard), Org setup package…" required /></Wide>
        <Input id={`${idPrefix}-one`} name="oneTimeCents" label="One-time price ($)" defaultValue={dollars(row?.oneTimeCents)} help="Build fee or package price." />
        <Input id={`${idPrefix}-rec`} name="recurringCents" label="Recurring price ($)" defaultValue={dollars(row?.recurringCents)} help="Care plans, retainers, licences." />
        <Choice id={`${idPrefix}-interval`} name="interval" label="Billed" options={opts(INTERVALS)} defaultValue={row?.interval} blank="Not recurring" />
        <Input id={`${idPrefix}-renews`} name="renewsOn" label="Renews on" type="date" defaultValue={row?.renewsOn} help="Yearly plans are invoiced in this month." />
        <Input id={`${idPrefix}-hours`} name="includedHours" label="Hours included per month" defaultValue={row?.includedHours} />
        <Input id={`${idPrefix}-rate`} name="hourlyRateCents" label="Hourly rate ($)" defaultValue={dollars(row?.hourlyRateCents)} />
        <Input id={`${idPrefix}-start`} name="startedOn" label="Starts" type="date" defaultValue={row?.startedOn} />
        <Input id={`${idPrefix}-end`} name="endsOn" label="Ends" type="date" defaultValue={row?.endsOn} />
      </Grid>
    </ActionForm>
  );
}

export function InvoiceForm({ action }: { action: FormAction }) {
  return (
    <ActionForm action={action} submitLabel="Add draft invoice">
      <Grid>
        <Wide><Input id="inv-desc" name="description" label="For" placeholder="Site build: final payment" required /></Wide>
        <Input id="inv-amount" name="amountCents" label="Amount ($)" required />
        <Input id="inv-ref" name="externalRef" label="Where the invoice is" placeholder="e.g. invoice number in the accounting tool" />
      </Grid>
    </ActionForm>
  );
}

// ---- estate ---------------------------------------------------------------------------------------

export function AssetForm({ action, row, vault, team, providers, idPrefix, submitLabel }: { action: FormAction; row?: typeof labsAssets.$inferSelect; vault: { id: string; label: string; dashlaneItem: string }[]; team: string[]; providers: string[]; idPrefix: string; submitLabel: string }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!row}>
      {row ? <SeenAt row={row} /> : null}
      <Grid>
        <Choice id={`${idPrefix}-kind`} name="kind" label="Kind" options={opts(ASSET_KINDS)} defaultValue={row?.kind ?? 'site'} />
        <Input id={`${idPrefix}-name`} name="name" label="Name" defaultValue={row?.name} placeholder="example.com, Marketing site, org/website" required mono />
        <Input id={`${idPrefix}-host`} name="hostname" label="Hostname" defaultValue={row?.hostname} placeholder="www.example.com" help="What it answers on. Needed for websites and apps." mono />
        <Field label="Provider" htmlFor={`${idPrefix}-provider`}>
          <input id={`${idPrefix}-provider`} name="provider" list={`${idPrefix}-providers`} defaultValue={row?.provider ?? ''} maxLength={80} autoComplete="off" placeholder="Vercel, Cloudflare, Google Workspace…" className={inputClass} />
          <datalist id={`${idPrefix}-providers`}>{providers.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
        <Choice id={`${idPrefix}-owner-kind`} name="accountOwner" label="Whose account" options={opts(ACCOUNT_OWNERS)} defaultValue={row?.accountOwner ?? 'client'} />
        <Choice id={`${idPrefix}-vault`} name="vaultRefId" label="Login (Dashlane reference)" options={vault.map((v) => ({ value: v.id, label: `${v.label} — ${v.dashlaneItem}` }))} defaultValue={row?.vaultRefId} blank="None yet" />
        <Wide><Input id={`${idPrefix}-url`} name="url" label="Dashboard or repo link" type="url" defaultValue={row?.url} placeholder="https://" help="A plain link. Never one with a token or login in it." /></Wide>
        <Input id={`${idPrefix}-renews`} name="renewsOn" label="Renews on" type="date" defaultValue={row?.renewsOn} />
        <PersonField id={`${idPrefix}-person`} name="owner" label="Team owner" team={team} current={row?.owner ?? null} />
        <Input id={`${idPrefix}-cost`} name="costCents" label="What it costs us ($)" defaultValue={dollars(row?.costCents)} help="Only when the account is ours." />
        <Choice id={`${idPrefix}-cost-int`} name="costInterval" label="Cost is" options={opts(INTERVALS)} defaultValue={row?.costInterval} blank="—" />
        <Wide>
          <Field label="Notes" htmlFor={`${idPrefix}-notes`}>
            <TextArea id={`${idPrefix}-notes`} name="notes" defaultValue={row?.notes} maxLength={4000} />
          </Field>
        </Wide>
      </Grid>
      <div className="mt-3"><NoSecretsHint /></div>
    </ActionForm>
  );
}

export function VaultForm({ action, row, clients, team, idPrefix, submitLabel, fixedClientId }: { action: FormAction; row?: typeof labsVaultRefs.$inferSelect; clients: { id: string; name: string }[]; team: string[]; idPrefix: string; submitLabel: string; fixedClientId?: string }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!row}>
      {row ? <SeenAt row={row} /> : null}
      <Grid>
        {fixedClientId ? <input type="hidden" name="clientId" value={fixedClientId} /> : <Choice id={`${idPrefix}-client`} name="clientId" label="Client" options={clients.map((c) => ({ value: c.id, label: c.name }))} defaultValue={row?.clientId} blank="SAI’s own account" />}
        <Input id={`${idPrefix}-label`} name="label" label="What it opens" defaultValue={row?.label} placeholder="Vercel team (owner)" required />
        <Input id={`${idPrefix}-item`} name="dashlaneItem" label="Dashlane item name" defaultValue={row?.dashlaneItem} placeholder="Exactly as it appears in Dashlane" required mono />
        <Input id={`${idPrefix}-coll`} name="dashlaneCollection" label="Dashlane collection" defaultValue={row?.dashlaneCollection} placeholder="Labs – Clients" />
        <Choice id={`${idPrefix}-held`} name="heldBy" label="Who holds it" options={opts(HELD_BY)} defaultValue={row?.heldBy ?? 'sai'} />
        <PersonField id={`${idPrefix}-owner`} name="owner" label="Owner on the team" team={team} current={row?.owner ?? null} />
        <Wide><Input id={`${idPrefix}-shared`} name="sharedWith" label="Shared with in Dashlane" defaultValue={row?.sharedWith} placeholder="Names, so it can be unshared when someone leaves" /></Wide>
        <Input id={`${idPrefix}-rotate`} name="rotateEveryDays" label="Rotate every (days)" defaultValue={row?.rotateEveryDays} placeholder="e.g. 180" />
        <Input id={`${idPrefix}-rotated`} name="lastRotatedOn" label="Last rotated" type="date" defaultValue={row?.lastRotatedOn} />
      </Grid>
      <div className="mt-3"><NoSecretsHint /></div>
    </ActionForm>
  );
}

export function MonitorForm({ action, row, defaultTarget, idPrefix, submitLabel }: { action: FormAction; row?: typeof labsMonitors.$inferSelect; defaultTarget?: string | null; idPrefix: string; submitLabel: string }) {
  const c = row?.config ?? {};
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!row}>
      <Grid>
        {row ? <input type="hidden" name="kind" value={row.kind} /> : <Choice id={`${idPrefix}-kind`} name="kind" label="Check" options={MONITOR_KINDS.map((k) => ({ value: k.key, label: k.label }))} defaultValue="http" />}
        <Input id={`${idPrefix}-target`} name="target" label="Hostname (or https address)" defaultValue={row?.target ?? defaultTarget} required mono />
        <Input id={`${idPrefix}-path`} name="path" label="Site: path" defaultValue={c.path} placeholder="/" mono />
        <Input id={`${idPrefix}-contains`} name="contains" label="Site: page must contain" defaultValue={c.contains} />
        <Choice id={`${idPrefix}-type`} name="recordType" label="DNS: record type" options={DNS_TYPES.map((t) => ({ value: t, label: t }))} defaultValue={c.recordType ?? 'A'} />
        <Input id={`${idPrefix}-dkim`} name="dkimSelectors" label="Email: DKIM selectors" defaultValue={c.dkimSelectors?.join(', ')} placeholder="google, selector1" mono />
        <Wide>
          <Field label="DNS: expected values, one per line" htmlFor={`${idPrefix}-values`} help="Leave empty to only check the record exists.">
            <TextArea id={`${idPrefix}-values`} name="values" rows={3} defaultValue={c.values?.join('\n')} />
          </Field>
        </Wide>
      </Grid>
      <ul className="mt-3 space-y-1 text-xs text-zinc-600">{MONITOR_KINDS.map((k) => <li key={k.key}><strong className="font-medium text-zinc-800">{k.label}:</strong> {k.help}</li>)}</ul>
    </ActionForm>
  );
}
