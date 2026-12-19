/**
 * The websites' pages are written as HTML text. html`…` escapes everything put into it, so nothing a
 * visitor typed can become markup; only other html`…` pieces and raw() go in as they are.
 */
const RAW = Symbol('html');
export type Html = { [RAW]: true; text: string };
type Value = Html | string | number | boolean | null | undefined | Value[];

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Only for text written in this repository, never for anything typed by a person. */
export const raw = (text: string): Html => ({ [RAW]: true, text });

function render(value: Value): string {
  if (value == null || typeof value === 'boolean') return '';
  if (Array.isArray(value)) return value.map(render).join('');
  if (typeof value === 'object') return value.text;
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

export const html = (parts: TemplateStringsArray, ...values: Value[]): Html => raw(parts.reduce((out, part, i) => out + part + (i < values.length ? render(values[i]) : ''), ''));

/** 39500 → "$395.00" */
export const usd = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
