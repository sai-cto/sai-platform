import { describe, expect, it } from 'vitest';
import { settingsDefaults, settingsIn } from '../settings';
import { demoSignInOn, portalEnvironment } from './config';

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
