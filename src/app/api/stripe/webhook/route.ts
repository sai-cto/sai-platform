import { handleStripeWebhook } from '@/core/payments/webhook';

/**
 * Stripe's webhook (registered in the Stripe dashboard, TEST mode): payment succeeded or failed,
 * refunded, disputed. The raw body is needed to check Stripe's signature, so it is read as text.
 * Everything else is in src/core/payments/webhook.ts.
 */
export async function POST(request: Request) {
  const payload = await request.text();
  const answer = await handleStripeWebhook(payload, request.headers.get('stripe-signature'));
  return new Response(answer.body, { status: answer.status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
