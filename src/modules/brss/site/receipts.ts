/**
 * The itemised receipts on the order page (BRSS_View_OrderReceipts, BRSS_View_Receipt): every charge
 * on the order with the lines it paid for, grouped by what was charged.
 */
import { ARTICLE_TYPE_LABELS, TIME_ZONE } from '../constants';
import type { OrderLine, Payment } from '../services/orders';
import { html, raw, usd, type Html } from './html';
import type { OwnOrder } from './my-orders';

const paidFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** "Dec 5, 2026 at 3:04 PM" */
function paidAtText(at: Date): string {
  const part = Object.fromEntries(paidFormat.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.month} ${part.day}, ${part.year} at ${part.hour}:${part.minute} ${part.dayPeriod}`;
}

/** A short number to quote on the phone; the old system's payments had their own. */
export const paymentNumber = (payment: Pick<Payment, 'id'>): string => `P-${payment.id.slice(0, 8).toUpperCase()}`;

const METHODS: Record<Payment['method'], string> = { card: 'Card', cash: 'Cash', check: 'Check', other: 'Other' };
const cardText = (p: Payment) => (p.cardBrand || p.cardLast4 ? [p.cardBrand, p.cardLast4 ? `ending ${p.cardLast4}` : null].filter(Boolean).join(' ') : METHODS[p.method]);

type Shown = { title: string; subtitle: string; amountCents: number; count: number };
export type ReceiptGroup = { label: string; amountCents: number; count: number; lines: Shown[] };

const abbreviate = (text: string, most = 80) => (text.length > most ? `${text.slice(0, most - 3)}...` : text);

function shownLine(line: OrderLine, label: string, data: Pick<OwnOrder, 'articles' | 'catalog'>): Shown {
  const article = data.articles.find((a) => a.id === line.articleId);
  const quantity = line.quantityHundredths / 100;
  const product = article?.productId ? data.catalog.byId.get(article.productId)?.name : null;
  const itemType = article ? [ARTICLE_TYPE_LABELS[article.type], product && product !== label ? product : null].filter(Boolean).join(' · ') : '';
  const said = article ? (article.description ?? '') : line.description === label ? '' : line.description;
  const base = abbreviate(said) || itemType || label;
  const many = quantity > 1;
  const subtitle = [said && itemType ? itemType : null, article?.articleNumber, many ? `${usd(line.unitPriceCents)} each` : null].filter(Boolean).join(' · ');
  return { title: many ? `${quantity} × ${base}` : base, subtitle, amountCents: line.totalCents, count: quantity };
}

export function receiptGroups(payment: Pick<Payment, 'lineIds'>, data: Pick<OwnOrder, 'lines' | 'articles' | 'catalog'>): ReceiptGroup[] {
  const groups = new Map<string, ReceiptGroup>();
  for (const line of data.lines.filter((l) => payment.lineIds?.includes(l.id))) {
    const label = (line.productId ? data.catalog.byId.get(line.productId)?.name : null)?.replace(/^\*\s*/, '') || line.description || 'Other';
    const shown = shownLine(line, label, data);
    const group = groups.get(label) ?? { label, amountCents: 0, count: 0, lines: [] };
    groups.set(label, { label, amountCents: group.amountCents + shown.amountCents, count: group.count + shown.count, lines: [...group.lines, shown] });
  }
  return [...groups.values()];
}

const STYLES = raw(`<style>
.brss-rcpt {background:#fff;border:1px solid #E7E1DC;border-radius:12px;overflow:hidden;margin:0 0 20px;color:#1C1715;max-width:640px;}
.brss-rcpt * {box-sizing:border-box;}
.brss-rcpt-bar {height:5px;background:#B31B1B;}
.brss-rcpt-head {display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 24px;padding:20px 22px 16px;}
.brss-rcpt-logo {display:block;width:62px;height:auto;margin:0 0 14px;}
.brss-rcpt-eyebrow {font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#B31B1B;}
.brss-rcpt-total {font-size:32px;line-height:1.1;font-weight:700;letter-spacing:-.02em;margin-top:6px;}
.brss-rcpt-paid {font-size:14px;color:#6B625D;margin-top:4px;}
.brss-rcpt-meta {display:flex;gap:10px;}
.brss-rcpt-chip {background:#FAF8F6;border-radius:8px;padding:8px 12px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#6B625D;}
.brss-rcpt-chip b {display:block;font-size:14px;letter-spacing:0;text-transform:none;color:#1C1715;margin-top:2px;}
.brss-rcpt-body {padding:0 22px 18px;}
.brss-rcpt-label {font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#6B625D;margin:4px 0 2px;}
.brss-rcpt-group {border-top:1px solid #ECE6E1;padding:12px 0 8px;}
.brss-rcpt-row {display:flex;justify-content:space-between;align-items:baseline;gap:16px;}
.brss-rcpt-row .amt {white-space:nowrap;font-variant-numeric:tabular-nums;}
.brss-rcpt-group-head {font-weight:700;font-size:15px;}
.brss-rcpt-count {font-weight:400;font-size:13px;color:#6B625D;margin-left:6px;}
.brss-rcpt-item {padding:4px 0 4px 12px;font-size:14px;}
.brss-rcpt-item .amt {color:#6B625D;}
.brss-rcpt-sub {font-size:12px;color:#6B625D;}
.brss-rcpt-note {border-top:1px solid #ECE6E1;padding:12px 0;font-size:14px;color:#6B625D;}
.brss-rcpt-totals {border-top:1px solid #ECE6E1;padding-top:6px;margin-top:4px;}
.brss-rcpt-totals .brss-rcpt-row {font-size:14px;color:#6B625D;padding-top:6px;}
.brss-rcpt-totals .grand {font-size:17px;font-weight:700;color:#1C1715;padding-top:12px;}
</style>`);

const row = (label: string, amount: string, cls = '') => html`<div class="brss-rcpt-row${cls}"><span>${label}</span><span class="amt">${amount}</span></div>`;

function receipt(payment: Payment, data: OwnOrder): Html {
  const groups = receiptGroups(payment, data);
  const other = payment.subtotalCents == null ? 0 : payment.subtotalCents - groups.reduce((sum, g) => sum + g.amountCents, 0);
  return html`<div class="brss-rcpt"><div class="brss-rcpt-bar"></div>
<div class="brss-rcpt-head">
<div><img class="brss-rcpt-logo" src="/brss/site/receipt-logo.png" alt="Big Red Shipping &amp; Storage" /><div class="brss-rcpt-eyebrow">Receipt</div><div class="brss-rcpt-total">${usd(payment.amountCents)}</div><div class="brss-rcpt-paid">Paid ${paidAtText(payment.paidAt)} · ${cardText(payment)}</div></div>
<div class="brss-rcpt-meta"><div class="brss-rcpt-chip">Order<b>${data.order.orderNumber}</b></div><div class="brss-rcpt-chip">Receipt no.<b>${paymentNumber(payment)}</b></div></div>
</div>
<div class="brss-rcpt-body">
<div class="brss-rcpt-label">What you paid for</div>
${groups.map(
  (g) => html`<div class="brss-rcpt-group"><div class="brss-rcpt-row brss-rcpt-group-head"><span>${g.label}<span class="brss-rcpt-count">${g.count} ${g.count === 1 ? 'item' : 'items'}</span></span><span class="amt">${usd(g.amountCents)}</span></div>
${g.lines.map((l) => html`<div class="brss-rcpt-row brss-rcpt-item"><span>${l.title}${l.subtitle ? html`<div class="brss-rcpt-sub">${l.subtitle}</div>` : null}</span><span class="amt">${usd(l.amountCents)}</span></div>`)}</div>`,
)}
${groups.length > 0 && other > 1 ? html`<div class="brss-rcpt-group"><div class="brss-rcpt-row brss-rcpt-group-head"><span>Other charges on this order</span><span class="amt">${usd(other)}</span></div></div>` : null}
${groups.length === 0 ? html`<div class="brss-rcpt-note">The item list isn't available for this payment, which was made before itemised receipts.</div>` : null}
<div class="brss-rcpt-totals">
${payment.subtotalCents == null ? null : html`${row('Subtotal', usd(payment.subtotalCents))}${payment.discountCents ? row('Discount', `-${usd(payment.discountCents)}`) : null}${row('Tax', usd(payment.taxCents ?? 0))}${payment.tipCents ? row('Tip', usd(payment.tipCents)) : null}`}
${row('Total paid', usd(payment.amountCents), ' grand')}
${payment.refundedCents > 0 ? row('Refunded', `-${usd(payment.refundedCents)}`) : null}
</div></div></div>`;
}

export function receipts(data: OwnOrder): Html | null {
  const charges = data.payments.filter((p) => p.kind === 'charge');
  if (charges.length === 0) return null;
  return html`<h3>Receipts</h3><p style="opacity:.75;margin:0 0 12px;">Every card charge on this order, with exactly what it paid for.</p>${STYLES}${charges.map((p) => receipt(p, data))}<br />`;
}

const KINDS: Record<Payment['kind'], string> = { charge: 'Charge', authorize: 'Authorize', zero: 'No charge' };

export function cardTransactions(data: OwnOrder): Html | null {
  if (data.payments.length === 0) return null;
  return html`<h3>Card transactions</h3><div class="data-table-scroll"><table class="data-table"><colgroup span="4"><col width="25%" /><col width="20%" /><col width="40%" /><col /></colgroup>
<thead><tr><th scope="col">ID</th><th scope="col">Type</th><th scope="col">Card</th><th scope="col">Amount</th></tr></thead>
<tbody>${data.payments.map((p) => html`<tr><td class="title">${paymentNumber(p)}</td><td>${KINDS[p.kind]}</td><td>${p.cardLast4 ? html`${p.cardBrand}&nbsp;&nbsp;&nbsp;[ ****${p.cardLast4} ]` : METHODS[p.method]}</td><td>${usd(p.amountCents)}</td></tr>`)}</tbody></table></div><br /><br />`;
}
