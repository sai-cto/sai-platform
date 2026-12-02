/**
 * Against the REAL Authorize.net sandbox (apitest.authorize.net; never real money). Skipped unless
 * ANET_SANDBOX_TEST=1 and the AUTHORIZENET_SANDBOX_* keys are set (in .env.local, never committed):
 *
 *   ANET_SANDBOX_TEST=1 npx vitest run tests/integration/anet-sandbox.test.ts
 *
 * The card token a customer's browser gets from Authorize.net's hosted form is made here with the
 * sandbox's securePaymentContainerRequest from Authorize.net's published TEST card numbers.
 * Each charge is recorded in payment_references (the test database), as in the app.
 */
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/core/db/client';
import { businesses } from '@/core/db/schema';
import { anetCredentials, anetRequest } from '@/core/payments/authorizenet-api';
import { acceptFormConfig, chargeProfile, chargeToken, loadPayment, paymentProfileCard, refundOrVoid, saveCardFromTransaction, verifyWebhookSignature } from '@/core/payments/authorizenet-gateway';

const run = process.env.ANET_SANDBOX_TEST === '1' && anetCredentials('sandbox') !== null;
let businessId = '';

async function token(cardNumber: string) {
  const r = await anetRequest('sandbox', 'securePaymentContainerRequest', {
    refId: 'sai-test',
    data: { type: 'TOKEN', id: crypto.randomUUID(), token: { cardNumber, expirationDate: '2030-12', cardCode: '999' } },
  });
  const opaque = r.opaqueData as { dataDescriptor: string; dataValue: string };
  expect(opaque?.dataValue).toBeTruthy();
  return { dataDescriptor: opaque.dataDescriptor, dataValue: opaque.dataValue };
}

// A different amount every run: the sandbox refuses an identical charge within two minutes.
const cents = () => 1000 + Math.floor(Math.random() * 9000);
const order = (amountCents: number, key: string) => ({
  amountCents,
  invoiceNumber: 'J-TEST/E-TEST',
  description: 'SAI Console sandbox test',
  metadata: { sai_business: businessId, sai_module: 'hhmc', sai_env: 'sandbox', kind: 'deposit', idempotency_key: key, funding: 'credit' },
  funding: 'credit' as const,
});
const billTo = (zip: string) => ({ firstName: 'Sandbox', lastName: 'Tester', address: '1 Main St', city: 'Ithaca', state: 'NY', zip, country: 'US' });

describe.skipIf(!run)('Authorize.net sandbox (real API)', () => {
  beforeAll(async () => {
    const [hhmc] = await getDb().select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, 'hhmc')).limit(1);
    businessId = hhmc.id;
  });

  it('the hosted form can be configured (Public Client Key present)', async () => {
    const config = await acceptFormConfig('sandbox');
    expect(config.clientKey.length).toBeGreaterThan(20);
    expect(config.apiLoginId).toBe(anetCredentials('sandbox')!.apiLoginId);
  });

  it('deposit: charge the token, save the card (CIM), charge the saved card, void, read back our fields', async () => {
    const key = `t-${crypto.randomUUID()}`;
    const deposit = await chargeToken('sandbox', { ...order(cents(), key), opaque: await token('4111111111111111'), customer: { id: `c${Date.now()}`.slice(0, 20), email: null }, billTo: billTo('14850'), customerIp: null });
    expect(deposit.status).toBe('succeeded');
    expect(deposit.card).toMatchObject({ brand: 'visa', last4: '1111' });

    const read = await loadPayment('sandbox', deposit.id);
    expect(read?.metadata).toMatchObject({ idempotency_key: key, kind: 'deposit' });

    const merchantCustomerId = `c${crypto.randomBytes(9).toString('hex')}`.slice(0, 20);
    const saved = await saveCardFromTransaction('sandbox', { transId: deposit.id, customerProfileId: null, merchantCustomerId, email: null, funding: 'credit' });
    expect(saved).not.toBeNull();
    expect(saved!.card).toMatchObject({ last4: '1111', expYear: 2030, expMonth: 12 });
    expect(await paymentProfileCard('sandbox', saved!.customerProfileId, saved!.paymentProfileId, 'credit')).toMatchObject({ last4: '1111' });

    const balance = await chargeProfile('sandbox', { ...order(cents(), `t-${crypto.randomUUID()}`), customerProfileId: saved!.customerProfileId, paymentProfileId: saved!.paymentProfileId });
    expect(balance.status).toBe('succeeded');

    // Not settled yet: part is refused, all is voided.
    expect(await refundOrVoid('sandbox', { transId: balance.id, amountCents: 100, alreadyRefundedCents: 0 })).toMatchObject({ ok: false });
    expect(await refundOrVoid('sandbox', { transId: balance.id, amountCents: balance.amountCents, alreadyRefundedCents: 0 })).toMatchObject({ ok: true, voided: true });
    expect(await refundOrVoid('sandbox', { transId: deposit.id, amountCents: deposit.amountCents, alreadyRefundedCents: 0 })).toMatchObject({ ok: true, voided: true });

    // Clean up the test customer profile.
    await anetRequest('sandbox', 'deleteCustomerProfileRequest', { customerProfileId: saved!.customerProfileId });
  }, 60_000);

  it('a declined card (sandbox decline ZIP 46282) is reported as failed with a reason', async () => {
    const declined = await chargeToken('sandbox', { ...order(cents(), `t-${crypto.randomUUID()}`), opaque: await token('4111111111111111'), customer: { id: 'decline-test', email: null }, billTo: billTo('46282'), customerIp: null });
    expect(declined.status).toBe('failed');
    expect(declined.failureReason).toMatch(/declined/i);
  }, 30_000);

  it('a webhook signed with the sandbox Signature Key is accepted; any other is not', () => {
    const body = JSON.stringify({ notificationId: crypto.randomUUID(), eventType: 'net.authorize.payment.authcapture.created', payload: { id: '1' } });
    const signature = crypto.createHmac('sha512', anetCredentials('sandbox')!.signatureKey).update(body).digest('hex').toUpperCase();
    expect(verifyWebhookSignature(body, `sha512=${signature}`)).toBe('sandbox');
    expect(verifyWebhookSignature(`${body} `, `sha512=${signature}`)).toBeNull();
  });
});
