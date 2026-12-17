/**
 * A small PDF writer for the estimate and invoice PDFs: US Letter pages, text in the two
 * standard fonts every PDF reader has (Helvetica and Helvetica-Bold, so nothing is embedded),
 * lines, filled boxes and one JPEG image (the logo). No dependency.
 *
 * Coordinates are in points from the TOP-left of the page (72 points = 1 inch); the writer
 * flips them to PDF's bottom-left origin. Text is WinAnsi: characters outside it are replaced.
 */

export const PAGE_WIDTH = 612; // 8.5 in
export const PAGE_HEIGHT = 792; // 11 in

export type FontName = 'regular' | 'bold';
export type Rgb = [number, number, number];

// Character widths (thousandths of the font size) of Helvetica and Helvetica-Bold, codes 32–126,
// from the fonts' standard metrics (AFM).
// prettier-ignore
const REGULAR_WIDTHS = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const BOLD_WIDTHS = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

/** WinAnsi codes (and widths) for the non-ASCII characters our documents use. */
const SPECIAL: Record<string, { code: number; regular: number; bold: number }> = {
  '–': { code: 0x96, regular: 556, bold: 556 },
  '—': { code: 0x97, regular: 1000, bold: 1000 },
  '‘': { code: 0x91, regular: 222, bold: 278 },
  '’': { code: 0x92, regular: 222, bold: 278 },
  '“': { code: 0x93, regular: 333, bold: 500 },
  '”': { code: 0x94, regular: 333, bold: 500 },
  '•': { code: 0x95, regular: 350, bold: 350 },
  '…': { code: 0x85, regular: 1000, bold: 1000 },
  '€': { code: 0x80, regular: 556, bold: 556 },
  '™': { code: 0x99, regular: 1000, bold: 1000 },
  '·': { code: 0xb7, regular: 278, bold: 278 },
  '×': { code: 0xd7, regular: 584, bold: 584 },
  '©': { code: 0xa9, regular: 737, bold: 737 },
  '°': { code: 0xb0, regular: 400, bold: 400 },
};

/** Characters with no WinAnsi code but an obvious stand-in. */
const SUBSTITUTE: Record<string, string> = {
  '−': '-', // minus sign
  '‐': '-',
  '‑': '-',
  ' ': ' ',
  ' ': ' ', // narrow no-break space (Intl time formatting)
  ' ': ' ',
  ' ': ' ',
  '\t': '    ',
  '→': '->',
  '←': '<-',
  '✓': 'v',
  '≤': '<=',
  '≥': '>=',
};

/** One character as a WinAnsi byte, and its width in thousandths. */
function encodeChar(ch: string, font: FontName): { byte: number; width: number }[] {
  const sub = SUBSTITUTE[ch];
  if (sub !== undefined) return [...sub].flatMap((c) => encodeChar(c, font));
  const code = ch.codePointAt(0) ?? 63;
  if (code >= 32 && code <= 126) return [{ byte: code, width: (font === 'bold' ? BOLD_WIDTHS : REGULAR_WIDTHS)[code - 32] }];
  const special = SPECIAL[ch];
  if (special) return [{ byte: special.code, width: special[font] }];
  // Latin-1 letters (é, ñ, ü …) have the same code in WinAnsi; their widths are close to "n".
  if (code >= 0xa0 && code <= 0xff) return [{ byte: code, width: 556 }];
  return [{ byte: 63, width: font === 'bold' ? 611 : 556 }]; // "?"
}

/** Text as WinAnsi bytes (what goes into the PDF). */
export function encodeText(text: string, font: FontName = 'regular'): number[] {
  return [...text].flatMap((ch) => encodeChar(ch, font).map((e) => e.byte));
}

/** The width of `text` in points at `size`. */
export function textWidth(text: string, font: FontName, size: number): number {
  let total = 0;
  for (const ch of text) for (const e of encodeChar(ch, font)) total += e.width;
  return (total * size) / 1000;
}

/** Splits text into lines no wider than `maxWidth` (keeps the text's own line breaks). */
export function wrapText(text: string, font: FontName, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = paragraph.split(/ +/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, font, size) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      // A single word longer than the line (a long URL) is cut where it fills the line.
      let rest = word;
      while (textWidth(rest, font, size) > maxWidth && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), font, size) > maxWidth) cut--;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

const num = (n: number) => (Math.round(n * 100) / 100).toString();
const color = ([r, g, b]: Rgb) => `${num(r / 255)} ${num(g / 255)} ${num(b / 255)}`;
const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

