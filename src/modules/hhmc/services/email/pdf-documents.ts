/**
 * The estimate and invoice as branded, letter-size PDFs (attached to the customer emails). They
 * show what the customer sees online: line items, totals, the credit card fee, the deposit,
 * payments received and the balance due. Built from plain data so tests can check them.
 */
import { formatMoney, formatPhone } from '@/ui/format';
import { formatQty, SECTIONS, type SectionKey } from '../pricing';
import { HHMC_LOGO_JPEG_BASE64, HHMC_LOGO_SIZE } from './logo';
import { PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, type PdfPage, type FontName, type Rgb, rgbFromHex, textWidth, wrapText } from './pdf-writer';

export type PdfBrand = { color: string; header: string; footer: string; contact: string; businessName: string };
export type PdfLine = { section: SectionKey; name: string; unit: string; qtyHundredths: number; rateCents: number; totalCents: number; description?: string | null };
export type PdfParty = { name: string; email: string | null; phone: string | null };
type Fact = [string, string];
type TotalRow = { label: string; value: string; strong?: boolean; muted?: boolean };

export type EstimatePdfData = {
  brand: PdfBrand;
  estimateNumber: string;
  version: number;
  customer: PdfParty;
  facts: Fact[];
  lines: PdfLine[];
  totals: TotalRow[];
  scopeOfWork: string | null;
  valuation: string;
  termsTitle: string;
  termsBody: string;
  /** The moving contract link from Settings (SIGN-1). */
  termsUrl: string;
  signature: string;
  link: string | null;
};

export type InvoicePdfData = {
  brand: PdfBrand;
  invoiceNumber: string;
  void: boolean;
  customer: PdfParty;
  facts: Fact[];
  lines: PdfLine[];
  totals: TotalRow[];
  payments: string[];
  remarks: string | null;
  closing: string;
  link: string | null;
};

const MARGIN = 54; // 0.75 in
const RIGHT = PAGE_WIDTH - MARGIN;
const CONTENT = RIGHT - MARGIN;
const BOTTOM = PAGE_HEIGHT - 60; // leaves room for the footer
const INK: Rgb = [24, 24, 27];
const MUTED: Rgb = [82, 82, 91];
const RULE: Rgb = [212, 212, 216];
const LOGO_W = 150;
const LOGO_H = (LOGO_W * HHMC_LOGO_SIZE.height) / HHMC_LOGO_SIZE.width;

/** Writes down the page, starting a new page when the next block does not fit. */
class Layout {
  page: PdfPage;
  y: number;

  constructor(
    readonly doc: PdfDocument,
    private readonly continuation: string,
    private readonly accent: Rgb,
  ) {
    this.page = doc.addPage();
    this.y = MARGIN;
  }

  /** Makes sure `height` points fit on this page; otherwise continues on a new one. */
  room(height: number) {
    if (this.y + height <= BOTTOM) return;
    this.page = this.doc.addPage();
    this.page.rect(MARGIN, MARGIN - 18, CONTENT, 3, this.accent);
    this.page.text(MARGIN, MARGIN - 10, this.continuation, { size: 8, color: MUTED });
    this.y = MARGIN + 8;
  }

  paragraph(text: string, opts: { size?: number; font?: FontName; color?: Rgb; indent?: number; gap?: number } = {}) {
    const size = opts.size ?? 9.5;
    const lead = size * 1.35;
    const x = MARGIN + (opts.indent ?? 0);
    for (const line of wrapText(text, opts.font ?? 'regular', size, RIGHT - x)) {
      this.room(lead);
      this.page.text(x, this.y, line, { size, font: opts.font, color: opts.color ?? INK });
      this.y += lead;
    }
    this.y += opts.gap ?? 0;
  }

  heading(text: string) {
    this.room(40);
    this.y += 10;
    this.page.text(MARGIN, this.y, text, { font: 'bold', size: 11 });
    this.y += 16;
  }
}

function logoBytes(): Uint8Array {
  return Uint8Array.from(Buffer.from(HHMC_LOGO_JPEG_BASE64, 'base64'));
}

function header(l: Layout, brand: PdfBrand, title: string, number: string, accent: Rgb) {
  const p = l.page;
  p.image('Logo', MARGIN, MARGIN - 6, LOGO_W, LOGO_H);
  p.textRight(RIGHT, MARGIN, title.toUpperCase(), { font: 'bold', size: 20, color: accent });
  p.textRight(RIGHT, MARGIN + 26, number, { size: 10, color: MUTED });
  let y = MARGIN - 6 + LOGO_H + 6;
  if (brand.header) {
    p.text(MARGIN, y, brand.header, { font: 'bold', size: 9.5 });
    y += 13;
  }
  for (const line of wrapText(brand.contact, 'regular', 8.5, CONTENT)) {
    if (!line) continue;
    p.text(MARGIN, y, line, { size: 8.5, color: MUTED });
    y += 11;
  }
  y += 4;
  p.rect(MARGIN, y, CONTENT, 3, accent);
  l.y = y + 16;
}

