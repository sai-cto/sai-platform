/**
 * Where the customer website runs and which data it works on. From the server's environment only;
 * nothing here comes from the browser.
 *
 *   CUSTOMER_SITE_URL       the website's address (src/core/sites/site-host.ts)
 *   BRSS_SITE_ENVIRONMENT   "live" = real customers and real orders; anything else = Test mode data
 *   BRSS_SITE_ANALYTICS     "on" = Google Analytics, Ads and Tag Manager, as on bigredboxes.com.
 *                           Only with live data, so trying the site never counts as a visit or a sale
 */
import type { Environment } from '@/core/tenancy/context';

/** Test mode unless the server says "live" in so many words: a forgotten setting never lets real customers in. */
export function siteEnvironment(env: NodeJS.ProcessEnv = process.env): Environment {
  return env.BRSS_SITE_ENVIRONMENT === 'live' ? 'live' : 'sandbox';
}

export function siteOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.CUSTOMER_SITE_URL ?? '').replace(/\/$/, '');
}

/** A page of the website as a full address, for emails. */
export function sitePage(path: string): string {
  return `${siteOrigin()}${path.startsWith('/') ? path : `/${path}`}`;
}

export function analyticsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return siteEnvironment(env) === 'live' && env.BRSS_SITE_ANALYTICS === 'on';
}

/** The fixed public details printed on every page. */
export const BUSINESS = { phone: '(607) 524-3130', phoneHref: 'tel:+16075243130', email: 'brss@studentagencies.com' } as const;
