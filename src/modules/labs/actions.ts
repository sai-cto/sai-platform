'use server';

/**
 * SAI Labs' server actions: what the app's forms and buttons call.
 *
 * Every action builds its context from the signed-in session; nothing the browser sends is
 * trusted. The checks (who may do what, every rule, the secret blocker) are in the services.
 */
import { redirect } from 'next/navigation';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { MONITOR_STATES, labelOf } from './rules';
import { addContact, addNote, createClient, removeContact, updateClient, updateContact, updateReadme } from './services/clients';
import { addAsset, addVaultRef, markRotated, removeAsset, updateAsset, updateVaultRef } from './services/estate';
import { addEngagement, addInvoice, draftRecurringInvoices, markSent, recordPayment, updateEngagement, voidInvoice } from './services/money';
import { addMonitor, addStandardMonitors, checkNow, removeMonitor, setMonitorEnabled, updateMonitor } from './services/monitors';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext, base: string) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx, `/console/${ctx.business.slug}/${ctx.environment}/app`);
  });
}

/** The named fields of a form as plain text (absent checkboxes stay absent). */
const fields = (form: FormData, ...names: string[]) => Object.fromEntries(names.filter((n) => form.has(n)).map((name) => [name, text(form, name)]));

const CLIENT = ['name', 'kind', 'status', 'owner', 'backup', 'website', 'startedOn', 'seenAt'];
const CONTACT = ['name', 'role', 'email', 'phone', 'isPrimary', 'isBilling', 'endsOn'];
const ENGAGEMENT = ['kind', 'name', 'status', 'startedOn', 'endsOn', 'renewsOn', 'oneTimeCents', 'recurringCents', 'interval', 'includedHours', 'hourlyRateCents', 'seenAt'];
const ASSET = ['kind', 'name', 'hostname', 'provider', 'accountOwner', 'url', 'vaultRefId', 'renewsOn', 'costCents', 'costInterval', 'owner', 'notes', 'seenAt'];
const VAULT = ['clientId', 'label', 'dashlaneItem', 'dashlaneCollection', 'heldBy', 'sharedWith', 'owner', 'rotateEveryDays', 'lastRotatedOn', 'seenAt'];
const MONITOR = ['kind', 'target', 'path', 'contains', 'recordType', 'values', 'dkimSelectors'];

// ---- clients --------------------------------------------------------------------------------------

export async function createClientAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  let to = '';
  const result = await run(slug, mode, async (ctx, base) => {
    const client = await createClient(ctx, fields(form, ...CLIENT));
    to = `${base}/clients/${client.id}`;
  });
  if (result.ok && to) redirect(to);
  return result;
}

export async function updateClientAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateClient(ctx, id, fields(form, ...CLIENT));
    return 'Saved.';
  });
}

export async function updateReadmeAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateReadme(ctx, id, fields(form, 'readme', 'seenAt'));
    return 'README saved.';
  });
}

export async function addNoteAction(slug: string, mode: string, clientId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addNote(ctx, clientId, fields(form, 'kind', 'body'));
    return 'Added to the timeline.';
  });
}

export async function addContactAction(slug: string, mode: string, clientId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addContact(ctx, clientId, fields(form, ...CONTACT));
    return 'Contact added.';
  });
}

export async function updateContactAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateContact(ctx, id, fields(form, ...CONTACT));
    return 'Contact saved.';
  });
}

export async function removeContactAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await removeContact(ctx, id);
    return 'Contact removed.';
  });
}

// ---- money ----------------------------------------------------------------------------------------

export async function addEngagementAction(slug: string, mode: string, clientId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addEngagement(ctx, clientId, fields(form, ...ENGAGEMENT));
    return 'Engagement added.';
  });
}

export async function updateEngagementAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateEngagement(ctx, id, fields(form, ...ENGAGEMENT));
    return 'Saved.';
  });
}

export async function addInvoiceAction(slug: string, mode: string, clientId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Draft ${(await addInvoice(ctx, clientId, fields(form, 'description', 'amountCents', 'externalRef'))).number} added.`);
}

export async function draftInvoicesAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const n = await draftRecurringInvoices(ctx);
    return n ? `${n} draft invoice${n === 1 ? '' : 's'} added.` : 'Every plan already has this month’s invoice.';
  });
}

export async function markSentAction(slug: string, mode: string, id: string, seenStatus: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await markSent(ctx, id, { externalRef: text(form, 'externalRef'), seenStatus });
    return 'Marked as sent.';
  });
}

export async function recordPaymentAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => recordPayment(ctx, id, fields(form, 'amountCents', 'paidOn')));
}

export async function voidInvoiceAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await voidInvoice(ctx, id);
    return 'Voided.';
  });
}

// ---- estate ---------------------------------------------------------------------------------------

export async function addAssetAction(slug: string, mode: string, clientId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  let to = '';
  const result = await run(slug, mode, async (ctx, base) => {
    const asset = await addAsset(ctx, clientId, fields(form, ...ASSET));
    to = `${base}/estate/${asset.id}`;
  });
  if (result.ok && to) redirect(to);
  return result;
}

export async function updateAssetAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateAsset(ctx, id, fields(form, ...ASSET));
    return 'Saved.';
  });
}

export async function removeAssetAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  let to = '';
  const result = await run(slug, mode, async (ctx, base) => {
    to = `${base}/clients/${await removeAsset(ctx, id)}`;
  });
  if (result.ok && to) redirect(to);
  return result;
}

export async function addVaultRefAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Added "${(await addVaultRef(ctx, fields(form, ...VAULT))).label}".`);
}

export async function updateVaultRefAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateVaultRef(ctx, id, fields(form, ...VAULT));
    return 'Saved.';
  });
}

export async function markRotatedAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await markRotated(ctx, id);
    return 'Marked as rotated today.';
  });
}

// ---- monitors -------------------------------------------------------------------------------------

export async function addMonitorAction(slug: string, mode: string, assetId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addMonitor(ctx, assetId, fields(form, ...MONITOR));
    return 'Monitor added. It runs within 15 minutes, or press Check now.';
  });
}

export async function updateMonitorAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateMonitor(ctx, id, fields(form, ...MONITOR));
    return 'Saved.';
  });
}

export async function standardMonitorsAction(slug: string, mode: string, assetId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const n = await addStandardMonitors(ctx, assetId);
    return `${n} check${n === 1 ? '' : 's'} added.`;
  });
}

export async function checkNowAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Checked: ${labelOf(MONITOR_STATES, await checkNow(ctx, id))}.`);
}

export async function setMonitorEnabledAction(slug: string, mode: string, id: string, enabled: boolean): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setMonitorEnabled(ctx, id, enabled);
    return (enabled ? 'Resumed.' : 'Paused.');
  });
}

export async function removeMonitorAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  let to = '';
  const result = await run(slug, mode, async (ctx, base) => {
    to = `${base}/estate/${await removeMonitor(ctx, id)}`;
  });
  if (result.ok && to) redirect(to);
  return result;
}