function parties(l: Layout, customer: PdfParty, facts: Fact[]) {
  const colW = CONTENT / 2 - 10;
  const rightX = MARGIN + CONTENT / 2 + 10;
  const startY = l.y;
  const p = l.page;
  let left = startY;
  p.text(MARGIN, left, 'CUSTOMER', { font: 'bold', size: 8, color: MUTED });
  left += 13;
  for (const line of wrapText(customer.name || '—', 'bold', 11, colW)) {
    p.text(MARGIN, left, line, { font: 'bold', size: 11 });
    left += 14;
  }
  for (const v of [customer.email, customer.phone ? formatPhone(customer.phone) : null]) {
    if (!v) continue;
    p.text(MARGIN, left, v, { size: 9.5 });
    left += 13;
  }
  let right = startY;
  for (const [k, v] of facts) {
    const labelW = textWidth(`${k}: `, 'regular', 9.5);
    const lines = wrapText(v || '—', 'regular', 9.5, colW - labelW);
    p.text(rightX, right, `${k}:`, { size: 9.5, color: MUTED });
    lines.forEach((line, i) => p.text(rightX + labelW, right + i * 12.5, line, { size: 9.5 }));
    right += lines.length * 12.5 + 1.5;
  }
  l.y = Math.max(left, right) + 10;
}

const COL_QTY = RIGHT - 190;
const COL_RATE = RIGHT - 95;

function lineTable(l: Layout, lines: PdfLine[]) {
  const head = () => {
    l.room(40);
    const p = l.page;
    p.text(MARGIN, l.y, 'Item', { font: 'bold', size: 8.5, color: MUTED });
    p.textRight(COL_QTY, l.y, 'Qty', { font: 'bold', size: 8.5, color: MUTED });
    p.textRight(COL_RATE, l.y, 'Rate', { font: 'bold', size: 8.5, color: MUTED });
    p.textRight(RIGHT, l.y, 'Amount', { font: 'bold', size: 8.5, color: MUTED });
    l.y += 13;
    p.line(MARGIN, l.y, RIGHT, l.y, { width: 0.75, color: [161, 161, 170] });
    l.y += 5;
  };
  head();
  if (lines.length === 0) {
    l.paragraph('No items.', { color: MUTED });
    return;
  }
  for (const section of SECTIONS.filter((s) => lines.some((line) => line.section === s.key))) {
    l.room(34);
    l.y += 4;
    l.page.text(MARGIN, l.y, section.label.toUpperCase(), { font: 'bold', size: 8, color: MUTED });
    l.y += 13;
    for (const line of lines.filter((x) => x.section === section.key)) {
      const nameLines = wrapText(line.name, 'regular', 9.5, COL_QTY - MARGIN - 70);
      const descLines = line.description ? wrapText(line.description, 'regular', 8, COL_QTY - MARGIN - 70) : [];
      const height = nameLines.length * 12.5 + descLines.length * 10.5 + 5;
      const before = l.page;
      l.room(height);
      if (l.page !== before) head();
      const p = l.page;
      const top = l.y;
      nameLines.forEach((t, i) => p.text(MARGIN, top + i * 12.5, t, { size: 9.5 }));
      descLines.forEach((t, i) => p.text(MARGIN, top + nameLines.length * 12.5 + i * 10.5, t, { size: 8, color: MUTED }));
      p.textRight(COL_QTY, top, `${formatQty(line.qtyHundredths)} ${line.unit}`, { size: 9.5 });
      p.textRight(COL_RATE, top, formatMoney(line.rateCents), { size: 9.5 });
      p.textRight(RIGHT, top, formatMoney(line.totalCents), { size: 9.5 });
      l.y = top + height;
      p.line(MARGIN, l.y - 2, RIGHT, l.y - 2, { color: [228, 228, 231] });
    }
  }
}

