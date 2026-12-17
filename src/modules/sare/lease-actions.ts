'use server';

/**
 * What the lease tools and the AppFolio switch call. As in actions.ts: the context comes from the
 * signed-in session, and the services check who may do what.
 */
import { redirect } from 'next/navigation';
import { ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { formatDay } from '@/ui/format';
import { isMonth, monthLabel } from './billing-rules';
import { addPerson, makeRentHolder, removePerson, type PersonInput } from './services/lease-people';
import { addLease, cancelLease, giveNotice, moveIn, moveOut, renewLease, updateTerms, withdrawNotice, type TermsInput } from './services/lease-tools';
import { settleLatePayment, switchAllLeases, switchBack, switchLease } from './services/switchover';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext, base: string) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx, `/console/${ctx.business.slug}/${ctx.environment}/app`);
  });
}

/** The box that says AppFolio will not charge the month: without it both would. */
function switchMonth(form: FormData): string {
  if (form.get('sure') !== 'on') throw new ValidationError('Turn off AppFolio’s rent for that month first, then tick the box.');
  const month = text(form, 'month');
  if (!isMonth(month)) throw new ValidationError('Choose the first month the console bills, like 2027-01.');
  return month;
}

export async function switchLeaseAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const month = switchMonth(form);
    await switchLease(ctx, leaseId, month);
    return `Switched. The console bills it from ${monthLabel(month)}.`;
  });
}

export async function switchAllLeasesAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const month = switchMonth(form);
    const { switched, left } = await switchAllLeases(ctx, month);
    const rest = left.length ? ` ${left.length} stayed in AppFolio, which has already charged them for ${monthLabel(month)} or later: ${left.join(', ')}.` : '';
    return `${switched} switched to the console from ${monthLabel(month)}.${rest}`;
  });
}

export async function switchBackAction(slug: string, mode: string, leaseId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await switchBack(ctx, leaseId);
    return 'AppFolio runs it again.';
  });
}

export async function settleLatePaymentAction(slug: string, mode: string, entryId: string, paysHere: boolean): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await settleLatePayment(ctx, entryId, paysHere === true);
    return 'Saved.';
  });
}

const termsFrom = (form: FormData): TermsInput => ({ startDate: text(form, 'startDate'), endDate: text(form, 'endDate'), rent: text(form, 'rent'), deposit: text(form, 'deposit'), signing: text(form, 'signing'), notes: text(form, 'notes') });
const personFrom = (form: FormData): PersonInput => ({ firstName: text(form, 'firstName'), lastName: text(form, 'lastName'), email: text(form, 'email'), phone: text(form, 'phone') });
const SHARES_CLEARED = ' The rent shares were cleared: set them again if each roommate pays their own part.';

export async function addLeaseAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    const lease = await addLease(ctx, { ...termsFrom(form), unitId: text(form, 'unitId'), person: personFrom(form), applicationId: text(form, 'applicationId') || undefined });
    redirect(`${base}/leases/${lease.id}`);
  });
}

export async function renewLeaseAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    const lease = await renewLease(ctx, leaseId, { ...termsFrom(form), partyIds: form.getAll('partyId').map(String) });
    redirect(`${base}/leases/${lease.id}`);
  });
}

export async function updateTermsAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Saved.${(await updateTerms(ctx, leaseId, termsFrom(form))).sharesCleared ? SHARES_CLEARED : ''}`);
}

export async function moveInAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await moveIn(ctx, leaseId, text(form, 'day'));
    return 'Moved in.';
  });
}

export async function giveNoticeAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const { endDate } = await giveNotice(ctx, leaseId, { moveOut: text(form, 'day'), endsLease: form.get('endsLease') === 'on' });
    return `Notice saved. The lease and its rent end on ${formatDay(endDate)}.`;
  });
}

export async function withdrawNoticeAction(slug: string, mode: string, leaseId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const { endDate } = await withdrawNotice(ctx, leaseId);
    return endDate ? `They are staying. The lease ends on ${formatDay(endDate)}.` : 'They are staying, month to month.';
  });
}

export async function moveOutAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const { over, endDate } = await moveOut(ctx, leaseId, { day: text(form, 'day'), endsLease: form.get('endsLease') === 'on' });
    return over ? 'Moved out. The lease is closed.' : `Moved out. Rent goes on until the lease ends on ${formatDay(endDate)}.`;
  });
}

export async function cancelLeaseAction(slug: string, mode: string, leaseId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    await cancelLease(ctx, leaseId);
    redirect(`${base}/leases`);
  });
}

export async function addPersonAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => `Added.${(await addPerson(ctx, leaseId, { ...personFrom(form), role: text(form, 'role'), cosignsForId: text(form, 'cosignsForId') })).sharesCleared ? SHARES_CLEARED : ''}`);
}

export async function removePersonAction(slug: string, mode: string, leaseId: string, partyId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const { cosigners, sharesCleared } = await removePerson(ctx, leaseId, partyId);
    return `Taken off the lease${cosigners ? ', with their co-signer' : ''}.${sharesCleared ? SHARES_CLEARED : ''}`;
  });
}

export async function makeRentHolderAction(slug: string, mode: string, leaseId: string, partyId: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await makeRentHolder(ctx, leaseId, partyId);
    return 'Saved.';
  });
}
