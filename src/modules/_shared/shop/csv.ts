/**
 * Shopify's own CSV exports (Orders › Export, Customers › Export), for a store that is not
 * connected yet. No database code here (csv.test.ts).
 */
import Papa from 'papaparse';
import { ValidationError } from '@/core/errors';
import { orderKey } from './text';
import type { RiskLevel, ShopLine, ShopProperty, SourceCustomer, SourceOrder, SyncProblem } from './types';

type Read<T> = { rows: T[]; problems: SyncProblem[] };
type Cells = { row: number; get: (heading: string) => string };

const MAX_ROWS = 50_000;

function readTable(text: string, needed: string[], what: string): Cells[] {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' });
  const [head, ...body] = parsed.data;
  const headings = (head ?? []).map((h) => h.trim().toLowerCase());
  const missing = needed.filter((n) => !headings.includes(n.toLowerCase()));
  if (missing.length) throw new ValidationError(`This is not ${what}: it has no “${missing[0]}” column.`);
  if (body.length > MAX_ROWS) throw new ValidationError('That file is too long to read at once.');
  return body.map((cells, index) => ({
    row: index + 2,
    // A leading ' is how Shopify (and spreadsheets) keep ids and phone numbers as text.
    get: (heading) => (cells[headings.indexOf(heading.toLowerCase())] ?? '').trim().replace(/^'/, ''),
  }));
}

/** "$1,234.50" → 123450; nothing readable → 0. */
function toCents(text: string): number {
  const value = Number(text.replace(/[$,\s]/g, ''));
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

/** "2026-08-19 14:03:11 -0400". */
function toMoment(text: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s*(Z|[+-]\d{2}:?\d{2})?/.exec(text);
  if (!match) return null;
  const zone = match[3] ? match[3].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2') : 'Z';
  const at = new Date(`${match[1]}T${match[2]}${zone}`);
  return Number.isNaN(at.getTime()) ? null : at;
}

const orNull = (text: string): string | null => text || null;
const digitsOrNull = (text: string): string | null => (/^\d+$/.test(text) ? text : null);
const RISKS: RiskLevel[] = ['low', 'medium', 'high'];

/** "Cornell Bigger Bed - Full Year / Mid" → title and variant. */
export function splitLineName(name: string): { title: string; variant: string | null } {
  const at = name.indexOf(' - ');
  return at === -1 ? { title: name, variant: null } : { title: name.slice(0, at), variant: name.slice(at + 3) };
}

/**
 * "Carrier: UPS·Room number: 212", the way Shopify's order page writes a line's answers. Shopify's own
 * export leaves them out; a "Lineitem properties" column added to it is read here.
 */
export const readProperties = (text: string): ShopProperty[] =>
  text.split('·').flatMap((part) => {
    const at = part.indexOf(':');
    const [key, value] = [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    return at > 0 && key && value ? [{ key, value }] : [];
  });

function toLine(c: Cells): ShopLine | null {
  const name = c.get('Lineitem name');
  if (!name) return null;
  const quantity = Math.max(0, Math.trunc(Number(c.get('Lineitem quantity')) || 0));
  return { lineId: null, ...splitLineName(name), quantity, currentQuantity: quantity, netCents: toCents(c.get('Lineitem price')) * quantity - toCents(c.get('Lineitem discount')), properties: readProperties(c.get('Lineitem properties')) };
}

function toOrder(c: Cells, orderNumber: string, placedAt: Date): SourceOrder {
  const risk = c.get('Risk Level').toLowerCase() as RiskLevel;
  const ship = { name: orNull(c.get('Shipping Name')), company: orNull(c.get('Shipping Company')), address1: orNull(c.get('Shipping Address1') || c.get('Shipping Street')), address2: orNull(c.get('Shipping Address2')), city: orNull(c.get('Shipping City')), province: orNull(c.get('Shipping Province')), zip: orNull(c.get('Shipping Zip')), phone: orNull(c.get('Shipping Phone')) };
  return {
    orderNumber,
    shopifyId: digitsOrNull(c.get('Id')),
    placedAt,
    financialStatus: c.get('Financial Status').toLowerCase().replace(/\s+/g, '_') || 'paid',
    fulfillmentStatus: c.get('Fulfillment Status').toLowerCase().replace(/\s+/g, '_') || 'unfulfilled',
    fulfilledAt: toMoment(c.get('Fulfilled at')),
    canceledAt: toMoment(c.get('Cancelled at')),
    discountCents: toCents(c.get('Discount Amount')),
    shippingCents: toCents(c.get('Shipping')),
    taxCents: toCents(c.get('Taxes')),
    totalCents: toCents(c.get('Total')),
    refundedCents: toCents(c.get('Refunded Amount')),
    customer: null,
    buyerName: orNull(c.get('Billing Name')) ?? ship.name,
    buyerEmail: orNull(c.get('Email').toLowerCase()),
    buyerPhone: orNull(c.get('Phone')) ?? ship.phone ?? orNull(c.get('Billing Phone')),
    shipTo: Object.values(ship).some(Boolean) ? ship : null,
    shippingMethod: orNull(c.get('Shipping Method')),
    note: orNull(c.get('Notes')),
    tags: c.get('Tags').split(',').map((t) => t.trim()).filter(Boolean),
    risk: RISKS.includes(risk) ? risk : null,
    lines: [],
  };
}

/** Shopify writes one row per line item; only an order's first row holds the order's own details. */
export function parseOrdersCsv(text: string): Read<SourceOrder> {
  const problems: SyncProblem[] = [];
  const orders = new Map<string, SourceOrder>();
  for (const c of readTable(text, ['Name', 'Created at', 'Lineitem name', 'Total'], 'Shopify’s orders export')) {
    const orderNumber = orderKey(c.get('Name'));
    if (!orderNumber) {
      problems.push({ row: c.row, message: 'No order number, so it was left out.' });
      continue;
    }
    if (!orders.has(orderNumber)) {
      const placedAt = toMoment(c.get('Created at'));
      if (!placedAt) {
        problems.push({ row: c.row, message: `Order ${orderNumber}: no date, so it was left out.` });
        continue;
      }
      orders.set(orderNumber, toOrder(c, orderNumber, placedAt));
    }
    const order = orders.get(orderNumber)!;
    const line = toLine(c);
    if (line) orders.set(orderNumber, { ...order, lines: [...order.lines, line] });
  }
  return { rows: [...orders.values()], problems };
}

export function parseCustomersCsv(text: string): Read<SourceCustomer> {
  const problems: SyncProblem[] = [];
  const rows = readTable(text, ['Customer ID', 'First Name', 'Last Name', 'Email'], 'Shopify’s customers export').flatMap((c): SourceCustomer[] => {
    const shopifyId = digitsOrNull(c.get('Customer ID'));
    if (!shopifyId) {
      problems.push({ row: c.row, message: 'No customer ID, so it was left out.' });
      return [];
    }
    return [{ shopifyId, firstName: c.get('First Name'), lastName: c.get('Last Name'), email: orNull(c.get('Email').toLowerCase()), phone: orNull(c.get('Phone') || c.get('Default Address Phone')), note: orNull(c.get('Note')) }];
  });
  return { rows, problems };
}
