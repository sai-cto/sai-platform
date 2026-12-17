/**
 * Where the resident portal runs and what it may do there, from the server's environment. Nothing
 * here comes from the browser.
 *
 *   RESIDENT_PORTAL_ENVIRONMENT  "live" = real residents; anything else = test mode, with fake ones
 *   RESIDENT_PORTAL_URL          the portal's own address, once it has one (src/proxy.ts)
 *   RENT_PAYMENTS_PROVIDER       "stripe" or "simulator" (the default: pretend money, test mode only)
 *   STRIPE_RENT_SECRET_KEY, STRIPE_RENT_WEBHOOK_SECRET             Stripe's test keys, for test mode
 *   STRIPE_RENT_LIVE_SECRET_KEY, STRIPE_RENT_LIVE_WEBHOOK_SECRET   its live keys, for real residents
 *   RENT_PAYMENTS_LIVE           "true" = may charge real money. The owner's decision; off by default
 *   RESIDENT_PORTAL_DEMO         "true" on this machine only: pick a test resident to sign in as
 */
import { isLocalDatabaseUrl, siteUrl } from '@/core/demo/pilot';
import type { Environment } from '@/core/tenancy/context';
import type { SareSettings } from '../settings';
import type { FeeRules } from './money-rules';
import type { RentProviderName } from './schema';

export const PORTAL_PATH = '/resident';

/** Test mode unless the server says "live" in so many words: a forgotten setting never lets real residents in. */
export function portalEnvironment(env: NodeJS.ProcessEnv = process.env): Environment {
  return env.RESIDENT_PORTAL_ENVIRONMENT === 'live' ? 'live' : 'sandbox';
}

/** A page of the portal as a full address, for emails and the payment processor's return links. */
export function portalUrl(path = ''): string {
  const origin = (process.env.RESIDENT_PORTAL_URL || siteUrl()).replace(/\/$/, '');
  return `${origin}${PORTAL_PATH}${path ? `/${path.replace(/^\//, '')}` : ''}`;
}

/** Who takes the payments. For real residents never the pretend one, which would mark real rent as paid. */
export function rentProviderName(environment: Environment, env: NodeJS.ProcessEnv = process.env): RentProviderName {
  return environment === 'live' || env.RENT_PAYMENTS_PROVIDER === 'stripe' ? 'stripe' : 'simulator';
}

export const LIVE_KEY = /^(sk|rk)_live_/;

/** Everything real payments need, each on its own line for the managers' Payouts page. */
export function livePaymentSteps(env: NodeJS.ProcessEnv = process.env): { label: string; done: boolean }[] {
  return [
    { label: 'Stripe is the payment service', done: env.RENT_PAYMENTS_PROVIDER === 'stripe' },
    { label: 'Stripe’s live key is saved', done: LIVE_KEY.test(env.STRIPE_RENT_LIVE_SECRET_KEY ?? '') },
    { label: 'Stripe can report back (live webhook)', done: Boolean(env.STRIPE_RENT_LIVE_WEBHOOK_SECRET) },
    { label: 'The resident portal is open to real residents', done: portalEnvironment(env) === 'live' },
    { label: 'Real payments are switched on, with the owner’s approval', done: env.RENT_PAYMENTS_LIVE === 'true' },
  ];
}

/** May real money be charged? Only with every step done. Taking any one away stops it at once. */
export function livePaymentsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return livePaymentSteps(env).every((step) => step.done);
}

/** Can this portal take a payment? Test data always may, with pretend or test money; real residents only once livePaymentsOn. */
export function paymentsOpen(environment: Environment, settings: Pick<SareSettings, 'onlinePayments'>, env: NodeJS.ProcessEnv = process.env): boolean {
  return settings.onlinePayments && (environment === 'sandbox' || livePaymentsOn(env));
}

export function feeRules(settings: SareSettings): FeeRules {
  return { cardFeePercent: settings.cardFeePercent, cardFeeFixedCents: Math.round(settings.cardFeeFixedDollars * 100), bankFeeCents: Math.round(settings.bankFeeDollars * 100) };
}

/** Signing in as a test resident with one click: fake data, on this machine, in development. */
export function demoSignInOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RESIDENT_PORTAL_DEMO === 'true' && env.NODE_ENV !== 'production' && portalEnvironment(env) === 'sandbox' && isLocalDatabaseUrl(env.DATABASE_URL);
}
