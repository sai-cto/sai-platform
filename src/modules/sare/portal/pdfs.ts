/** A payment receipt and a lease's account statement, as letter-size PDFs made when asked for. */
import { PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, textWidth, wrapText, type FontName, type PdfPage, type Rgb } from '@/core/documents/pdf-writer';
import { formatDay, formatMoney } from '@/ui/format';
import type { Resident, ResidentLease } from './access';
import type { Balance } from './balance';
import { payerScope } from './balance';
import { dayInZone } from '../rules';
import type { HistoryLine, RentPayment } from './payments';

const M = 54;
const RIGHT = PAGE_WIDTH - M;
const RED: Rgb = [218, 34, 41];
const INK: Rgb = [28, 25, 23];
const MUTED: Rgb = [105, 99, 94];
const AUTHOR = 'Student Agencies Real Estate';

function head(page: PdfPage, title: string): void {
  page.rect(0, 0, PAGE_WIDTH, 6, RED);
  page.text(M, 44, AUTHOR, { font: 'bold', size: 12, color: INK });
  page.text(M, 60, '409 College Avenue, Ithaca, NY 14850', { size: 9, color: MUTED });
  page.textRight(RIGHT, 44, title, { font: 'bold', size: 12, color: INK });
}

/** "A101" → "Apartment A101"; a shop or a name that already says what it is stays as it is. */
export const unitLabel = (lease: Pick<ResidentLease, 'unit' | 'property'>): string => (lease.property.kind === 'residential' && !/[a-z]{3}/i.test(lease.unit.name) ? `Apartment ${lease.unit.name}` : lease.unit.name);

function facts(page: PdfPage, y: number, rows: [string, string][]): number {
  for (const [label, value] of rows) {
    page.text(M, y, label, { size: 10, color: MUTED });
    const lines = wrapText(value, 'regular', 10, RIGHT - M - 150);
    lines.forEach((line, i) => page.text(M + 150, y + i * 14, line, { size: 10, color: INK }));
    y += Math.max(1, lines.length) * 14 + 8;
    page.line(M, y - 4, RIGHT, y - 4, { color: [231, 229, 228] });
    y += 4;
  }
  return y;
}

export function receiptPdf(r: Resident, lease: ResidentLease, payment: RentPayment): Uint8Array {
  const doc = new PdfDocument({ title: `Receipt ${payment.number}`, author: AUTHOR });
  const page = doc.addPage();
  head(page, 'Payment receipt');
  const total = payment.amountCents + payment.feeCents;
  page.text(M, 112, formatMoney(total), { font: 'bold', size: 30, color: INK });
  page.text(M, 150, `Paid ${formatDay(dayInZone(payment.submittedAt))}`, { size: 11, color: MUTED });
  const rows: [string, string][] = [
    ['Receipt', payment.number],
    ['Paid by', r.name],
    ['For', `${unitLabel(lease)}, ${lease.property.name}`],
    ['Paid from', payment.methodLabel],
    ['To your balance', formatMoney(payment.amountCents)],
    ['Processing fee', payment.feeCents ? formatMoney(payment.feeCents) : 'None'],
    ['Total charged', formatMoney(total)],
  ];
  if (payment.settledAt) rows.push(['Cleared', formatDay(dayInZone(payment.settledAt))]);
  if (payment.refundedCents) rows.push(['Refunded', formatMoney(payment.refundedCents + (payment.status === 'refunded' ? payment.feeCents : 0))]);
  if (payment.status === 'returned') rows.push(['Status', `Returned by the bank: ${payment.failureReason ?? ''}`]);
  const y = facts(page, 188, rows);
  page.text(M, y + 10, 'Keep this receipt for your records. Questions? Message us in the resident portal.', { size: 9, color: MUTED });
  return doc.toBytes();
}

const COLS = { day: M, what: M + 78, charge: RIGHT - 150, payment: RIGHT - 72, balance: RIGHT };

function cut(text: string, font: FontName, size: number, width: number): string {
  if (textWidth(text, font, size) <= width) return text;
  let out = text;
  while (out.length > 1 && textWidth(`${out}…`, font, size) > width) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

function tableHead(page: PdfPage, y: number): number {
  const opts = { font: 'bold' as const, size: 8.5, color: MUTED };
  page.text(COLS.day, y, 'Date', opts);
  page.text(COLS.what, y, 'Description', opts);
  page.textRight(COLS.charge, y, 'Charge', opts);
  page.textRight(COLS.payment, y, 'Payment', opts);
  page.textRight(COLS.balance, y, 'Balance', opts);
  page.line(M, y + 14, RIGHT, y + 14, { width: 0.8, color: INK });
  return y + 22;
}

export function statementPdf(r: Resident, lease: ResidentLease, history: HistoryLine[], balance: Balance, day: string): Uint8Array {
  const doc = new PdfDocument({ title: `Statement, ${unitLabel(lease)}`, author: AUTHOR });
  let page = doc.addPage();
  head(page, 'Account statement');
  let y = facts(page, 100, [
    ['Resident', r.name],
    ['Home', `${unitLabel(lease)}, ${lease.property.name}`],
    ['Lease', `${formatDay(lease.startDate)} to ${formatDay(lease.endDate)}`],
    ['Statement date', formatDay(day)],
    ['Shows', payerScope(lease) ? 'Your share of this lease' : 'Everyone on this lease together'],
    ['Due now', formatMoney(balance.dueCents)],
  ]);
  if (balance.pendingCents) y = facts(page, y, [['Payments on their way', formatMoney(balance.pendingCents)]]);
  y = tableHead(page, y + 14);
  let running = 0;
  for (const line of [...history].reverse()) {
    if (y > PAGE_HEIGHT - 70) {
      page = doc.addPage();
      head(page, 'Account statement');
      y = tableHead(page, 96);
    }
    running += line.kind === 'charge' ? line.amountCents : -line.amountCents;
    page.text(COLS.day, y, formatDay(line.day), { size: 9, color: INK });
    page.text(COLS.what, y, cut(line.description, 'regular', 9, COLS.charge - COLS.what - 70), { size: 9, color: INK });
    page.textRight(line.kind === 'charge' ? COLS.charge : COLS.payment, y, formatMoney(line.amountCents), { size: 9, color: INK });
    page.textRight(COLS.balance, y, formatMoney(running), { size: 9, color: INK });
    y += 17;
  }
  if (!history.length) page.text(M, y, 'No charges or payments yet.', { size: 10, color: MUTED });
  doc.pages.forEach((p, i) => p.textRight(RIGHT, PAGE_HEIGHT - 36, `Page ${i + 1} of ${doc.pages.length}`, { size: 8, color: MUTED }));
  return doc.toBytes();
}
