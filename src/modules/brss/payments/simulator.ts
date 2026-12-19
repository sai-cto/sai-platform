/**
 * Pretend money, for development and the automated tests: no account anywhere, nothing charged.
 * Its "Checkout page" is no page at all: it goes straight back to the console as if a test Visa
 * ending 4242 had been typed and paid. A saved card whose reference says "decline" is refused.
 * In production only on test data, and only when the server asks for it by name (index.ts).
 */
import type { CardOnFile, CardProcessor, CheckoutState } from './types';

const nextYear = () => new Date().getFullYear() + 3;
const visa = (methodRef: string): CardOnFile => ({ methodRef, brand: 'Visa', last4: '4242', expMonth: 12, expYear: nextYear() });
const back = (url: string, ref: string) => url.replace('{CHECKOUT_SESSION_ID}', ref);

/** Pages "cancelled" in this process (the simulator has no other memory). */
const expired = new Set<string>();

export const simulatorProcessor: CardProcessor = {
  name: 'simulator',
  async createCustomer({ customerId }) {
    return `sim_cus_${customerId}`;
  },
  async startCheckout(input) {
    const ref = `sim_cs_pay_${input.attemptId}_${input.amountCents}`;
    return { ref, url: back(input.successUrl, ref) };
  },
  async startCardSetup(input) {
    const ref = `sim_cs_setup_${input.attemptId}`;
    return { ref, url: back(input.successUrl, ref) };
  },
  async startTypedCard({ customerRef }) {
    const ref = `sim_seti_${customerRef}_${Math.random().toString(36).slice(2, 10)}`;
    return { ref, clientSecret: ref };
  },
  async readTypedCard({ ref, customerRef }) {
    if (!ref.startsWith(`sim_seti_${customerRef}_`)) return { ok: false, reason: 'That card could not be found. Please enter it again.' };
    return { ok: true, card: visa(`sim_pm_${ref}`) };
  },
  async readCheckout(ref): Promise<CheckoutState> {
    if (expired.has(ref)) return { state: 'expired' };
    const pay = /^sim_cs_pay_(.+)_(\d+)$/.exec(ref);
    if (pay) return { state: 'complete', outcome: { status: 'succeeded', ref: `sim_pi_${pay[1]}`, amountCents: Number(pay[2]), card: visa(`sim_pm_${pay[1]}`) } };
    const setup = /^sim_cs_setup_(.+)$/.exec(ref);
    if (setup) return { state: 'saved', card: visa(`sim_pm_${setup[1]}`) };
    return { state: 'expired' };
  },
  async expireCheckout(ref) {
    expired.add(ref);
    return true;
  },
  async chargeSaved(input) {
    if (input.methodRef.includes('decline')) return { status: 'failed', ref: `sim_pi_${input.attemptId}`, reason: 'Your card was declined.' };
    return { status: 'succeeded', ref: `sim_pi_${input.attemptId}`, amountCents: input.amountCents, card: null };
  },
  async find() {
    return null;
  },
  async refund() {
    return { ok: true };
  },
  async forget() {},
};
