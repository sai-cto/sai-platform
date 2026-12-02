/** Reading a contact search: phone in any format, email, or a name in any order. */
import { describe, expect, it } from 'vitest';
import { classifyContactQuery, contactPrefill, looksLikeContact, nameWords, newContactHref, phoneDigitsOf, prefillFromParams, prefillSearch } from './contact-query';

describe('phoneDigitsOf', () => {
  it.each([
    ['917-555-0142', '9175550142'],
    ['(917) 555 0142', '9175550142'],
    ['9175550142', '9175550142'],
    ['+19175550142', '9175550142'],
    ['1 917 555 0142', '9175550142'],
    ['19175550142', '9175550142'],
    ['+1 (917) 555-0142', '9175550142'],
    ['5550142', '5550142'],
    ['+1 917 555', '917555'],
    ['1-917-555', '917555'],
    ['', ''],
    [null, ''],
  ])('%s → %s', (input, digits) => {
    expect(phoneDigitsOf(input)).toBe(digits);
  });
});

describe('classifyContactQuery', () => {
  it.each(['917-555-0142', '(917) 555 0142', '9175550142', '+19175550142', '1 917 555 0142'])('reads %s as the phone 9175550142', (q) => {
    expect(classifyContactQuery(q)).toMatchObject({ kind: 'phone', phoneDigits: '9175550142', words: [] });
  });

  it('reads partial digits as a phone', () => {
    expect(classifyContactQuery(' 5550142 ')).toMatchObject({ kind: 'phone', phoneDigits: '5550142' });
    expect(classifyContactQuery('555-0142')).toMatchObject({ kind: 'phone', phoneDigits: '5550142' });
  });

  it('needs at least four digits for a phone', () => {
    expect(classifyContactQuery('607')).toMatchObject({ kind: 'name', phoneDigits: '', words: ['607'] });
  });

  it('reads anything with an @ as an email, trimmed and lower-cased', () => {
    expect(classifyContactQuery('  John.Smith@Example.COM ')).toEqual({ kind: 'email', text: 'john.smith@example.com', phoneDigits: '', words: [] });
    expect(classifyContactQuery('@gmail')).toMatchObject({ kind: 'email', text: '@gmail' });
  });

  it('reads the rest as name words, lower-cased, without punctuation, in any order', () => {
    expect(classifyContactQuery('  Smith,   JOHN ')).toMatchObject({ kind: 'name', words: ['smith', 'john'], phoneDigits: '' });
    expect(classifyContactQuery("O'Brien")).toMatchObject({ kind: 'name', words: ['obrien'] });
    expect(classifyContactQuery('J-000123')).toMatchObject({ kind: 'name', phoneDigits: '' });
  });

  it('is empty for an empty query', () => {
    expect(classifyContactQuery('   ')).toEqual({ kind: 'name', text: '', phoneDigits: '', words: [] });
    expect(classifyContactQuery(undefined).text).toBe('');
  });

  it('caps very long queries', () => {
    expect(classifyContactQuery('a'.repeat(500)).text).toHaveLength(100);
  });
});

describe('nameWords', () => {
  it('keeps letters from any language', () => {
    expect(nameWords('José  Núñez-García')).toEqual(['josé', 'núñezgarcía']);
  });
});

describe('contactPrefill', () => {
  it('puts a phone in the phone field, as typed', () => {
    expect(contactPrefill(' (917) 555 0142 ')).toEqual({ phone: '(917) 555 0142' });
  });

  it('puts an email in the email field, lower-cased', () => {
    expect(contactPrefill('Jane@Example.com')).toEqual({ email: 'jane@example.com' });
  });

  it('splits a name into first and last, capitalising an all-lower-case name', () => {
    expect(contactPrefill('john  smith')).toEqual({ firstName: 'John', lastName: 'Smith' });
    expect(contactPrefill('Mary van der Berg')).toEqual({ firstName: 'Mary', lastName: 'van der Berg' });
    expect(contactPrefill('McDonald')).toEqual({ firstName: 'McDonald' });
  });

  it('is empty for an empty query', () => {
    expect(contactPrefill('  ')).toEqual({});
  });
});

describe('pre-fill links', () => {
  it('round-trips through search params', () => {
    const search = prefillSearch({ firstName: 'John', lastName: 'Smith & Sons' });
    expect(search).toBe('?firstName=John&lastName=Smith+%26+Sons');
    const params = Object.fromEntries(new URLSearchParams(search));
    expect(prefillFromParams(params)).toEqual({ firstName: 'John', lastName: 'Smith & Sons' });
  });

  it('reads only the known keys, trimmed and capped', () => {
    expect(prefillFromParams({ phone: ' 917 ', other: 'x', email: '', firstName: 'a'.repeat(300) })).toEqual({ phone: '917', firstName: 'a'.repeat(100) });
  });

  it('points "Create new contact" at Add lead', () => {
    expect(newContactHref('/console/hhmc/live/app', '+1 917 555 0142')).toBe('/console/hhmc/live/app/leads/new?phone=%2B1+917+555+0142');
    expect(newContactHref('/b', '')).toBe('/b/leads/new');
  });
});

describe('looksLikeContact', () => {
  it('is true for a phone, an email or a name, false for punctuation, a record number or nothing', () => {
    for (const q of ['5550142', 'a@b', 'jo']) expect(looksLikeContact(q), q).toBe(true);
    for (const q of ['%_%', '  ', '-', 'J-000123', 'I-000114']) expect(looksLikeContact(q), q).toBe(false);
  });
});
