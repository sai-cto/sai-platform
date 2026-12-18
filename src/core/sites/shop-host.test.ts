import { describe, expect, test } from 'vitest';
import { shopHostDecision, shopOrigins } from './shop-host';

const env = { SHOP_SITES: 'one=https://beds.example.com/, two=https://mail.example.com,bad=nope,UP=https://x.example.com' } as unknown as NodeJS.ProcessEnv;
const none = {} as NodeJS.ProcessEnv;

describe('the shops’ addresses', () => {
  test('only real addresses count', () => {
    expect([...shopOrigins(env)]).toEqual([['one', 'https://beds.example.com'], ['two', 'https://mail.example.com']]);
    expect(shopOrigins(none).size).toBe(0);
  });
  test('on a shop’s address everything is that shop, and nothing is the console', () => {
    expect(shopHostDecision('BEDS.example.com', '/', env)).toEqual({ action: 'rewrite', pathname: '/shop-site/one' });
    expect(shopHostDecision('mail.example.com', '/console/two', env)).toEqual({ action: 'rewrite', pathname: '/shop-site/two/console/two' });
    expect(shopHostDecision('mail.example.com', '/shop-site/one', env)).toEqual({ action: 'rewrite', pathname: '/shop-site/two/shop-site/one' });
    expect(shopHostDecision('beds.example.com', '/shop/one/site.css', env)).toEqual({ action: 'pass' });
    expect(shopHostDecision('beds.example.com', '/shop/one/../../login', env)).toMatchObject({ action: 'rewrite' });
  });
  test('everywhere else the shops do not exist', () => {
    expect(shopHostDecision('console.example.com', '/shop-site/one', env)).toEqual({ action: 'not-found' });
    expect(shopHostDecision('console.example.com', '/shop-site', none)).toEqual({ action: 'not-found' });
    expect(shopHostDecision('console.example.com', '/console', env)).toEqual({ action: 'pass' });
  });
});
