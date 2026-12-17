import { describe, expect, it } from 'vitest';
import { portalHostDecision } from './portal-host';

const env = { RESIDENT_PORTAL_URL: 'https://portal.example.com', APP_URL: 'https://console.example.com' } as unknown as NodeJS.ProcessEnv;
const at = (path: string, host = 'portal.example.com') => portalHostDecision(host, path, env).action;

describe('the resident portal’s own address', () => {
  it('opens the portal at the bare address', () => {
    expect(portalHostDecision('portal.example.com', '/', env)).toEqual({ action: 'redirect', location: 'https://portal.example.com/resident' });
  });
  it('serves the portal and its assets, and nothing of the console', () => {
    for (const path of ['/resident', '/resident/payments/pay', '/resident/logo.png', '/_next/static/x.js']) expect(at(path)).toBe('pass');
    for (const path of ['/console', '/login', '/api/cron/scheduled', '/residents', '/l/abc']) expect(at(path)).toBe('not-found');
  });
  it('the console’s address sends the portal’s pages to the portal’s own', () => {
    expect(portalHostDecision('console.example.com', '/resident/payments', env)).toEqual({ action: 'redirect', location: 'https://portal.example.com/resident/payments' });
    expect(at('/resident', 'other.example.com')).toBe('pass');
  });
  it('leaves every other host alone, and local development where both are one host', () => {
    expect(at('/console', 'console.example.com')).toBe('pass');
    const local = { RESIDENT_PORTAL_URL: 'http://localhost:3200', APP_URL: 'http://localhost:3200' } as unknown as NodeJS.ProcessEnv;
    expect(portalHostDecision('localhost:3200', '/console', local).action).toBe('pass');
  });
});
