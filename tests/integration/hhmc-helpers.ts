/** Builders for HHMC integration tests: a lead, a signed estimate, a booked move. Fake data only. */
import { buildLinkContext } from '@/core/links/links';
import { linkTokenOf } from './link-token';
import type { BusinessContext } from '@/core/tenancy/context';
import type { ServiceType } from '@/modules/hhmc/schema';
import { addJobDay, bookJob } from '@/modules/hhmc/services/booking';
import { customerLinkFor, recordDeposit, sendEstimate, signEstimateByLink } from '@/modules/hhmc/services/estimates';
import { convertLead, createLead } from '@/modules/hhmc/services/leads';
import { addQuoteLine } from '@/modules/hhmc/services/quote';
import { ctxFor, USERS } from './helpers';

let counter = 0;
export const tag = () => `${Date.now().toString(36)}p${(counter += 1)}`;
export const gm = (env: 'live' | 'sandbox' = 'live') => ctxFor(USERS.hhmcAdmin, 'hhmc', env);
const DAY = 24 * 3600 * 1000;
/** A date `days` from today, "yyyy-mm-dd". */
export const dayFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

export async function newJob(ctx: BusinessContext, moveDate?: string, serviceType: ServiceType = 'local') {
  const t = tag();
  // Each move on its own day unless asked: three trucks, and a day with none free cannot be booked.
  moveDate ??= dayFromNow(400 + (counter % 300));
  const lead = await createLead(ctx, {
    firstName: 'Parity',
    lastName: `Tester${t}`,
    email: `parity.${t}@example.com`,
    phone: `607-555-01${String(counter % 100).padStart(2, '0')}`,
    source: 'Website',
    moveDate,
    originAddress: '1 Test St, Ithaca, NY',
    destinationAddress: '2 Test St, Ithaca, NY',
  });
  const jobType = serviceType === 'interstate' ? 'Interstate Move' : serviceType === 'intrastate' ? 'Intrastate Move' : 'Local Full Service Move';
  const { job } = await convertLead(ctx, lead.id, { serviceType, jobType, crewSize: 2, trucks: 1 });
  // Only Local moves start with default lines; give the others one so an estimate can be sent.
  if (serviceType !== 'local') await addQuoteLine(ctx, job.id, { section: 'transportation_labor', name: '2 Men', unit: 'hour', qty: '2', rate: '195' });
  return job;
}

/** A job whose estimate the customer has signed (through the customer link). */
export async function signedJob(ctx: BusinessContext, moveDate?: string) {
  const job = await newJob(ctx, moveDate);
  const estimate = await sendEstimate(ctx, job.id);
  const customer = await buildLinkContext(await linkTokenOf(await customerLinkFor(ctx, estimate.id)));
  await signEstimateByLink(customer, { consent: true, initials: { valuation: 'PT', terms: 'PT', booklets: 'PT' }, signatureName: 'Parity Tester', ip: null, userAgent: null });
  return { job, estimate };
}

/**
 * The deposit is paid (a move is confirmed only once it is). Recorded by staff as a card payment
 * taken outside the software, so the move still waits for "Confirm move": a deposit the customer
 * pays by card on their link confirms the move by itself (see hhmc-authorizenet.test.ts).
 */
export async function payDeposit(ctx: BusinessContext, estimateId: string) {
  const result = await recordDeposit(ctx, estimateId, { method: 'card', attemptKey: `dep${tag()}` });
  if (!result.ok) throw new Error(result.message);
}

/** A booked (Confirmed) move: signed, deposit paid, one day on the move date unless more are given. */
export async function bookedJob(ctx: BusinessContext, moveDate?: string, extraDays: string[] = []) {
  const { job, estimate } = await signedJob(ctx, moveDate);
  for (const d of extraDays) await addJobDay(ctx, job.id, { dayDate: d, startTime: '08:00', hours: '4', crewSize: '2', trucks: '1' });
  await payDeposit(ctx, estimate.id);
  await bookJob(ctx, job.id);
  return { job, estimate };
}

/**
 * Switches HHMC's automatic customer emails on (they are off by default: only a manager's Send
 * emails a customer). For the tests of the automations themselves; switch them off afterwards.
 */
export async function setAutomaticEmails(on: boolean) {
  const { updateModuleSettings } = await import('@/core/modules/config');
  await updateModuleSettings(await ctxFor(USERS.tech, 'hhmc'), { automaticCustomerEmails: on });
}
