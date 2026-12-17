/** Files of the portal: receipts and statements made on the spot, shared documents, repair photos. */
import { NotFoundError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { today } from '../services/portfolio';
import { ownLease, type Resident } from './access';
import { openDocument } from './documents';
import { requestPhoto } from './maintenance';
import { getPayment, leaseHistory, moneyFor } from './payments';
import { receiptPdf, statementPdf, unitLabel } from './pdfs';
import { currentSession } from './session';

type Found = { filename: string; contentType: string; bytes: Uint8Array };
/** Shown in the browser; anything else is only ever downloaded. */
const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

async function find(r: Resident, kind: string, id: string): Promise<Found> {
  if (!isUuid(id)) throw new NotFoundError();
  if (kind === 'document') return openDocument(r, id);
  if (kind === 'photo') return requestPhoto(r, id);
  if (kind === 'receipt') {
    const payment = await getPayment(r, id);
    if (!['succeeded', 'refunded', 'returned'].includes(payment.status)) throw new NotFoundError();
    return { filename: `receipt-${payment.number}.pdf`, contentType: 'application/pdf', bytes: receiptPdf(r, ownLease(r, payment.leaseId), payment) };
  }
  if (kind === 'statement') {
    const lease = ownLease(r, id);
    const [history, money] = await Promise.all([leaseHistory(r, lease), moneyFor(r, lease)]);
    return { filename: `statement-${unitLabel(lease)}-${today()}.pdf`, contentType: 'application/pdf', bytes: statementPdf(r, lease, history, money.balance, today()) };
  }
  throw new NotFoundError();
}

export function fileResponse({ filename, contentType, bytes }: Found): Response {
  const inline = INLINE.has(contentType);
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': inline ? contentType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Someone else's file and a file that never existed get the same answer. */
export async function portalFile(kind: string, id: string): Promise<Response> {
  const session = await currentSession();
  if (!session) return new Response('Sign in first', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  try {
    return fileResponse(await find(session.resident, kind, id));
  } catch (error) {
    if (error instanceof NotFoundError) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    throw error;
  }
}
