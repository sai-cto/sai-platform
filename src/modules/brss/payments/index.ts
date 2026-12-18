/**
 * Which card processor BRSS uses here, and whether it may be used at all. Decided by the server,
 * never by the browser:
 *
 *   BRSS_CARD_PROCESSOR     "stripe" or "simulator". Not set: Stripe when BRSS_STRIPE_SECRET_KEY
 *                           is set, else the simulator outside production, else none.
 *   BRSS_STRIPE_SECRET_KEY  a Stripe TEST key (sk_test_… / rk_test_…). A live key is refused.
 *
 * Both processors are test ones (pretend money), so they run on TEST-MODE data only (the console's
 * Test mode, environment "sandbox"). On live data a pretend payment would mark a real order paid:
 * refused, whatever the settings say, until the owner approves a live Stripe key and this rule is
 * changed on purpose. In live mode the office records payments taken another way, as before.
 */
import type { Environment } from '@/core/tenancy/context';
import type { CardProvider } from '../schema';
import { simulatorProcessor } from './simulator';
import { isTestKey, stripeProcessor } from './stripe';
import type { CardProcessor } from './types';

export type CardSetup = { ok: true; processor: CardProcessor } | { ok: false; reason: string };

const PROCESSORS: Record<CardProvider, CardProcessor> = { stripe: stripeProcessor, simulator: simulatorProcessor };

export function processorFor(name: CardProvider): CardProcessor {
  return PROCESSORS[name];
}

export const LIVE_MODE_REASON = 'Card payments run in Stripe’s test mode for now, so they work in Test mode only. Here, record a payment taken another way.';

export function cardSetup(environment: Environment, env: NodeJS.ProcessEnv = process.env): CardSetup {
  if (environment !== 'sandbox') return { ok: false, reason: LIVE_MODE_REASON };
  const key = env.BRSS_STRIPE_SECRET_KEY;
  const chosen = env.BRSS_CARD_PROCESSOR === 'stripe' || env.BRSS_CARD_PROCESSOR === 'simulator' ? env.BRSS_CARD_PROCESSOR : key ? 'stripe' : 'simulator';
  if (chosen === 'stripe') {
    if (!key) return { ok: false, reason: 'Card payments are not set up yet: the Stripe test key (BRSS_STRIPE_SECRET_KEY) is missing.' };
    if (!isTestKey(key)) return { ok: false, reason: 'Card payments are switched off: the Stripe key is not a test key, and live payments are not approved.' };
    return { ok: true, processor: stripeProcessor };
  }
  if (env.NODE_ENV === 'production') return { ok: false, reason: 'Card payments are not set up yet: the Stripe test key (BRSS_STRIPE_SECRET_KEY) is missing.' };
  return { ok: true, processor: simulatorProcessor };
}
