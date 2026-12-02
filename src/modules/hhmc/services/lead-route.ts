/**
 * The map and miles on a lead (managers' feedback round 2, #5: "add the map to leads"). The same
 * Google route as a work request, between the lead's two addresses, without the state check (a
 * lead only needs the miles; the work request checks the states when it is created).
 *
 * Looked up when staff add or change a lead's addresses, and when they press "Look up miles".
 * Never on a page view, and never for a website quote by itself (the public form must not spend
 * the Google allowance): staff press the button.
 */
import { withScope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { leadEntity } from '../entities';
import { P } from '../permissions';
import { unmatchedMessage } from './builder';
import { loadLead } from './common';
import { routeThrough } from './maps';

export const leadStops = (lead: { originAddress: string | null; destinationAddress: string | null }) =>
  [lead.originAddress, lead.destinationAddress].map((a) => (a ?? '').trim()).filter(Boolean);

/** The lead's two addresses as they are now (to tell whether a save changed them). */
export async function leadRouteStops(ctx: BusinessContext, leadId: string): Promise<string[]> {
  return leadStops(await withScope(ctx, P.leadsRead, (s) => loadLead(s, leadId)));
}

/**
 * Fills the lead's miles and drive time. `force` (the button): problems are errors. Otherwise
 * (after a save): best effort, only when the addresses changed or no miles are stored.
 */
export async function refreshLeadRoute(ctx: BusinessContext, leadId: string, options: { force?: boolean; addressesChanged?: boolean } = {}) {
  const lead = await withScope(ctx, P.leadsWrite, (s) => loadLead(s, leadId));
  const stops = leadStops(lead);
  const fail = (message: string) => {
    if (options.force) throw new ValidationError(message);
    return null;
  };
  // After an address change the stored miles belong to the old addresses: clear them whenever
  // the new route cannot be found, whatever the reason.
  const failAfterChange = async (message: string) => {
    if (options.addressesChanged && lead.distanceTenths !== null) await withScope(ctx, P.leadsWrite, (s) => updateRecord(s, leadEntity, leadId, { distanceTenths: null, driveMinutes: null }));
    return fail(message);
  };
  if (lead.status === 'converted') return fail('This lead is now a work request: its route is on the work request.');
  if (!options.force && lead.distanceTenths !== null && !options.addressesChanged) return null;
  if (stops.length < 2) {
    // An address was removed: the old miles no longer apply.
    if (lead.distanceTenths !== null) await withScope(ctx, P.leadsWrite, (s) => updateRecord(s, leadEntity, leadId, { distanceTenths: null, driveMinutes: null }));
    return fail('Enter both addresses on the lead first.');
  }
  const route = await routeThrough(stops, { states: false });
  if (route === 'not_configured') return failAfterChange('Automatic mileage is not set up yet (no Google Maps key).');
  if (!route) return failAfterChange('Google Maps could not find a driving route between those addresses. Check them.');
  if ('unmatched' in route) {
    return failAfterChange(unmatchedMessage(route).replace(' Or a manager can enter the miles by hand.', '').replace(', or a manager can enter the miles by hand.', '.'));
  }
  return withScope(ctx, P.leadsWrite, async (s) => {
    const now = await loadLead(s, leadId);
    if (leadStops(now).join('\n') !== stops.join('\n')) return fail('The addresses changed while looking up the miles. Try again.');
    await updateRecord(s, leadEntity, leadId, { distanceTenths: route.distanceTenths, driveMinutes: route.driveMinutes });
    return route;
  });
}
