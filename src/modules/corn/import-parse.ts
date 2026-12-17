/**
 * Reading the three files a manager can bring in, with no database code (import-parse.test.ts):
 *   - the "Dedication Orders" Google Sheet (a CSV download, or cells pasted from the sheet);
 *   - the dedication form's answers (a CSV download of the responses);
 *   - Shopify's own "Export orders" CSV, for ads and sales until Shopify is connected.
 *
 * Columns are found by their heading, in any order. A row that cannot be used is reported with its
 * number and the reason; it never stops the rest.
 */
import Papa from 'papaparse';
import { ValidationError } from '@/core/errors';
import type { PageSize } from './schema';
import { designHelpOf, localDay, orderKey, parseSize, parseYesNo, productKind } from './rules';
import type { FormAnswer, ImportProblem, OrderLine } from './types';

export const MAX_ROWS = 20_000;
/** Far above any real dedication; keeps one strange answer from slowing every page it is on. */
const MAX_ANSWER = 10_000;
const TIME_ZONE = 'America/New_York';
const ZONE_HOURS: Record<string, number> = { EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };

type Cells = { row: number; get: (column: string) => string };
type ColumnTests = Record<string, RegExp[]>;

const clean = (text: string | undefined) => (text ?? '').replace(/ /g, ' ').trim();

function readTable(text: string): { headings: string[]; rows: string[][] } {
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' });
  const broken = parsed.errors.find((e) => e.type === 'Quotes');
  // Reading on would fold the rest of the file into one cell and lose its rows without a word.
  if (broken) throw new ValidationError(`Around row ${(broken.row ?? 0) + 1}, a quotation mark never closes, so the rows after it cannot be read. Nothing was changed. Download the file again as .csv and choose that file.`);
  const [headings, ...rows] = parsed.data;
  if (!headings || rows.length === 0) throw new ValidationError('That has no rows. Copy or download the whole sheet, headings included.');
  if (rows.length > MAX_ROWS) throw new ValidationError(`That has more than ${MAX_ROWS.toLocaleString('en-US')} rows.`);
  return { headings: headings.map(clean), rows };
}

/** Finds each column by heading; the first pattern that matches wins, and a heading is used once. */
function findColumns(headings: string[], tests: ColumnTests): Map<string, number> {
  const used = new Set<number>();
  const found = new Map<string, number>();
  for (const [name, patterns] of Object.entries(tests)) {
    for (const pattern of patterns) {
      const at = headings.findIndex((h, i) => !used.has(i) && pattern.test(h));
      if (at === -1) continue;
      used.add(at);
      found.set(name, at);
      break;
    }
  }
  return found;
}

const cellsOf = (row: string[], index: number, columns: Map<string, number>): Cells => ({
  // +2: the first row under the headings is row 2 in the spreadsheet.
  row: index + 2,
  get: (column) => clean(columns.has(column) ? row[columns.get(column)!] : ''),
});

function requireColumns(columns: Map<string, number>, needed: Record<string, string>, what: string): void {
  const missing = Object.entries(needed).filter(([key]) => !columns.has(key)).map(([, label]) => `"${label}"`);
  if (missing.length) throw new ValidationError(`This does not look like ${what}: no ${missing.join(' or ')} column. The first row must be the headings.`);
}

// ---- dates ---------------------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number | string) => String(n).padStart(2, '0');

