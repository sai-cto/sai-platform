'use server';

/**
 * Real Estate server actions: what the staff app's forms and buttons call.
 *
 * Every action builds its context from the signed-in session; nothing the browser sends is
 * trusted. The checks (who may do what, every rule) are in the services.
 */
import { redirect } from 'next/navigation';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { setApplicationStatus } from './services/leasing';
import { createWorkOrder, updateWorkOrder } from './services/maintenance';
import { addDeduction, removeDeduction } from './services/turnover';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext, base: string) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx, `/console/${ctx.business.slug}/${ctx.environment}/app`);
  });
}

export async function createWorkOrderAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    const order = await createWorkOrder(ctx, { unitId: text(form, 'unitId'), description: text(form, 'description'), priority: text(form, 'priority') || 'normal', type: text(form, 'type') || 'resident', requestedBy: text(form, 'requestedBy') });
    redirect(`${base}/maintenance/${order.id}`);
  });
}

export async function updateWorkOrderAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateWorkOrder(ctx, id, { status: text(form, 'status'), assignee: text(form, 'assignee'), vendorId: text(form, 'vendorId'), scheduledOn: text(form, 'scheduledOn'), statusNotes: text(form, 'statusNotes') });
    return 'Saved.';
  });
}

export async function setApplicationStatusAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setApplicationStatus(ctx, id, text(form, 'status'));
    return 'Saved.';
  });
}

export async function addDeductionAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await addDeduction(ctx, leaseId, { description: text(form, 'description'), amount: text(form, 'amount') });
    return 'Deduction recorded.';
  });
}

export async function removeDeductionAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await removeDeduction(ctx, id);
    return 'Deduction removed.';
  });
}
