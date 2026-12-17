import { loadAccountPortal } from '@/core/accounts/account-portal';

const MAX_BYTES = 300_000;

/**
 * News from the payment processor about rent (test mode): a bank payment cleared, failed or came
 * back. The raw body is needed to check the signature, so it is read as text. The module that runs
 * the portal checks it and does the rest.
 */
export async function POST(request: Request) {
  const tooLarge = () => new Response('Too large', { status: 413 });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) return tooLarge();
  const payload = await request.text();
  if (payload.length > MAX_BYTES) return tooLarge();
  const answer = await (await loadAccountPortal()).processorNews(payload, request.headers);
  return new Response(answer.body, { status: answer.status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