/** "2026-11-13…", "11/13/2026 …", "Nov 13, 2026": the calendar day, or null. */
export function parseDay(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(value);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(value);
  const words = /^(?:[a-z]{3,9},?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(value);
  let day: string | null = null;
  if (iso) day = `${iso[1]}-${pad(iso[2])}-${pad(iso[3])}`;
  else if (us) day = `${us[3].length === 2 ? `20${us[3]}` : us[3]}-${pad(us[1])}-${pad(us[2])}`;
  else if (words && MONTHS.includes(words[1].toLowerCase())) day = `${words[3]}-${pad(MONTHS.indexOf(words[1].toLowerCase()) + 1)}-${pad(words[2])}`;
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null;
}

/** How far a time zone is ahead of UTC at a moment, in milliseconds. */
function zoneOffset(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - at.getTime();
}

/** A date and time as Google or Shopify writes it. Without its own offset it is Ithaca time. */
export function parseMoment(text: string): Date | null {
  const day = parseDay(text);
  if (!day) return null;
  const clock = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i.exec(text);
  let hour = clock ? Number(clock[1]) : 12;
  const meridiem = clock?.[4]?.toLowerCase();
  if (meridiem) hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  const wall = new Date(`${day}T${pad(hour)}:${clock?.[2] ?? '00'}:${clock?.[3] ?? '00'}Z`);
  if (Number.isNaN(wall.getTime())) return null;
  if (/T[\d:.]+Z$/.test(text.trim())) return wall;
  const offset = /\d{2}:\d{2}(?::\d{2})?\s*([+-])(\d{2}):?(\d{2})$/.exec(text.trim());
  if (offset) return new Date(wall.getTime() - (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000);
  // Google writes the zone of the day the file is downloaded ("PM EST" in winter, "PM EDT" in
  // summer) on every row, so it has to be read: the same answer must always be the same moment.
  const zone = /\b(?:([ECMP][SD]T)|(?:GMT|UTC)(?:([+-]\d{1,2})(?::?(\d{2}))?)?)$/i.exec(text.trim());
  if (zone) {
    const hours = zone[1] ? ZONE_HOURS[zone[1].toUpperCase()] : Number(zone[2] ?? 0);
    const minutes = Number(zone[3] ?? 0) * (hours < 0 ? -1 : 1);
    return new Date(wall.getTime() - (hours * 60 + minutes) * 60_000);
  }
  return new Date(wall.getTime() - zoneOffset(wall, TIME_ZONE));
}

/** The day something happened in Ithaca: "2026-11-16T00:34:10Z" is still the evening of the 15th. */
export function parseLocalDay(text: string): string | null {
  const moment = /T\d{1,2}:\d{2}/.test(text) ? parseMoment(text) : null;
  return moment ? localDay(moment, TIME_ZONE) : parseDay(text);
}

/** A "done" column of the sheet, which holds a date, "Yes", a tick, or nothing. */
export function parseMark(text: string): { done: boolean; on: string | null } {
  const on = parseDay(text);
  return { done: on !== null || parseYesNo(text) === true, on };
}

export function parseCents(text: string): number | null {
  const value = text.replace(/[$,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(value) ? Math.round(Number(value) * 100) : null;
}

const emailOf = (text: string): string | null => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text.toLowerCase() : null);

// ---- the Dedication Orders sheet -----------------------------------------------------------------

export type SheetDedication = {
  row: number;
  orderNumber: string;
  paidOn: string | null;
  buyerName: string | null;
  buyerEmail: string | null;
  product: string | null;
  size: PageSize | null;
  designHelp: boolean | null;
  /** Null when the file has no such column. */
  emailSent: boolean | null;
  emailSentOn: string | null;
  reminderSent: boolean | null;
  reminderSentOn: string | null;
  sheetSaysSubmitted: boolean;
  formSubmittedOn: string | null;
};

const SHEET_COLUMNS: ColumnTests = {
  order: [/^order\s*(#|no\.?|number|name)?$/i, /\border\b/i],
  paid: [/^paid/i, /\bdate\b/i],
  email: [/buyer.*e-?mail/i, /^e-?mail$/i, /customer.*e-?mail/i],
  name: [/buyer.*name/i, /customer/i, /^name$/i],
  product: [/product/i, /^item/i],
  size: [/size/i],
  help: [/design/i, /assist/i],
  sent: [/e-?mail\s*sent/i],
  submitted: [/form/i, /submitted/i],
  reminder: [/reminder/i],
};

export function parseSheet(text: string): { rows: SheetDedication[]; problems: ImportProblem[] } {
  const { headings, rows } = readTable(text);
  const columns = findColumns(headings, SHEET_COLUMNS);
  requireColumns(columns, { order: 'Order #', submitted: 'Form submitted' }, 'the Dedication Orders sheet');
  const problems: ImportProblem[] = [];
  const out: SheetDedication[] = [];
  rows.forEach((cells, index) => {
    const c = cellsOf(cells, index, columns);
    const orderNumber = orderKey(c.get('order'));
    if (!orderNumber) {
      problems.push({ row: c.row, message: 'No order number, so it was left out.' });
      return;
    }
    const paid = c.get('paid');
    const paidOn = parseLocalDay(paid);
    if (paid && !paidOn) problems.push({ row: c.row, message: `Order ${orderNumber}: the paid date "${paid.slice(0, 40)}" is not a date. The rest was read.` });
    const size = parseSize(c.get('size')) ?? parseSize(c.get('product'));
    if (!size) problems.push({ row: c.row, message: `Order ${orderNumber}: no size found. The rest was read.` });
    const sent = parseMark(c.get('sent'));
    const reminder = parseMark(c.get('reminder'));
    const submitted = parseMark(c.get('submitted'));
    out.push({
      row: c.row,
      orderNumber,
      paidOn,
      buyerName: c.get('name') || null,
      buyerEmail: emailOf(c.get('email')),
      product: c.get('product') || null,
      size,
      designHelp: parseYesNo(c.get('help')),
      emailSent: columns.has('sent') ? sent.done : null,
      emailSentOn: sent.on,
      reminderSent: columns.has('reminder') ? reminder.done : null,
      reminderSentOn: reminder.on,
      sheetSaysSubmitted: submitted.done,
      formSubmittedOn: submitted.on,
    });
  });
  return { rows: out, problems };
}

// ---- the dedication form's answers ---------------------------------------------------------------

export type ParsedResponse = {
  row: number;
  responseKey: string;
  submittedAt: Date | null;
  orderNumberTyped: string | null;
  orderNumber: string | null;
  email: string | null;
  answers: FormAnswer[];
};

const FORM_COLUMNS: ColumnTests = {
  time: [/^timestamp$/i, /submitted at/i, /^date/i],
  order: [/order\s*(#|no\.?|number)/i],
  email: [/(parent|guardian).*e-?mail/i, /^e-?mail( address)?$/i, /e-?mail/i],
};

export function parseForm(text: string): { rows: ParsedResponse[]; problems: ImportProblem[] } {
  const { headings, rows } = readTable(text);
  const columns = findColumns(headings, FORM_COLUMNS);
  requireColumns(columns, { time: 'Timestamp', order: 'Order Number' }, 'the dedication form’s answers');
  const used = new Set([columns.get('time'), columns.get('order')]);
  const problems: ImportProblem[] = [];
  const out: ParsedResponse[] = [];
  rows.forEach((cells, index) => {
    const c = cellsOf(cells, index, columns);
    const submittedAt = parseMoment(c.get('time'));
    const typed = c.get('order');
    if (!submittedAt && !typed) {
      problems.push({ row: c.row, message: 'No time and no order number, so it was left out.' });
      return;
    }
    const orderNumber = orderKey(typed);
    out.push({
      row: c.row,
      responseKey: `${submittedAt?.toISOString() ?? c.get('time')}|${orderNumber ?? ''}|${c.get('email').toLowerCase()}`,
      submittedAt,
      orderNumberTyped: typed || null,
      orderNumber,
      email: emailOf(c.get('email')),
      answers: headings
        .map((question, at) => ({ question: question || `Question ${at + 1}`, answer: clean(cells[at]).slice(0, MAX_ANSWER), at }))
        .filter((a) => a.answer && !used.has(a.at))
        .map(({ question, answer }) => ({ answer, question })),
    });
  });
  return { rows: out, problems };
}

/** A link without the full stops and brackets of the sentence around it. (A loop: a pattern here can be made very slow.) */
function withoutTrailing(link: string): string {
  let end = link.length;
  while (end > 0 && '.)'.includes(link[end - 1])) end -= 1;
  return link.slice(0, end);
}

/** The web links in an answer (Google Forms lists uploaded photos as Drive links). */
export function linksIn(answer: string): string[] {
  return [...new Set((answer.match(/https:\/\/[^\s,;"'<>]+/g) ?? []).map(withoutTrailing).filter((link) => URL.canParse(link)))];
}

/** Is there more to the answer than its links? Then the words are shown too. */
export const hasWords = (answer: string): boolean => /[^\s,;]/.test(answer.replace(/https:\/\/[^\s,;"'<>]+/g, ''));

/** What a link is called on screen: the site it really goes to, whatever the rest of it says. */
export function linkLabel(link: string, number: number): string {
  const { hostname } = new URL(link);
  return ['drive.google.com', 'docs.google.com'].includes(hostname) ? `Open file ${number} in Google Drive` : `Open ${hostname}`;
}

// ---- Shopify's "Export orders" CSV ----------------------------------------------------------------

/** An order as either the CSV or the Shopify connection gives it. */
export type SourceOrder = {
  orderNumber: string;
  shopifyId: string | null;
  placedAt: Date;
  financialStatus: string;
  canceledAt: Date | null;
  totalCents: number;
  refundedCents: number;
  lines: OrderLine[];
  /** Units still on the order per line (refunded ones removed), when the source knows. */
  currentQuantities?: number[];
  /** Used only for the dedications and ads in the order; not kept on the order itself. */
  buyerName: string | null;
  buyerEmail: string | null;
};

const ORDER_COLUMNS: ColumnTests = {
  order: [/^name$/i],
  id: [/^id$/i],
  email: [/^email$/i],
  billing: [/^billing name$/i],
  shipping: [/^shipping name$/i],
  status: [/^financial status$/i],
  created: [/^created at$/i],
  paid: [/^paid at$/i],
  canceled: [/^cancell?ed at$/i],
  total: [/^total$/i],
  refunded: [/^refunded amount$/i],
  title: [/^lineitem name$/i],
  quantity: [/^lineitem quantity$/i],
  price: [/^lineitem price$/i],
  discount: [/^lineitem discount$/i],
};

/** "Cornellian Hoodie - M" → title and variant. The re-release's own title has the same dash. */
export function splitLineName(name: string): { title: string; variant: string | null } {
  if (/re-?release/i.test(name)) return { title: name, variant: null };
  const at = name.indexOf(' - ');
  return at === -1 ? { title: name, variant: null } : { title: name.slice(0, at), variant: name.slice(at + 3) };
}

export function makeLine(line: { title: string; variant: string | null; quantity: number; netCents: number; productId?: string | null }): OrderLine {
  const variant = line.variant && line.variant !== 'Default Title' ? line.variant : null;
  return { kind: productKind(line.title), title: line.title, variant, netCents: line.netCents, quantity: line.quantity, productId: line.productId ?? null };
}

export function parseOrders(text: string): { rows: SourceOrder[]; problems: ImportProblem[] } {
  const { headings, rows } = readTable(text);
  const columns = findColumns(headings, ORDER_COLUMNS);
  requireColumns(columns, { order: 'Name', created: 'Created at', title: 'Lineitem name' }, 'Shopify’s "Export orders" file');
  const problems: ImportProblem[] = [];
  // Shopify writes one row per line item; only an order's first row holds the order's own details.
  const orders = new Map<string, SourceOrder>();
  rows.forEach((cells, index) => {
    const c = cellsOf(cells, index, columns);
    const orderNumber = orderKey(c.get('order'));
    if (!orderNumber) {
      problems.push({ row: c.row, message: 'No order number, so it was left out.' });
      return;
    }
    const placedAt = parseMoment(c.get('created'));
    if (!orders.has(orderNumber)) {
      if (!placedAt) {
        problems.push({ row: c.row, message: `Order ${orderNumber}: no date, so it was left out.` });
        return;
      }
      orders.set(orderNumber, {
        orderNumber,
        shopifyId: /^\d+$/.test(c.get('id')) ? c.get('id') : null,
        placedAt,
        financialStatus: c.get('status').toLowerCase().replace(/\s+/g, '_') || 'paid',
        canceledAt: parseMoment(c.get('canceled')),
        totalCents: parseCents(c.get('total')) ?? 0,
        refundedCents: parseCents(c.get('refunded')) ?? 0,
        lines: [],
        buyerName: c.get('billing') || c.get('shipping') || null,
        buyerEmail: emailOf(c.get('email')),
      });
    }
    const order = orders.get(orderNumber)!;
    const name = c.get('title');
    if (!name) return;
    const quantity = Math.max(1, Math.trunc(Number(c.get('quantity')) || 1));
    const price = parseCents(c.get('price')) ?? 0;
    const line = makeLine({ ...splitLineName(name), quantity, netCents: price * quantity - (parseCents(c.get('discount')) ?? 0) });
    orders.set(orderNumber, { ...order, lines: [...order.lines, line] });
  });
  return { rows: [...orders.values()], problems };
}

// ---- the dedications and ads inside an order ------------------------------------------------------

/** The work an order brings: one entry per dedication and per ad bought. */
export function workIn(order: SourceOrder): { dedications: { product: string; size: PageSize | null; designHelp: boolean | null }[]; ads: { packageName: string }[] } {
  const units = order.lines.map((line, i) => ({ line, count: order.currentQuantities?.[i] ?? line.quantity }));
  const each = (kind: OrderLine['kind']) => units.filter((u) => u.line.kind === kind).flatMap((u) => Array.from({ length: u.count }, () => u.line));
  return {
    dedications: each('dedication').map((l) => ({ product: l.title, size: parseSize(l.variant) ?? parseSize(l.title), designHelp: designHelpOf(l.variant) })),
    ads: each('ad').map((l) => ({ packageName: l.variant ?? l.title })),
  };
}

const SOLD = new Set(['paid', 'partially_paid', 'partially_refunded']);

/** Is the order still money the Cornellian keeps? (Cancelled, refunded and unpaid orders are not.) */
export function isSold(order: { financialStatus: string; canceledAt: Date | null }): boolean {
  return SOLD.has(order.financialStatus) && order.canceledAt === null;
}

/** Cancelled, refunded in full or never charged: its dedications and ads are off. (Pending is not.) */
export function isCalledOff(order: { financialStatus: string; canceledAt: Date | null }): boolean {
  return order.canceledAt !== null || ['refunded', 'voided', 'expired'].includes(order.financialStatus);
}

/** Was a single dedication (or ad) refunded or removed while the rest of the order stands? */
export function hasRemoved(order: SourceOrder, kind: OrderLine['kind']): boolean {
  return order.lines.some((line, i) => line.kind === kind && (order.currentQuantities?.[i] ?? line.quantity) < line.quantity);
}
