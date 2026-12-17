'use server';

/**
 * What the office's resident portal pages call. As in ../actions.ts: the context comes from the
 * signed-in session, and the services check who may do what.
 */
import { redirect } from 'next/navigation';
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { ValidationError } from '@/core/errors';
import { resetSandbox } from '@/core/sandbox/sandbox';
import { act, text } from '@/server/actions';
import { parseMode, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { P } from '../permissions';
import { getWorkOrder } from '../services/maintenance';
import { publishAnnouncement, withdrawAnnouncement } from './announcements';
import { shareDocument, withdrawDocument } from './documents';
import { replyAsOffice, setConversationStatus, writeAboutOrder, writeToResident } from './messages';
import { createOpenLink } from './auth';
import { portalUrl } from './config';
import { sendTestEmail } from './mail';
import { setPortalAccess } from './office-accounts';
import { setRentShares, updateContact } from './office-people';
import { pretendBankAnswer, recordReceivedPayment, refundPayment, reverseReceivedPayment } from './office-payments';
import { parseDollars } from './payments';
import { markSeen, pretendPayout, syncPayouts, unmarkSeen } from './payouts';
import { offerRenewal, withdrawOffer } from './renewals';
import { documentFrom } from './uploads';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext, base: string) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx, `/console/${ctx.business.slug}/${ctx.environment}/app`);
  });
}

export async function refundPaymentAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => refundPayment(ctx, id, { amount: text(form, 'amount'), reason: text(form, 'reason') }));
}

export async function sendTestEmailAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, (ctx) => sendTestEmail(ctx));
}

export async function checkPayoutsAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const changed = await syncPayouts(ctx);
    return changed ? `${changed} new or changed.` : 'Nothing new.';
  });
}

export async function markPayoutSeenAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => markSeen(ctx, id, { day: text(form, 'day'), amount: text(form, 'amount') }));
}

export async function unmarkPayoutSeenAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, (ctx) => unmarkSeen(ctx, id));
}

export async function pretendPayoutAction(slug: string, mode: string): Promise<ActionResult> {
  return run(slug, mode, (ctx) => pretendPayout(ctx));
}

export async function pretendBankAnswerAction(slug: string, mode: string, id: string, answer: 'clear' | 'return'): Promise<ActionResult> {
  return run(slug, mode, (ctx) => pretendBankAnswer(ctx, id, answer === 'clear' ? 'clear' : 'return'));
}

export async function recordReceivedPaymentAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, (ctx) => recordReceivedPayment(ctx, leaseId, { personId: text(form, 'personId'), amount: text(form, 'amount'), type: text(form, 'type'), reference: text(form, 'reference'), day: text(form, 'day') }));
}

export async function reverseReceivedPaymentAction(slug: string, mode: string, entryId: string): Promise<ActionResult> {
  return run(slug, mode, (ctx) => reverseReceivedPayment(ctx, entryId));
}

export async function replyAsOfficeAction(slug: string, mode: string, id: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await replyAsOffice(ctx, id, text(form, 'body'));
    return 'Sent.';
  });
}

export async function writeAboutOrderAction(slug: string, mode: string, orderId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const { order } = await withScope(ctx, P.maintenanceRead, (s) => getWorkOrder(s, orderId));
    await writeAboutOrder(ctx, order, text(form, 'body'));
    return 'Sent.';
  });
}

export async function writeToResidentAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx, base) => {
    redirect(`${base}/portal/messages/${await writeToResident(ctx, { personId: text(form, 'personId'), subject: text(form, 'subject'), body: text(form, 'body') })}`);
  });
}

export async function setConversationStatusAction(slug: string, mode: string, id: string, status: 'open' | 'closed'): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setConversationStatus(ctx, id, status === 'closed' ? 'closed' : 'open');
    return status === 'closed' ? 'Closed.' : 'Open again.';
  });
}

export async function publishAnnouncementAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const { people } = await publishAnnouncement(ctx, { title: text(form, 'title'), body: text(form, 'body'), kind: text(form, 'kind'), propertyId: text(form, 'propertyId'), showUntil: text(form, 'showUntil'), email: form.get('email') === 'on' });
    return `Published to ${people} ${people === 1 ? 'resident' : 'residents'}.`;
  });
}

export async function withdrawAnnouncementAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await withdrawAnnouncement(ctx, id);
    return 'Taken down.';
  });
}

export async function shareDocumentAction(slug: string, mode: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await shareDocument(ctx, { title: text(form, 'title'), kind: text(form, 'kind'), audience: text(form, 'audience') }, await documentFrom(form));
    return 'Shared.';
  });
}

export async function withdrawDocumentAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await withdrawDocument(ctx, id);
    return 'No longer shared.';
  });
}

export async function offerRenewalAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await offerRenewal(ctx, leaseId, { startDate: text(form, 'startDate'), endDate: text(form, 'endDate'), rent: text(form, 'rent'), respondBy: text(form, 'respondBy'), note: text(form, 'note') });
    return 'Offer sent. The residents see it in the portal.';
  });
}

export async function withdrawOfferAction(slug: string, mode: string, id: string): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await withdrawOffer(ctx, id);
    return 'Offer withdrawn.';
  });
}

export async function setPortalAccessAction(slug: string, mode: string, accountId: string, on: boolean): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await setPortalAccess(ctx, accountId, on === true);
    return on === true ? 'Access is back on.' : 'Access is off, and they are signed out.';
  });
}

/** Test mode, while it is empty: the made-up residents. The same as "Reset sandbox"; live data is never touched. */
export async function fillTestModeAction(slug: string): Promise<ActionResult> {
  return run(slug, 'sandbox', (ctx) => resetSandbox(ctx));
}

/** Test mode: the address that opens the portal as this made-up resident, once. */
export async function openPortalAsAction(slug: string, mode: string, personId: string): Promise<ActionResult & { url?: string }> {
  let url: string | undefined;
  const result = await run(slug, mode, async (ctx) => {
    url = portalUrl(`open/${await createOpenLink(ctx, personId)}`);
  });
  return { ...result, url };
}

export async function updateContactAction(slug: string, mode: string, personId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    await updateContact(ctx, personId, { email: text(form, 'email'), phone: text(form, 'phone') });
    return 'Saved.';
  });
}

/** One field per resident, named share:<person id>. */
export async function setRentSharesAction(slug: string, mode: string, leaseId: string, _prev: Form, form: FormData): Promise<ActionResult> {
  return run(slug, mode, async (ctx) => {
    const shares = new Map<string, number>();
    for (const name of form.keys()) {
      if (!name.startsWith('share:') || !text(form, name)) continue;
      const cents = parseDollars(text(form, name));
      if (cents === null) throw new ValidationError('Enter each share in dollars, like 925.00.');
      shares.set(name.slice('share:'.length), cents);
    }
    return (await setRentShares(ctx, leaseId, shares)) ? 'Saved. Each resident sees and pays their own part.' : 'Saved. The rent is one amount the lease owes together.';
  });
}
