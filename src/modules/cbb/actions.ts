'use server';

/**
 * Cornell Bigger Beds' server actions: what the app's forms and buttons call.
 *
 * Every action builds its context from the signed-in session; nothing the browser sends is
 * trusted. The checks (who may do what, every rule) are in the services.
 */
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { photoFrom } from '../_shared/kit/photos';
import { checkTotals, importFile, importMessage, syncNow, uploadedText, type FileKind } from '../_shared/shop/sync';
import { answerMessage } from '../_shared/storefront/messages';
import { messageEntity } from './entities';
import { addCharge, settleCharge } from './services/charges';
import { addNote, correctRental, setTermDates, updatePlace, type NoteSubject } from './services/rentals';
import { shop } from './services/shopify';
import { addItem, setBedCount, setItemCount, settleCondition } from './services/stock';
import { cancelVisit, completeVisit, missVisit, recordEarlier, scheduleVisits } from './services/visits';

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

// ---- the schedule ----------------------------------------------------------------------------------

export async function scheduleAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => scheduleVisits(ctx, ticked(form), fields(form, 'day', 'windowStart', 'windowEnd', 'crew')));
}

export async function scheduleOneAction(slug: string, mode: string, rentalId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => scheduleVisits(ctx, [rentalId], fields(form, 'day', 'windowStart', 'windowEnd', 'crew')));
}

export async function cancelVisitAction(slug: string, mode: string, visitId: string): Promise<ActionResult> {
  return run(slug, mode, (ctx) => cancelVisit(ctx, visitId));
}

export async function completeVisitAction(slug: string, mode: string, visitId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await completeVisit(ctx, visitId, { condition: text(form, 'condition'), note: text(form, 'note'), photo: await photoFrom(form) });
  });
}

export async function missVisitAction(slug: string, mode: string, visitId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await missVisit(ctx, visitId, text(form, 'reason'), await photoFrom(form))));
}

export async function deliveredEarlierAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => recordEarlier(ctx, ticked(form), 'delivered', text(form, 'earlierDay')));
}

export async function returnedEarlierAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => recordEarlier(ctx, ticked(form), 'returned', text(form, 'earlierDay')));
}

// ---- rentals ---------------------------------------------------------------------------------------

export async function updatePlaceAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => updatePlace(ctx, id, fields(form, 'studentName', 'phone', 'email', 'building', 'room', 'placeNotes', 'wholeOrder', 'seenAt')));
}

export async function correctRentalAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await correctRental(ctx, id, fields(form, 'stage', 'deliveredOn', 'returnedOn', 'condition', 'cancelReason', 'seenAt'));
    return 'Saved.';
  });
}

export async function addNoteAction(slug: string, mode: string, subject: NoteSubject, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addNote(ctx, subject, text(form, 'body'));
    return 'Note added.';
  });
}

export async function termDatesAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setTermDates(ctx, id, fields(form, 'deliverFrom', 'deliverBy', 'pickupFrom', 'pickupBy'));
    return 'Dates saved.';
  });
}

// ---- inventory -------------------------------------------------------------------------------------

export async function bedCountAction(slug: string, mode: string, size: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setBedCount(ctx, size, fields(form, 'owned', 'reason'));
    return 'Count saved.';
  });
}

export async function addItemAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addItem(ctx, fields(form, 'name', 'owned'));
    return 'Item added.';
  });
}

export async function itemCountAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setItemCount(ctx, id, fields(form, 'owned', 'reason'));
    return 'Count saved.';
  });
}

export async function settleConditionAction(slug: string, mode: string, rentalId: string, outcome: 'back_in_use' | 'written_off'): Promise<ActionResult> {
  return run(slug, mode, (ctx) => settleCondition(ctx, rentalId, outcome));
}

// ---- money -----------------------------------------------------------------------------------------

export async function addChargeAction(slug: string, mode: string, rentalId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addCharge(ctx, rentalId, fields(form, 'kind', 'amount', 'note'));
    return 'Charge written down.';
  });
}

export async function settleChargeAction(slug: string, mode: string, id: string, status: 'owed' | 'paid' | 'waived'): Promise<ActionResult> {
  return run(slug, mode, (ctx) => settleCharge(ctx, id, status));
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
