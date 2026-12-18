/**
 * Pages are written as HTML text. html`…` escapes everything put into it, so nothing a customer (or
 * a manager) typed can become markup; only other html`…` pieces and raw() go in as they are.
 */
const RAW = Symbol('html');
export type Html = { [RAW]: true; text: string };
export type Value = Html | string | number | boolean | null | undefined | Value[];

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** Only for text written in this repository, never for anything typed by a person. */
export function raw(text: string): Html {
  return { [RAW]: true, text };
}

function render(value: Value): string {
  if (value == null || value === false || value === true) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  if (typeof value === 'object') return value.text;
  return escapeHtml(String(value));
}

export function html(parts: TemplateStringsArray, ...values: Value[]): Html {
  return raw(parts.reduce((out, part, i) => out + part + (i < values.length ? render(values[i]) : ''), ''));
}

/** JSON inside a <script> element: "<" is written so that it can never end the element. */
export function jsonForScript(value: unknown): Html {
  return raw(JSON.stringify(value).replace(/</g, '\\u003c'));
}

export function attrs(values: Record<string, string | number | boolean | null | undefined>): Html {
  return raw(
    Object.entries(values)
      .filter(([, value]) => value != null && value !== false)
      .map(([name, value]) => (value === true ? ` ${name}` : ` ${name}="${escapeHtml(String(value))}"`))
      .join(''),
  );
}

// ---- how the old website wrote things ----------------------------------------------------------

/** $1,234.50 */
export function usd(cents: number): string {
  return `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const dayFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options });
  return (day: string | null | undefined) => (day ? format.format(new Date(`${day}T12:00:00Z`)) : '');
};
/** Dec 15, 2026 */
export const mediumDay = dayFormat({ month: 'short', day: 'numeric', year: 'numeric' });
/** Dec 05, 2026 (My Orders) */
export const paddedDay = dayFormat({ month: 'short', day: '2-digit', year: 'numeric' });
/** December 15, 2026 */
export const longDay = dayFormat({ month: 'long', day: 'numeric', year: 'numeric' });
/** Tuesday, December 15, 2026 */
export const fullDay = dayFormat({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const weekday = dayFormat({ weekday: 'short' });

/** "Tue Dec 15, 2026, 9 AM - 11 AM" (the booked slot on the reschedule page) */
export function slotText(day: string | null | undefined, window: string | null | undefined): string {
  return `${day ? `${weekday(day)} ${mediumDay(day)}` : '?'}, ${window ?? '?'}`;
}

/** 12/15/2026, as the date fields show it */
export function usDay(day: string | null | undefined): string {
  return day ? `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}` : '';
}

/** 12/15/2026 or 1/5/2026 (or an ISO day) to 2026-12-15. Null when it is not a real day. */
export function parseUsDay(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = match ? `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}` : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}
