import { NextResponse } from 'next/server';
import { NotFoundError, ValidationError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import { corsHeaders, originOf, rateLimiter } from '@/core/http/public-door';
import { formDoor, runFormIntake } from '@/core/intake/intake';

/**
 * Forms on a business's own website (an order form), declared by the module as a public intake
 * with `form` (src/core/modules/contract.ts; docs/DECISIONS.md WEB-5). The same narrow door as the
 * quote form (WEB-2): only while the module's switch is on, only from the module's own sites, a
 * small body, a hidden "website" field for bots, and a few requests per address. The module
 * decides where what is sent is saved; nothing in the request does.
 *
 * Answers: 200 {ok:true}; 400 {ok:false,error} (shown to the visitor); 404 switched off or no
 * such form; 413 too large; 429 too many; 500 something failed here.
 */
const MAX_BYTES = 30_000;
const tooMany = rateLimiter(5, 10 * 60_000);

type Params = { params: Promise<{ business: string; form: string }> };

async function door(request: Request, params: Params['params']) {
  const { business, form } = await params;
  const open = await formDoor(business, form);
  const origin = originOf(request);
  if (!open || !origin || !open.origins.includes(origin)) return null;
  return { business, form, headers: corsHeaders(origin, 'POST, OPTIONS') };
}

/** The browser asks first ("may this page post here?"). */
export async function OPTIONS(request: Request, { params }: Params) {
  const open = await door(request, params);
  if (!open) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(null, { status: 204, headers: open.headers });
}

export async function POST(request: Request, { params }: Params) {
  const open = await door(request, params);
  if (!open) return new NextResponse('Not found', { status: 404 });
  const reply = (body: Record<string, unknown>, status: number) => NextResponse.json(body, { status, headers: { ...open.headers, 'Cache-Control': 'no-store' } });

  if (tooMany(request, Date.now())) return reply({ ok: false, error: 'Too many requests. Please try again in a few minutes or call us.' }, 429);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return reply({ ok: false, error: 'That request is too large.' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ ok: false, error: 'That request could not be read.' }, 400);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return reply({ ok: false, error: 'That request could not be read.' }, 400);
  // A hidden field no person fills in: a bot that does gets "ok" and nothing is saved.
  const trap = (body as Record<string, unknown>).website;
  if (typeof trap === 'string' && trap.trim() !== '') return reply({ ok: true }, 200);

  try {
    await runFormIntake({ businessSlug: open.business, form: open.form, body });
    return reply({ ok: true }, 200);
  } catch (error) {
    if (error instanceof ValidationError) return reply({ ok: false, error: error.message }, 400);
    if (error instanceof NotFoundError) return new NextResponse('Not found', { status: 404 });
    await logServerError(error, { source: `form ${open.business}/${open.form}` });
    return reply({ ok: false, error: 'Something went wrong on our side. Please call us.' }, 500);
  }
}
