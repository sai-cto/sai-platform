import { expect, test } from 'vitest';
import { matchResponse, type MatchTarget } from './matching';

const target = (id: string, orderNumber: string, buyerEmail: string | null = null, extra: Partial<MatchTarget> = {}): MatchTarget => ({ id, orderNumber, ordinal: 1, buyerEmail, canceledInShopify: false, ...extra });
const none = new Set<string>();

test('the order number decides', () => {
  expect(matchResponse({ orderNumber: '1042', email: 'b@example.com' }, [target('a', '1042'), target('b', '1043', 'b@example.com')], none)).toEqual({ dedicationId: 'a', matchedBy: 'order' });
});

test('a second answer goes to the order’s second dedication, a third corrects the first', () => {
  const two = [target('second', '1042', null, { ordinal: 2 }), target('first', '1042')];
  expect(matchResponse({ orderNumber: '1042', email: null }, two, none)?.dedicationId).toBe('first');
  expect(matchResponse({ orderNumber: '1042', email: null }, two, new Set(['first']))?.dedicationId).toBe('second');
  expect(matchResponse({ orderNumber: '1042', email: null }, two, new Set(['first', 'second']))?.dedicationId).toBe('first');
});

test('the email decides only when it points at exactly one waiting dedication', () => {
  const both = [target('a', '1', 'p@example.com'), target('b', '2', 'p@example.com')];
  const typo = { orderNumber: '9999', email: 'p@example.com' };
  expect(matchResponse(typo, both, none)).toBeNull();
  expect(matchResponse(typo, both, new Set(['a']))).toEqual({ dedicationId: 'b', matchedBy: 'email' });
  expect(matchResponse({ orderNumber: null, email: null }, both, none)).toBeNull();
});

test('a cancelled order is never matched', () => {
  expect(matchResponse({ orderNumber: '1042', email: 'p@example.com' }, [target('a', '1042', 'p@example.com', { canceledInShopify: true })], none)).toBeNull();
});