function totalsBox(l: Layout, rows: TotalRow[]) {
  const width = 280;
  const x = RIGHT - width;
  l.y += 8;
  for (const row of rows) {
    const size = row.strong ? 10.5 : 9.5;
    const labelLines = wrapText(row.label, row.strong ? 'bold' : 'regular', size, width - 90);
    const height = labelLines.length * (size + 3) + (row.strong ? 6 : 3);
    l.room(height);
    const p = l.page;
    if (row.strong) {
      p.line(x, l.y, RIGHT, l.y, { width: 0.75, color: [161, 161, 170] });
      l.y += 4;
    }
    const color = row.muted ? MUTED : INK;
    labelLines.forEach((t, i) => p.text(x, l.y + i * (size + 3), t, { size, font: row.strong ? 'bold' : 'regular', color }));
    p.textRight(RIGHT, l.y, row.value, { size, font: row.strong ? 'bold' : 'regular', color });
    l.y += labelLines.length * (size + 3) + 3;
  }
  l.y += 6;
}

function linkBox(l: Layout, label: string, link: string, accent: Rgb) {
  const lines = wrapText(link, 'regular', 8.5, CONTENT - 20);
  const height = 24 + lines.length * 11;
  l.room(height + 10);
  l.y += 6;
  const p = l.page;
  p.rect(MARGIN, l.y, CONTENT, height, [244, 244, 245]);
  p.rect(MARGIN, l.y, 3, height, accent);
  p.text(MARGIN + 12, l.y + 7, label, { font: 'bold', size: 9.5 });
  lines.forEach((t, i) => p.text(MARGIN + 12, l.y + 21 + i * 11, t, { size: 8.5, color: [29, 78, 216] }));
  l.y += height + 8;
}

/** Footer and "Page n of m" on every page, once all pages exist. */
function finish(doc: PdfDocument, brand: PdfBrand, label: string) {
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    p.line(MARGIN, PAGE_HEIGHT - 46, RIGHT, PAGE_HEIGHT - 46, { color: RULE });
    const footer = wrapText(brand.footer || brand.businessName, 'regular', 7.5, CONTENT - 110)[0] ?? '';
    p.text(MARGIN, PAGE_HEIGHT - 40, footer, { size: 7.5, color: MUTED });
    p.textRight(RIGHT, PAGE_HEIGHT - 40, `${label} · Page ${i + 1} of ${total}`, { size: 7.5, color: MUTED });
  });
}

export function estimatePdf(data: EstimatePdfData): Uint8Array {
  const accent = rgbFromHex(data.brand.color);
  const title = `Estimate ${data.estimateNumber} v${data.version}`;
  const doc = new PdfDocument({ title, author: data.brand.businessName });
  doc.addJpeg('Logo', logoBytes(), HHMC_LOGO_SIZE.width, HHMC_LOGO_SIZE.height);
  const l = new Layout(doc, `${title} (continued)`, accent);
  header(l, data.brand, 'Estimate', `${data.estimateNumber} · version ${data.version}`, accent);
  parties(l, data.customer, data.facts);
  lineTable(l, data.lines);
  totalsBox(l, data.totals);
  if (data.link) linkBox(l, 'Review, sign and pay your deposit online:', data.link, accent);
  if (data.scopeOfWork) {
    l.heading('Scope of work');
    l.paragraph(data.scopeOfWork);
  }
  l.heading('Valuation');
  l.paragraph(data.valuation);
  if (data.termsBody) {
    l.heading(data.termsTitle);
    l.paragraph(data.termsBody, { size: 8, color: [63, 63, 70] });
  }
  if (data.termsUrl) l.paragraph(`Full Terms & Conditions: ${data.termsUrl}`);
  l.room(30);
  l.y += 8;
  l.page.line(MARGIN, l.y, RIGHT, l.y, { color: RULE });
  l.y += 8;
  l.paragraph(data.signature);
  finish(doc, data.brand, title);
  return doc.toBytes();
}

export function invoicePdf(data: InvoicePdfData): Uint8Array {
  const accent = rgbFromHex(data.brand.color);
  const title = `Invoice ${data.invoiceNumber}`;
  const doc = new PdfDocument({ title, author: data.brand.businessName });
  doc.addJpeg('Logo', logoBytes(), HHMC_LOGO_SIZE.width, HHMC_LOGO_SIZE.height);
  const l = new Layout(doc, `${title} (continued)`, accent);
  header(l, data.brand, data.void ? 'Invoice (void)' : 'Invoice', data.invoiceNumber, accent);
  parties(l, data.customer, data.facts);
  lineTable(l, data.lines);
  totalsBox(l, data.totals);
  if (data.payments.length) {
    l.heading('Payments');
    for (const p of data.payments) l.paragraph(p, { size: 8.5, color: [63, 63, 70] });
  }
  if (data.remarks) {
    l.heading('Notes');
    l.paragraph(data.remarks);
  }
  l.y += 6;
  l.paragraph(data.closing, { font: 'bold', size: 10 });
  if (data.link) linkBox(l, 'Pay online by card:', data.link, accent);
  finish(doc, data.brand, title);
  return doc.toBytes();
}

