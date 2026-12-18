'use server';

/**
 * Big Red Mailroom's server actions: what the app's forms and buttons call.
 *
 * Every action builds its context from the signed-in session; nothing the browser sends is
 * trusted. The checks (who may do what, every rule) are in the services.
 */
import { redirect } from 'next/navigation';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { photoFrom } from '../_shared/kit/photos';
import { checkTotals, importFile, importMessage, syncNow, uploadedText, type FileKind } from '../_shared/shop/sync';
import { answerMessage } from '../_shared/storefront/messages';
import { messageEntity } from './entities';
import { placeOf } from './board';
import { scanLabel, type DeskResult } from './services/desk';
import { addNote, correctPackage, moveDueDay, recordEarlier, settleExtra, updateDetails, type NoteSubject } from './services/packages';
import { checkIn, holdPackage, matchHeld } from './services/receive';
import { couldNotDeliver, deliver, finishRun, startRun } from './services/route';
import { shop } from './services/shopify';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx);
  });
}

/** The named fields of a form as plain text. */
const fields = (form: FormData, ...names: string[]) => Object.fromEntries(names.map((name) => [name, text(form, name)]));
const ticked = (form: FormData) => form.getAll('ids').map(String);

// ---- receiving -------------------------------------------------------------------------------------

export type ScanResult = ActionResult & { found?: DeskResult };

export async function scanAction(slug: string, mode: string, label: string): Promise<ScanResult> {
  let found: DeskResult | undefined;
  const result = await run(slug, mode, async (ctx) => {
    found = await scanLabel(ctx, String(label));
  });
  return { ...result, found };
}

export async function checkInAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const p = await checkIn(ctx, id, fields(form, 'actualSize', 'shelf', 'tracking'));
    return `${p.recipient ?? 'Package'} checked in for ${placeOf(p)}${p.shelf ? `, shelf ${p.shelf}` : ''}.${p.extraCents ? ` Bigger than paid for: ${formatMoney(p.extraCents)} owed.` : ''}`;
  });
}

export async function holdAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await holdPackage(ctx, fields(form, 'recipient', 'carrier', 'tracking', 'shelf', 'actualSize'));
    return 'Held. It finds its order by itself if one comes in with this number.';
  });
}

export async function matchHeldAction(slug: string, mode: string, heldId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const id = await matchHeld(ctx, heldId, text(form, 'expectedId'));
    redirect(`/console/${ctx.business.slug}/${ctx.environment}/app/packages/${id}`);
  });
}

// ---- the route -------------------------------------------------------------------------------------

export async function startRunAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const started = await startRun(ctx, ticked(form), text(form, 'runner'));
    // Straight to the list of doors: the next thing anyone does is walk to the first one.
    redirect(`/console/${ctx.business.slug}/${ctx.environment}/app/route/${started.id}`);
  });
}

export async function moveDueAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => moveDueDay(ctx, ticked(form), text(form, 'dueOn')));
}

export async function deliverAction(slug: string, mode: string, ids: string[], _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => deliver(ctx, ids, text(form, 'handover'), await photoFrom(form)));
}

export async function couldNotDeliverAction(slug: string, mode: string, ids: string[], _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => couldNotDeliver(ctx, ids, text(form, 'reason')));
}

export async function finishRunAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, (ctx) => finishRun(ctx, id));
}

// ---- packages --------------------------------------------------------------------------------------

export async function updateDetailsAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateDetails(ctx, id, fields(form, 'recipient', 'phone', 'email', 'building', 'room', 'carrier', 'tracking', 'shelf', 'seenAt'));
    return 'Saved.';
  });
}

export async function correctPackageAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await correctPackage(ctx, id, fields(form, 'status', 'deliveredOn', 'dueOn', 'actualSize', 'closedReason', 'seenAt'));
    return 'Saved.';
  });
}

export async function deliveredEarlierAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => recordEarlier(ctx, ticked(form), 'delivered', text(form, 'earlierDay')));
}

export async function neverCameAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => recordEarlier(ctx, ticked(form), 'never_came', ''));
}

export async function settleExtraAction(slug: string, mode: string, id: string, status: 'owed' | 'paid' | 'waived'): Promise<ActionResult> {
  return run(slug, mode, (ctx) => settleExtra(ctx, id, status));
}

export async function addNoteAction(slug: string, mode: string, subject: NoteSubject, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addNote(ctx, subject, text(form, 'body'));
    return 'Note added.';
  });
}

// ---- Shopify (read only) ---------------------------------------------------------------------------

export async function syncShopifyAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await syncNow(ctx, shop)));
}

export async function checkTotalsAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await checkTotals(ctx, shop)));
}

export async function importFileAction(slug: string, mode: string, kind: FileKind, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => importMessage(await importFile(ctx, shop, kind === 'customers_file' ? 'customers_file' : 'orders_file', await uploadedText(form))));
}

/** A question from the website has been answered. */
export async function answerMessageAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await answerMessage(ctx, messageEntity, id);
    return 'Marked as answered.';
  });
}
