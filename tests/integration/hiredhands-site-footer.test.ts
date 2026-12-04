import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The Hired Hands website (hiredhands-site/) must carry the same footer as hiredhandsmoving.com,
// on every page, and every link on every page must reach a real page.
const SITE = path.resolve(import.meta.dirname, '../../hiredhands-site');
const pages = fs.readdirSync(SITE).filter((f) => f.endsWith('.html'));

const footerOf = (html: string) => html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0] ?? '';
const hrefsOf = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&ndash;/g, '–').replace(/&copy;/g, '©').replace(/&rarr;/g, '→').replace(/\s+/g, ' ');

const REQUIRED_LINKS: Array<[string, string]> = [
  ['Contact Us', 'free-quote.html'],
  ['Residential Move', 'residential-move.html'],
  ['Commercial Move', 'commercial-move.html'],
  ['Labor', 'labor.html'],
  ['Junk Removal', 'junk-removal.html'],
  ['Self Storage', 'self-storage.html'],
  ['Customer Service', 'free-quote.html'],
  ['About Us', 'about.html'],
  ['Hiring', 'careers.html'],
  ['Moving Safety', 'packing-guide.html'],
  ['Terms and Conditions', 'terms.html'],
  ['Privacy Policy', 'privacy.html'],
  ['Feedback', 'feedback.html'],
];

describe('Hired Hands website footer', () => {
  it('has pages to check', () => {
    expect(pages.length).toBeGreaterThan(10);
  });

  it.each(pages)('%s has the live site footer', (page) => {
    const footer = footerOf(fs.readFileSync(path.join(SITE, page), 'utf8'));
    expect(footer).not.toBe('');
    const text = textOf(footer);
    for (const phrase of [
      'Have a question?',
      "We're here to help.",
      '(607) 524-3150',
      'hiredhands@studentagencies.com',
      '409 College Ave, Ithaca, NY 14850',
      'Monday – Friday All Day',
      'Saturday All Day',
      'Sunday All Day',
      '© 2026 Hired Hands Moving',
    ])
      expect(text).toContain(phrase);
    for (const [label, href] of REQUIRED_LINKS)
      expect(footer).toMatch(new RegExp(`href="${href.replace('.', '\\.')}"[^>]*>${label}`));
    for (const social of ['https://www.instagram.com/hiredhandsmoving/', 'https://www.facebook.com/HiredHandsMC/', 'mailto:hiredhands@studentagencies.com'])
      expect(hrefsOf(footer)).toContain(social);
  });

  it.each(pages)('every link on %s reaches a real page', (page) => {
    const html = fs.readFileSync(path.join(SITE, page), 'utf8');
    for (const href of hrefsOf(html)) {
      if (/^(https?:|mailto:|tel:|#)/.test(href)) continue;
      const file = href.split(/[?#]/)[0];
      expect(fs.existsSync(path.join(SITE, file)), `${page} links to ${href}`).toBe(true);
    }
  });
});
