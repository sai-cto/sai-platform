/**
 * Where the resident portal runs and what it may do there, from the server's environment. Nothing
 * here comes from the browser.
 *
 *   RESIDENT_PORTAL_ENVIRONMENT  "sandbox" = fake data (local demo); anything else = live
 *   RESIDENT_PORTAL_URL          the portal's own address, once it has one (src/proxy.ts)
 *   RENT_PAYMENTS_PROVIDER       "stripe" (test keys only) or "simulator" (the default)
 *   RESIDENT_PORTAL_DEMO         "true" = pick a test resident to sign in as: on this machine, or on the
 *                                hosted demo behind its access password (src/core/demo/demo.ts)
 */
import { accessGateEnabled } from '@/core/demo/demo';
import { isLocalDatabaseUrl, siteUrl } from '@/core/demo/pilot';
import type { Environment } from '@/core/tenancy/context';
import type { SareSettings } from '../settings';
import type { FeeRules } from './money-rules';
import type { RentProviderName } from './schema';

export const PORTAL_PATH = '/resident';

export function portalEnvironment(): Environment {
  return process.env.RESIDENT_PORTAL_ENVIRONMENT === 'sandbox' ? 'sandbox' : 'live';
}

/** A page of the portal as a full address, for emails and the payment processor's return links. */
export function portalUrl(path = ''): string {
  const origin = (process.env.RESIDENT_PORTAL_URL || siteUrl()).replace(/\/$/, '');
  return `${origin}${PORTAL_PATH}${path ? `/${path.replace(/^\//, '')}` : ''}`;
}

export function rentProviderName(): RentProviderName {
  return process.env.RENT_PAYMENTS_PROVIDER === 'stripe' ? 'stripe' : 'simulator';
}

/**
 * Can this portal take a payment? Both providers here are test ones (pretend money), so they work on
 * test data only. On live data a pretend payment would mark real rent as paid: refused, whatever the
 * settings say, until the owner approves a live payment account and this rule is changed on purpose.
 */
export function paymentsOpen(environment: Environment, settings: Pick<SareSettings, 'onlinePayments'>): boolean {
  return settings.onlinePayments && environment === 'sandbox';
}

export function feeRules(settings: SareSettings): FeeRules {
  return { cardFeePercent: settings.cardFeePercent, cardFeeFixedCents: Math.round(settings.cardFeeFixedDollars * 100), bankFeeCents: Math.round(settings.bankFeeDollars * 100) };
}

/**
 * Signing in as a test resident with one click. Only where everything is made up and no stranger can
 * come: in development on this machine, or on the hosted demo, which asks for its password first.
 */
export function demoSignInOn(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.RESIDENT_PORTAL_DEMO !== 'true' || env.RESIDENT_PORTAL_ENVIRONMENT !== 'sandbox') return false;
  return accessGateEnabled(env) || (env.NODE_ENV !== 'production' && isLocalDatabaseUrl(env.DATABASE_URL));
}
