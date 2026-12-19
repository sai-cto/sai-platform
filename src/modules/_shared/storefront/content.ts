/** The websites' own pages, one HTML file each in the module's site/content/. Change the words there. */
import fs from 'node:fs';
import path from 'node:path';
import { raw, type Html } from './html';

const cache = new Map<string, Html>();

export function contentFile(module: 'cbb' | 'brm', name: 'home' | 'privacy' | 'description'): Html {
  const key = `${module}/${name}`;
  const known = cache.get(key);
  if (known) return known;
  const page = raw(fs.readFileSync(path.join(process.cwd(), 'src', 'modules', module, 'site', 'content', `${name}.html`), 'utf8'));
  if (process.env.NODE_ENV === 'production') cache.set(key, page);
  return page;
}
