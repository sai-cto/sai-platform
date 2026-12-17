'use server';

/**
 * What a resident can press. Each action works out who is asking from the cookie, never from the
 * form, and calls the service that checks the record is theirs.
 */
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { after } from 'next/server';
import { NotFoundError, ValidationError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import { rateLimiter } from '@/core/http/public-door';
import { text } from '@/server/actions';
import type { ActionResult } from '@/ui/action-form';
import { requestCode, setPassword, signInForDemo, signInWithCode, signInWithPassword, signOut, signOutElsewhere, type SignedIn } from './auth';
import { saveAutopay, stopAutopay } from './autopay';
import { demoSignInOn, PORTAL_PATH } from './config';
import { cancelRequest, createRequest, writeAboutRequest } from './maintenance';
import { replyAsResident, startConversation } from './messages';
import { addTestMethod, makeDefault, removeMethod, stripeSetupUrl } from './methods';
import { markNoticesRead, openNotice } from './notices';
import { DoublePaymentError, parseDollars, payNow } from './payments';
import { removeContact, saveContact, saveEmailChoices, updatePhone } from './profile';
import { answerOffer } from './renewals';
import { currentSession, deviceName, forgetSession, keepSignedIn, openPortal, sessionToken, type PortalSession } from './session';
import { photosFrom } from './uploads';

const to = (path: string) => `${PORTAL_PATH}/${path}`;
const MINUTE = 60_000;
// In memory per server, like the other public doors: it slows a busy script down. The real limits
// (tries per code, codes per hour, the password lock) are in auth.ts.
const tooManyCodes = rateLimiter(20, 15 * MINUTE);
const tooManySignIns = rateLimiter(40, 15 * MINUTE);
/** Changing a password asks for the current one, which is a guess too. */
const tooManyPasswords = rateLimiter(10, 15 * MINUTE);
const SLOW_DOWN = 'That’s a lot of tries. Please wait a few minutes.';

async function answer(fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const message = await fn();
    revalidatePath(PORTAL_PATH, 'layout');
    revalidatePath('/console', 'layout'); // the managers see it too
    return { ok: true, message: message ?? undefined };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ValidationError) return { ok: false, message: error.message };
    if (error instanceof NotFoundError) return { ok: false, message: 'We can’t find that any more. Reload the page and try again.' };
    await logServerError(error, { source: 'action' });
    return { ok: false, message: 'Something went wrong on our side. Please try again in a minute.' };
  }
}

/** An action only a signed-in resident can take. */
function mine(fn: (session: PortalSession) => Promise<string | void>): Promise<ActionResult> {
  return answer(async () => {
    const session = await currentSession();
    if (!session) redirect(to('sign-in'));
    return fn(session);
  });
}

async function refused(limit: ReturnType<typeof rateLimiter>): Promise<boolean> {
  return limit(new Request('http://portal.local', { headers: await headers() }));
}

// ---- signing in -------------------------------------------------------------------------------

export async function sendCodeAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (await refused(tooManyCodes)) return { ok: false, message: SLOW_DOWN };
  const portal = await openPortal();
  if (!portal) return { ok: false, message: 'The portal isn’t open right now.' };
  if (!/^\S+@\S+\.\S+$/.test(text(form, 'email'))) return { ok: false, message: 'Enter your email address, like name@example.com.' };
  // Looked up and sent after the answer, so how long it takes says nothing about the address.
  after(() => requestCode(portal.ctx, text(form, 'email')).catch((error) => logServerError(error, { source: 'resident-sign-in' })));
  return { ok: true };
}

async function finishSignIn(attempt: (portal: NonNullable<Awaited<ReturnType<typeof openPortal>>>, device: string) => Promise<SignedIn>): Promise<ActionResult> {
  if (await refused(tooManySignIns)) return { ok: false, message: SLOW_DOWN };
  const portal = await openPortal();
  if (!portal) return { ok: false, message: 'The portal isn’t open right now.' };
  return answer(async () => {
    const result = await attempt(portal, await deviceName());
    if (!result.ok) throw new ValidationError(result.message);
    await keepSignedIn(result.token, result.expiresAt);
    redirect(PORTAL_PATH);
  });
}

export async function codeSignInAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return finishSignIn((portal, device) => signInWithCode(portal.ctx, text(form, 'email'), text(form, 'code'), device));
}

export async function passwordSignInAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const password = form.get('password');
  return finishSignIn((portal, device) => signInWithPassword(portal.ctx, text(form, 'email'), typeof password === 'string' ? password : '', device));
}

export async function demoSignInAction(email: string): Promise<ActionResult> {
  if (!demoSignInOn()) return { ok: false, message: 'Not available.' };
  return finishSignIn((portal, device) => signInForDemo(portal.ctx, email, device));
}

export async function signOutAction(): Promise<void> {
  const portal = await openPortal();
  if (portal) await signOut(portal.ctx, await sessionToken());
  await forgetSession();
  redirect(to('sign-in'));
}

// ---- money ------------------------------------------------------------------------------------

export type PayResultState = ActionResult & { confirm?: boolean };

