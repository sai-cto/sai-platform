/**
 * The website's wording: one HTML file per public page in content/, the same markup as
 * bigredboxes.com. Change the words there. "<!-- slot:name -->" marks where the server puts
 * something in (a form, prices).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Html } from './html';

const FOLDER = path.join(process.cwd(), 'src', 'modules', 'brss', 'site', 'content');

export type ContentName = 'home' | 'services' | 'pricing' | 'calculator' | 'faq' | 'about' | 'contact' | 'jobs' | 'privacy' | 'terms' | 'payment-terms' | 'pre-arrival' | 'not-found';

const cache = new Map<ContentName, string>();

export function contentFile(name: ContentName): string {
  const known = cache.get(name);
  if (known !== undefined) return known;
  const text = fs.readFileSync(path.join(FOLDER, `${name}.html`), 'utf8');
  if (process.env.NODE_ENV === 'production') cache.set(name, text);
  return text;
}

/** The file with its slots filled in. */
export function filled(name: ContentName, slots: Record<string, Html>): string {
  return Object.entries(slots).reduce((text, [slot, value]) => text.replace(`<!-- slot:${slot} -->`, () => value.text), contentFile(name));
}
