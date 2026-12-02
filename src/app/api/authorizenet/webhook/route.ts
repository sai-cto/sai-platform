import { handleAuthorizeNetWebhook } from '@/core/payments/webhook';

/**
 * Authorize.net's webhook (Account › Webhooks, in the sandbox and the live account): payments
 * charged, refunded, voided, held or declined by fraud review. The raw body is needed to check
 * the signature, so it is read as text. Everything else is in src/core/payments/webhook.ts.
 */
export async function POST(request: Request) {
  const payload = await request.text();
  if (payload.length > 100_000) return new Response('Too large', { status: 413 });
  const answer = await handleAuthorizeNetWebhook(payload, request.headers.get('x-anet-signature'));
  return new Response(answer.body, { status: answer.status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