export async function payAction(_: PayResultState | null, form: FormData): Promise<PayResultState> {
  let confirm = false;
  const result = await mine(async ({ resident }) => {
    const amountCents = parseDollars(text(form, 'amount'));
    if (!amountCents) throw new ValidationError('Enter the amount in dollars, like 1,850.00.');
    try {
      const paid = await payNow(resident, { leaseId: text(form, 'leaseId'), amountCents, methodId: text(form, 'methodId'), key: text(form, 'key'), confirmed: text(form, 'confirmed') === 'yes' });
      redirect(paid.redirectUrl ?? to(`payments/${paid.paymentId}`));
    } catch (error) {
      confirm = error instanceof DoublePaymentError;
      throw error;
    }
  });
  return { ...result, confirm };
}

export async function addTestMethodAction(next: string, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => {
    await addTestMethod(resident, text(form, 'choice'));
    // Only these two pages send people here; anything else stays on the list.
    redirect(to(next === 'pay' ? 'payments/pay' : next === 'autopay' ? 'payments/autopay' : 'payments/methods'));
  });
}

export async function addStripeMethodAction(): Promise<ActionResult> {
  return mine(async ({ resident }) => redirect(await stripeSetupUrl(resident)));
}

export async function makeDefaultAction(id: string): Promise<ActionResult> {
  return mine(async ({ resident }) => void (await makeDefault(resident, id)));
}

export async function removeMethodAction(id: string): Promise<ActionResult> {
  return mine(async ({ resident }) => void (await removeMethod(resident, id)));
}

export async function saveAutopayAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => {
    const limit = text(form, 'limit') === 'yes' ? parseDollars(text(form, 'max')) : null;
    if (text(form, 'limit') === 'yes' && limit === null) throw new ValidationError('Enter your limit in dollars, like 2,000.00.');
    await saveAutopay(resident, { leaseId: text(form, 'leaseId'), methodId: text(form, 'methodId'), dayOfMonth: Number(text(form, 'day')), maxCents: limit });
    redirect(to('payments'));
  });
}

export async function stopAutopayAction(leaseId: string): Promise<ActionResult> {
  return mine(async ({ resident }) => void (await stopAutopay(resident, leaseId)));
}

// ---- repairs ----------------------------------------------------------------------------------

export async function createRequestAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => {
    const id = await createRequest(
      resident,
      { leaseId: text(form, 'leaseId'), category: text(form, 'category'), urgency: text(form, 'urgency'), description: text(form, 'description'), entry: text(form, 'entry'), entryNotes: text(form, 'entryNotes'), shared: form.get('shared') === 'on' },
      await photosFrom(form),
    );
    redirect(to(`maintenance/${id}?sent=1`));
  });
}

export async function writeAboutRequestAction(id: string, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(({ resident }) => writeAboutRequest(resident, id, text(form, 'body')));
}

export async function cancelRequestAction(id: string): Promise<ActionResult> {
  return mine(({ resident }) => cancelRequest(resident, id));
}

// ---- messages and notices ---------------------------------------------------------------------

export async function startConversationAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => redirect(to(`messages/${await startConversation(resident, { subject: text(form, 'subject'), body: text(form, 'body') })}`)));
}

export async function replyAction(id: string, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(({ resident }) => replyAsResident(resident, id, text(form, 'body')));
}

export async function openNoticeAction(form: FormData): Promise<void> {
  await mine(async ({ resident }) => redirect(to((await openNotice(resident, text(form, 'id'))) || 'notices')));
}

export async function markNoticesReadAction(): Promise<ActionResult> {
  return mine(({ resident }) => markNoticesRead(resident));
}

// ---- lease and profile ------------------------------------------------------------------------

export async function answerOfferAction(id: string, choice: 'interested' | 'declined'): Promise<ActionResult> {
  return mine(({ resident }) => answerOffer(resident, id, choice === 'interested' ? 'interested' : 'declined'));
}

export async function updatePhoneAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => {
    await updatePhone(resident, text(form, 'phone'));
    return 'Saved. The office has your new number too.';
  });
}

export async function saveContactAction(id: string | null, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => {
    await saveContact(resident, id, { name: text(form, 'name'), relationship: text(form, 'relationship'), phone: text(form, 'phone'), email: text(form, 'email') });
    return 'Saved.';
  });
}

export async function removeContactAction(id: string): Promise<ActionResult> {
  return mine(({ resident }) => removeContact(resident, id));
}

export async function saveEmailChoicesAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  return mine(async ({ resident }) => {
    const on = (name: string) => form.get(name) === 'on';
    await saveEmailChoices(resident, { emailRent: on('emailRent'), emailMaintenance: on('emailMaintenance'), emailMessages: on('emailMessages'), emailAnnouncements: on('emailAnnouncements') });
    return 'Saved.';
  });
}

export async function setPasswordAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (await refused(tooManyPasswords)) return { ok: false, message: SLOW_DOWN };
  return mine(async ({ resident, sessionId }) => {
    const raw = (name: string) => String(form.get(name) ?? '');
    await setPassword(resident, sessionId, { current: raw('current'), next: raw('next'), again: raw('again') });
    return 'Password saved. Other devices were signed out.';
  });
}

export async function signOutElsewhereAction(): Promise<ActionResult> {
  return mine(async ({ resident, sessionId }) => {
    const ended = await signOutElsewhere(resident, sessionId);
    return ended ? 'Your other devices are signed out.' : 'No other devices were signed in.';
  });
}