export function rgbFromHex(value: string, fallback: Rgb = [29, 90, 166]): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : fallback;
}

export class PdfPage {
  readonly ops: string[] = [];

  text(x: number, y: number, text: string, opts: { font?: FontName; size?: number; color?: Rgb } = {}) {
    const font = opts.font ?? 'regular';
    const size = opts.size ?? 10;
    // y is the top of the text: the baseline sits about 0.8 em lower.
    const baseline = PAGE_HEIGHT - y - size * 0.8;
    this.ops.push(`BT /${font === 'bold' ? 'F2' : 'F1'} ${num(size)} Tf ${color(opts.color ?? [24, 24, 27])} rg ${num(x)} ${num(baseline)} Td <${hex(encodeText(text, font))}> Tj ET`);
  }

  /** Text whose right edge is at `right`. */
  textRight(right: number, y: number, text: string, opts: { font?: FontName; size?: number; color?: Rgb } = {}) {
    this.text(right - textWidth(text, opts.font ?? 'regular', opts.size ?? 10), y, text, opts);
  }

  line(x1: number, y1: number, x2: number, y2: number, opts: { width?: number; color?: Rgb } = {}) {
    this.ops.push(`${num(opts.width ?? 0.5)} w ${color(opts.color ?? [212, 212, 216])} RG ${num(x1)} ${num(PAGE_HEIGHT - y1)} m ${num(x2)} ${num(PAGE_HEIGHT - y2)} l S`);
  }

  rect(x: number, y: number, w: number, h: number, fill: Rgb) {
    this.ops.push(`${color(fill)} rg ${num(x)} ${num(PAGE_HEIGHT - y - h)} ${num(w)} ${num(h)} re f`);
  }

  image(name: string, x: number, y: number, w: number, h: number) {
    this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(PAGE_HEIGHT - y - h)} cm /${name} Do Q`);
  }
}

type JpegImage = { name: string; bytes: Uint8Array; width: number; height: number };

export class PdfDocument {
  readonly pages: PdfPage[] = [];
  private readonly images: JpegImage[] = [];

  constructor(private readonly meta: { title: string; author: string }) {}

  addPage(): PdfPage {
    const page = new PdfPage();
    this.pages.push(page);
    return page;
  }

  /** Registers a baseline RGB JPEG; draw it with page.image(name, …). */
  addJpeg(name: string, bytes: Uint8Array, width: number, height: number) {
    this.images.push({ name, bytes, width, height });
  }

  toBytes(): Uint8Array {
    const enc = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let length = 0;
    const push = (part: string | Uint8Array) => {
      const bytes = typeof part === 'string' ? enc.encode(part) : part;
      chunks.push(bytes);
      length += bytes.length;
    };
    // Object numbers: 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, then images, then (content, page) pairs.
    const imageStart = 6;
    const pageStart = imageStart + this.images.length;
    const pageObj = (i: number) => pageStart + i * 2 + 1;
    const total = pageStart + this.pages.length * 2 - 1;
    const object = (n: number, body: string | Uint8Array[]) => {
      offsets[n] = length;
      push(`${n} 0 obj\n`);
      if (typeof body === 'string') push(body);
      else for (const b of body) push(b);
      push('\nendobj\n');
    };
    const pdfString = (s: string) => `<FEFF${[...s].map((c) => (c.codePointAt(0) ?? 63).toString(16).padStart(4, '0').slice(-4)).join('')}>`;

    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Kids [${this.pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${this.pages.length} >>`);
    object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    object(5, `<< /Title ${pdfString(this.meta.title)} /Author ${pdfString(this.meta.author)} /Producer (SAI Console) >>`);
    this.images.forEach((img, i) => {
      object(imageStart + i, [
        enc.encode(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`),
        img.bytes,
        enc.encode('\nendstream'),
      ]);
    });
    const xobjects = this.images.length
      ? ` /XObject << ${this.images.map((img, i) => `/${img.name} ${imageStart + i} 0 R`).join(' ')} >>`
      : '';
    this.pages.forEach((page, i) => {
      const content = enc.encode(page.ops.join('\n'));
      object(pageObj(i) - 1, [enc.encode(`<< /Length ${content.length} >>\nstream\n`), content, enc.encode('\nendstream')]);
      object(
        pageObj(i),
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects} >> /Contents ${pageObj(i) - 1} 0 R >>`,
      );
    });
    const xref = length;
    push(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
    for (let n = 1; n <= total; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}
