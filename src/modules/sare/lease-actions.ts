'use server';

/**
 * What the lease tools and the AppFolio switch call. As in actions.ts: the context comes from the
 * signed-in session, and the services check who may do what.
 */
import { ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { isMonth, monthLabel } from './billing-rules';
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
