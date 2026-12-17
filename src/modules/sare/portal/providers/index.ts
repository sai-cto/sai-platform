/** The processor a saved method or a payment belongs to, by name. */
import type { RentProviderName } from '../schema';
import { simulator } from './simulator';
import { stripeProvider } from './stripe';
import type { RentProvider } from './types';

const PROVIDERS: Record<RentProviderName, RentProvider> = { simulator, stripe: stripeProvider };

export function rentProvider(name: RentProviderName): RentProvider {
  return PROVIDERS[name];
}
