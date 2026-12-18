import { NotFoundError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import { runWebhookIntake } from '@/core/intake/intake';

const MAX_BYTES = 300_000;

/**
 * Webhooks from a business's providers (a card processor telling us a payment went through),
 * declared by the module as a public intake with `webhook` (src/core/modules/contract.ts). The
 * raw body is passed on as text, because the module checks the provider's signature on exactly
 * what was sent; nothing runs until it has. The module fixes the environment, never the request.
 *
 * Answers: 200 done; 400 refused (bad signature, not for us); 404 no such business or hook;
 * 500 something failed here, so the provider sends it again later.
 */
export async function POST(request: Request, { params }: { params: Promise<{ business: string; hook: string }> }) {
  const reply = (body: string, status: number) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) return reply('Too large', 413);
  const payload = await request.text();
  if (payload.length > MAX_BYTES) return reply('Too large', 413);
  const { business, hook } = await params;
  try {
    const answer = await runWebhookIntake({ businessSlug: business, hook, payload, headers: request.headers });
    return answer === 'done' ? reply('ok', 200) : reply('Refused', 400);
  } catch (error) {
    if (error instanceof NotFoundError) return reply('Not found', 404);
    await logServerError(error, { source: `webhook ${business}/${hook}` });
    return reply('Try again', 500);
  }
}
