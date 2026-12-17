/** The processor a saved method or a payment belongs to, by name, for test data or real residents. */
import type { Environment } from '@/core/tenancy/context';
import type { RentProviderName } from '../schema';
import { simulator } from './simulator';
import { stripeProvider } from './stripe';
import type { RentProvider } from './types';

export function rentProvider(name: RentProviderName, environment: Environment): RentProvider {
  if (name === 'stripe') return stripeProvider(environment);
  if (environment === 'live') throw new Error('Refusing: the pretend payment service is for test data only.');
  return simulator;
}
