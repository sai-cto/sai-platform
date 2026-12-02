/**
 * Contact search finds a phone typed in any format (digits only, ignoring a leading US 1), names
 * in any order and case, emails in any case; and offers "Create new contact" when nobody matches.
 * Fake data only.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createCustomer } from '@/core/customers/customers';
import type { BusinessContext } from '@/core/tenancy/context';
import { listContacts } from '@/modules/hhmc/services/directory';
import { createLead, listLeads } from '@/modules/hhmc/services/leads';
import { searchHhmc } from '@/modules/hhmc/services/search';
import { gm, tag } from './hhmc-helpers';

const base = '/console/hhmc/live/app';
const STORED = ['917-555-0142', '(917) 555 0142', '9175550142', '+19175550142', '1 917 555 0142'];
const TYPED = [...STORED, '5550142', '555-0142', '917 555', '+1 917 555'];

describe('HHMC contact search', () => {
  let ctx: BusinessContext;
  let t: string;
  let phoneIds: string[];
  let nameId: string;

  beforeAll(async () => {
    ctx = await gm();
    t = tag();
    phoneIds = [];
    for (const [i, phone] of STORED.entries()) phoneIds.push((await createCustomer(ctx, { firstName: 'Phone', lastName: `Format${i}${t}`, phone })).id);
    nameId = (await createCustomer(ctx, { firstName: 'Johnathan', lastName: `Smythe${t}`, email: `Mixed.Case.${t}@Example.com`, phone: '212-555-0199' })).id;
  });

  const contactIds = async (q: string) => (await listContacts(ctx, { q })).rows.map((r) => r.customer.id);

  it.each(TYPED)('Contacts: "%s" finds the contact stored in every format', async (q) => {
    expect(await contactIds(q)).toEqual(expect.arrayContaining(phoneIds));
  });

  it('does not find a different number', async () => {
    const ids = await contactIds('917-555-0143');
    expect(ids.some((id) => phoneIds.includes(id))).toBe(false);
  });

  it('matches first and last name in either order, any case, extra spaces and punctuation, partial words', async () => {
    const last = `smythe${t}`;
    for (const q of [`Johnathan Smythe${t}`, `${last} johnathan`, `  JOHNATHAN   ${last.toUpperCase()} `, `${last}, Johnathan`, `john ${last.slice(0, -2)}`, `${last.slice(2)}`])
      expect(await contactIds(q), q).toContain(nameId);
    expect(await contactIds(`johnathan zz${t}`)).not.toContain(nameId);
  });

  it('matches email in any case, trimmed, and partly', async () => {
    for (const q of [`mixed.case.${t}@example.com`, `  MIXED.CASE.${t}@EXAMPLE.COM  `, `case.${t}@exa`, `Mixed.Case.${t}`]) expect(await contactIds(q), q).toContain(nameId);
  });

  it('the console search box matches the same way', async () => {
    const contactHrefs = async (q: string) => (await searchHhmc(ctx, q, base)).filter((h) => h.group === 'Contacts').map((h) => h.href);
    for (const q of TYPED.slice(0, 6)) expect(await contactHrefs(q), q).toEqual(expect.arrayContaining(phoneIds.map((id) => `${base}/contacts/${id}`)));
    expect(await contactHrefs(`smythe${t} JOHNATHAN`)).toContain(`${base}/contacts/${nameId}`);
    expect(await contactHrefs(`MIXED.CASE.${t}@example.COM`)).toContain(`${base}/contacts/${nameId}`);
  });

  it('leads are matched the same way', async () => {
    const leadIds: string[] = [];
    for (const [i, phone] of STORED.entries())
      leadIds.push((await createLead(ctx, { firstName: 'Lead', lastName: `Phone${i}${t}`, phone, source: 'Website' })).id);
    for (const q of TYPED) {
      const { rows } = await listLeads(ctx, { q });
      expect(rows.map((r) => r.id), q).toEqual(expect.arrayContaining(leadIds));
    }
    const { rows } = await listLeads(ctx, { q: `phone0${t} LEAD` });
    expect(rows.map((r) => r.id)).toEqual([leadIds[0]]);
  });

  it('offers "Create new contact", pre-filled, when nobody matches', async () => {
    const nobody = async (q: string) => {
      const hits = await searchHhmc(ctx, q, base);
      expect(hits).toHaveLength(1);
      expect(hits[0].label).toContain('Create new contact');
      return hits[0].href;
    };
    expect(await nobody('(646) 555-0100')).toBe(`${base}/leads/new?phone=%28646%29+555-0100`);
    expect(await nobody(`nobody.${t}@example.com`)).toBe(`${base}/leads/new?email=nobody.${t}%40example.com`);
    const letters = t.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]); // a name has no digits
    expect(await nobody(`zelda zz${letters}`)).toBe(`${base}/leads/new?firstName=Zelda&lastName=Zz${letters}`);
    // A record number that matches nothing is not offered as a new contact.
    expect(await searchHhmc(ctx, `J-9${Date.now()}`, base)).toEqual([]);
  });

  it('treats LIKE wildcards literally', async () => {
    expect(await contactIds('%_%')).toEqual([]);
  });
});
