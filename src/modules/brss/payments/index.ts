/**
 * Which card processor BRSS uses, and whether it may be used at all. Decided by the server, never by
 * the browser. Test data and live data each have their own, so pretend money can never mark a real
 * order paid and a test can never charge a real card:
 *
 * TEST DATA (the console's Test mode)
 *   BRSS_CARD_PROCESSOR     "stripe" or "simulator". Not set: Stripe when BRSS_STRIPE_SECRET_KEY is
 *                           set, else the simulator outside production, else none. In production the
 *                           simulator runs only when it is asked for by name.
 *   BRSS_STRIPE_SECRET_KEY  a Stripe TEST key (sk_test_… / rk_test_…). A live key is refused.
 *
 * LIVE DATA: real money, so all three are needed (the owner's decision, off until then)
 *   BRSS_PAYMENTS_LIVE           "true"
 *   BRSS_STRIPE_LIVE_SECRET_KEY  a Stripe LIVE key. A test key is refused.
 *   BRSS_STRIPE_LIVE_WEBHOOK_SECRET  for …/hooks/brss/card-events-live
 * Until then the office records payments taken another way, as before.
 *
 * The website also needs the matching publishable key (pk_test_… / pk_live_…), which is not a secret:
 * BRSS_STRIPE_PUBLISHABLE_KEY, BRSS_STRIPE_LIVE_PUBLISHABLE_KEY.
 */
import type { Environment } from '@/core/tenancy/context';
import type { CardProvider } from '../schema';
import { simulatorProcessor } from './simulator';
import { isLiveKey, isTestKey, liveStripeProcessor, stripeProcessor } from './stripe';
import type { CardProcessor } from './types';

export type CardSetup = { ok: true; processor: CardProcessor } | { ok: false; reason: string };

export function processorFor(name: CardProvider, environment: Environment): CardProcessor {
  if (name === 'simulator') return simulatorProcessor;
  return environment === 'live' ? liveStripeProcessor : stripeProcessor;
}

export const LIVE_MODE_REASON = 'Card payments run in Stripe’s test mode for now, so they work in Test mode only. Here, record a payment taken another way.';

export function cardSetup(environment: Environment, env: NodeJS.ProcessEnv = process.env): CardSetup {
  return environment === 'live' ? liveSetup(env) : testSetup(env);
}

function liveSetup(env: NodeJS.ProcessEnv): CardSetup {
  if (env.BRSS_PAYMENTS_LIVE !== 'true') return { ok: false, reason: LIVE_MODE_REASON };
  if (!isLiveKey(env.BRSS_STRIPE_LIVE_SECRET_KEY)) return { ok: false, reason: 'Live card payments are switched on, but the Stripe live key (BRSS_STRIPE_LIVE_SECRET_KEY) is missing or is not a live key.' };
  return { ok: true, processor: liveStripeProcessor };
}

function testSetup(env: NodeJS.ProcessEnv): CardSetup {
  const key = env.BRSS_STRIPE_SECRET_KEY;
  const named = env.BRSS_CARD_PROCESSOR === 'stripe' || env.BRSS_CARD_PROCESSOR === 'simulator' ? env.BRSS_CARD_PROCESSOR : null;
  const chosen = named ?? (key ? 'stripe' : 'simulator');
  if (chosen === 'stripe') {
    if (!key) return { ok: false, reason: 'Card payments are not set up yet: the Stripe test key (BRSS_STRIPE_SECRET_KEY) is missing.' };
    if (!isTestKey(key)) return { ok: false, reason: 'Card payments are switched off: the Stripe key is not a test key, and this is test data.' };
    return { ok: true, processor: stripeProcessor };
  }
  if (env.NODE_ENV === 'production' && named !== 'simulator') return { ok: false, reason: 'Card payments are not set up yet: the Stripe test key (BRSS_STRIPE_SECRET_KEY) is missing.' };
  return { ok: true, processor: simulatorProcessor };
}

/** The key the website's card fields run with: public by design, and of the same mode as the data. */
export function publishableKey(environment: Environment, env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (environment === 'live' ? env.BRSS_STRIPE_LIVE_PUBLISHABLE_KEY : env.BRSS_STRIPE_PUBLISHABLE_KEY)?.trim() ?? '';
  return key.startsWith(environment === 'live' ? 'pk_live_' : 'pk_test_') ? key : null;
}
