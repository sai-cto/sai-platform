import { describe, expect, it } from 'vitest';
import { settingsDefaults, settingsIn } from '../settings';
import { demoSignInOn, livePaymentsOn, paymentsOpen, portalEnvironment, rentProviderName } from './config';

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

describe('who the portal is open to', () => {
  it('is test mode unless the server says live', () => {
    expect(portalEnvironment(env({}))).toBe('sandbox');
    expect(portalEnvironment(env({ RESIDENT_PORTAL_ENVIRONMENT: 'Live ' }))).toBe('sandbox');
    expect(portalEnvironment(env({ RESIDENT_PORTAL_ENVIRONMENT: 'live' }))).toBe('live');
  });
  it('is always open in test mode, whatever the live settings say', () => {
    const closed = { ...settingsDefaults, residentPortal: false, onlinePayments: false };
    expect(settingsIn('sandbox', closed, env({}))).toMatchObject({ residentPortal: true, onlinePayments: true });
  });
  it('opens to real residents only with both the switch and the server', () => {
    const on = { ...settingsDefaults, residentPortal: true };
    expect(settingsIn('live', on, env({})).residentPortal).toBe(false);
    expect(settingsIn('live', on, env({ RESIDENT_PORTAL_ENVIRONMENT: 'live' })).residentPortal).toBe(true);
    expect(settingsIn('live', settingsDefaults, env({ RESIDENT_PORTAL_ENVIRONMENT: 'live' })).residentPortal).toBe(false);
  });
});

describe('taking real money', () => {
  const ready = { RENT_PAYMENTS_PROVIDER: 'stripe', STRIPE_RENT_LIVE_SECRET_KEY: ['sk', 'live', 'x'].join('_'), STRIPE_RENT_LIVE_WEBHOOK_SECRET: 'x', RESIDENT_PORTAL_ENVIRONMENT: 'live', RENT_PAYMENTS_LIVE: 'true' };
  const settings = { onlinePayments: true };
  it('needs every step, and stops when any one is missing', () => {
    expect(livePaymentsOn(env(ready))).toBe(true);
    for (const name of Object.keys(ready)) expect(livePaymentsOn(env({ ...ready, [name]: '' }))).toBe(false);
    expect(livePaymentsOn(env({ ...ready, STRIPE_RENT_LIVE_SECRET_KEY: ['sk', 'test', 'x'].join('_') }))).toBe(false);
  });
  it('is off by default for real residents, and test data does not need it', () => {
    expect(paymentsOpen('live', settings, env({}))).toBe(false);
    expect(paymentsOpen('sandbox', settings, env({}))).toBe(true);
    expect(paymentsOpen('live', settings, env(ready))).toBe(true);
    expect(paymentsOpen('live', { onlinePayments: false }, env(ready))).toBe(false);
  });
  it('never uses the pretend service for real residents', () => {
    expect(rentProviderName('live', env({}))).toBe('stripe');
    expect(rentProviderName('sandbox', env({}))).toBe('simulator');
  });
});

describe('signing in as a test resident with one click', () => {
  const local = { RESIDENT_PORTAL_DEMO: 'true', NODE_ENV: 'development', DATABASE_URL: 'postgres://app:x@127.0.0.1/db' };
  it('works only in development, on fake data, on a database on this machine', () => {
    expect(demoSignInOn(env(local))).toBe(true);
    expect(demoSignInOn(env({ ...local, RESIDENT_PORTAL_DEMO: '' }))).toBe(false);
    expect(demoSignInOn(env({ ...local, NODE_ENV: 'production' }))).toBe(false);
    expect(demoSignInOn(env({ ...local, RESIDENT_PORTAL_ENVIRONMENT: 'live' }))).toBe(false);
    expect(demoSignInOn(env({ ...local, DATABASE_URL: 'postgres://app:x@db.example.com/db' }))).toBe(false);
  });
});
