'use server';

/**
 * The Cornellian's server actions: what the app's forms and buttons call.
 *
 * Every action builds its context from the signed-in session; nothing the browser sends is
 * trusted. The checks (who may do what, every rule) are in the services.
 */
import { redirect } from 'next/navigation';
import { ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { addAd, advanceAd, markAdvertiserContacted, updateAd } from './services/ads';
import { addDeadline, setDeadlineDone } from './services/calendar';
import { advanceDedication, markBuyerContacted, matchByHand, placeDedication, takeDedication, unmatchResponse, updateDedication } from './services/dedications';
import { importText, type FileKind, type ImportResult } from './services/imports';
import { addNote, type NoteSubject } from './services/notes';
import { addPages, addSection, addStarterSections, advancePage, removePage, removeSection, updatePage, updateSection } from './services/production';
import { syncShopifyNow } from './services/shopify';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext, base: string) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx, `/console/${ctx.business.slug}/${ctx.environment}/app`);
  });
}

/** The named fields of a form as plain text. */
const fields = (form: FormData, ...names: string[]) => Object.fromEntries(names.map((name) => [name, text(form, name)]));

// ---- dedications -----------------------------------------------------------------------------------

export async function advanceDedicationAction(slug: string, mode: string, id: string, from: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Now: ${await advanceDedication(ctx, id, from)}.`);
}

export async function takeDedicationAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await takeDedication(ctx, id)));
}

export async function buyerContactedAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await markBuyerContacted(ctx, id)));
}

export async function updateDedicationAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateDedication(ctx, id, fields(form, 'stage', 'assignee', 'dueOn', 'placedPage', 'seenAt'));
    return 'Saved.';
  });
}

export async function placeDedicationAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await placeDedication(ctx, id, text(form, 'placedPage'))));
}

export async function matchResponseAction(slug: string, mode: string, responseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await matchByHand(ctx, responseId, text(form, 'dedicationId'));
    return 'Matched.';
  });
}

export async function unmatchResponseAction(slug: string, mode: string, responseId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => unmatchResponse(ctx, responseId));
}

// ---- ads -------------------------------------------------------------------------------------------

export async function addAdAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    const ad = await addAd(ctx, fields(form, 'orderNumber', 'advertiser', 'buyerName', 'buyerEmail', 'packageName', 'paidOn'));
    redirect(`${base}/ads/${ad.id}`);
  });
}

export async function advanceAdAction(slug: string, mode: string, id: string, from: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Now: ${await advanceAd(ctx, id, from)}.`);
}

export async function advertiserContactedAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await markAdvertiserContacted(ctx, id)));
}

export async function updateAdAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateAd(ctx, id, fields(form, 'stage', 'advertiser', 'assignee', 'dueOn', 'fileLink', 'placedPage', 'seenAt'));
    return 'Saved.';
  });
}

// ---- production ------------------------------------------------------------------------------------

export async function addSectionAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addSection(ctx, fields(form, 'name', 'editor', 'dueOn'));
    return 'Section added.';
  });
}

export async function starterSectionsAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await addStarterSections(ctx)));
}

export async function updateSectionAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateSection(ctx, id, fields(form, 'name', 'editor', 'dueOn'));
    return 'Saved.';
  });
}

export async function removeSectionAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => removeSection(ctx, id));
}

export async function addPagesAction(slug: string, mode: string, sectionId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const added = await addPages(ctx, sectionId, text(form, 'pages'));
    return `${added} page${added === 1 ? '' : 's'} added.`;
  });
}

export async function updatePageAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updatePage(ctx, id, fields(form, 'title', 'sectionId', 'pageNumber', 'status', 'assignee', 'dueOn', 'photosNeeded', 'photosReceived', 'contentNeeded', 'seenAt'));
    return 'Saved.';
  });
}

export async function advancePageAction(slug: string, mode: string, id: string, from: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Now: ${await advancePage(ctx, id, from)}.`);
}

export async function removePageAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    await removePage(ctx, id);
    redirect(`${base}/production`);
  });
}

// ---- deadlines and notes ---------------------------------------------------------------------------

export async function addDeadlineAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addDeadline(ctx, fields(form, 'title', 'dueOn', 'area', 'assignee'));
    return 'Deadline added.';
  });
}

export async function deadlineDoneAction(slug: string, mode: string, id: string, done: boolean): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await setDeadlineDone(ctx, id, done)));
}

export async function addNoteAction(slug: string, mode: string, subject: NoteSubject, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addNote(ctx, subject, text(form, 'body'));
    return 'Note added.';
  });
}

// ---- bringing data in ------------------------------------------------------------------------------

const FILE_KINDS: FileKind[] = ['sheet', 'form', 'orders'];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function importMessage(r: ImportResult): string {
  const parts = [`Read ${plural(r.rowsRead, 'row')}: ${r.created} new, ${r.updated} changed, ${r.unchanged} already up to date.`];
  if (r.matched) parts.push(`${plural(r.matched, 'form answer')} matched to ${r.matched === 1 ? 'its order' : 'their orders'}.`);
  if (r.problems.length) parts.push(`${plural(r.problems.length, 'row')} to check, listed under Last updates.`);
  return parts.join(' ');
}

export async function importAction(slug: string, mode: string, kind: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    if (!FILE_KINDS.includes(kind as FileKind)) throw new ValidationError('Choose what to bring in.');
    const file = form.get('file');
    const upload = file instanceof File && file.size > 0 ? file : null;
    if (upload && upload.size > MAX_FILE_BYTES) throw new ValidationError('That file is larger than 10 MB.');
    const content = upload ? await upload.text() : text(form, 'pasted');
    if (!content) throw new ValidationError('Choose the file, or paste the rows.');
    return importMessage(await importText(ctx, kind as FileKind, content));
  });
}

export async function syncShopifyAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => void (await syncShopifyNow(ctx)));
}
