import { describe, expect, it } from 'vitest';
import { demoSignInOn } from './config';

const env = (values: Record<string, string>) => ({ RESIDENT_PORTAL_DEMO: 'true', RESIDENT_PORTAL_ENVIRONMENT: 'sandbox', DATABASE_URL: 'postgres://app:x@127.0.0.1/db', ...values }) as unknown as NodeJS.ProcessEnv;

describe('signing in as a test resident with one click', () => {
  it('works in development, on a database on this machine', () => {
    expect(demoSignInOn(env({ NODE_ENV: 'development' }))).toBe(true);
    expect(demoSignInOn(env({ NODE_ENV: 'development', DATABASE_URL: 'postgres://app:x@db.example.com/db' }))).toBe(false);
  });
  it('works on the hosted demo only behind its access password', () => {
    expect(demoSignInOn(env({ NODE_ENV: 'production', DEMO_MODE: 'true', DEMO_ACCESS_PASSWORD: 'a-long-enough-one' }))).toBe(true);
    expect(demoSignInOn(env({ NODE_ENV: 'production', DEMO_MODE: 'true' }))).toBe(false);
    expect(demoSignInOn(env({ NODE_ENV: 'production', DEMO_ACCESS_PASSWORD: 'a-long-enough-one' }))).toBe(false);
  });
  it('never works on real data, or unless it is asked for', () => {
    const gate = { NODE_ENV: 'production', DEMO_MODE: 'true', DEMO_ACCESS_PASSWORD: 'a-long-enough-one' };
    expect(demoSignInOn(env({ ...gate, RESIDENT_PORTAL_ENVIRONMENT: 'live' }))).toBe(false);
    expect(demoSignInOn(env({ ...gate, RESIDENT_PORTAL_DEMO: '' }))).toBe(false);
  });
});
