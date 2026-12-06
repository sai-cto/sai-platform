/**
 * The console's own address and the old ones that send people to it (src/core/console-address.ts,
 * docs/aws.md "The console's address").
 */
import { describe, expect, it } from 'vitest';
import { consoleAddressDecision, consoleOrigin, oldConsoleHosts } from '@/core/console-address';
import { proxy } from '@/proxy';
import { NextRequest } from 'next/server';

const OLD = 'sa-0123456789abcdef.ecs.us-east-1.on.aws';
const env = { APP_URL: 'https://console.example.com', CONSOLE_REDIRECT_FROM: ` ${OLD.toUpperCase()} , old.example.com` } as unknown as NodeJS.ProcessEnv;
const decide = (host: string, pathname: string, method = 'GET', search = '') =>
  consoleAddressDecision({ host, method, pathname, search }, env);

describe('people on an old console address are sent to the new one', () => {
  it('sends pages to the same page and query on the new address', () => {
    expect(decide(OLD, '/console/hhmc/live/app/invoices/42', 'GET', '?tab=payments')).toEqual({
      action: 'redirect',
      location: 'https://console.example.com/console/hhmc/live/app/invoices/42?tab=payments',
    });
    expect(decide(OLD, '/')).toEqual({ action: 'redirect', location: 'https://console.example.com/' });
    expect(decide(OLD, '/login', 'HEAD').action).toBe('redirect');
    expect(decide('old.example.com', '/console').action).toBe('redirect');
    // Customer links opened from an old email land on the same link page.
    expect(decide(OLD, '/e/1042-k7Qp9xRm2a')).toEqual({ action: 'redirect', location: 'https://console.example.com/e/1042-k7Qp9xRm2a' });
  });

  it('keeps everything that is not a person opening a page where it is', () => {
    // The health check, scheduler, webhooks, website quote form and sign-in callbacks: /api/…
    for (const path of ['/api/health', '/api/cron/daily', '/api/public/website-lead', '/api/auth/microsoft/callback', '/api/version'])
      expect(decide(OLD, path).action, path).toBe('pass');
    // A form or server action posted to the old address is served, not redirected.
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) expect(decide(OLD, '/console', method).action, method).toBe('pass');
    // The app installed from the old address keeps its own files (it then lands on the new address).
    for (const path of ['/sw.js', '/app.webmanifest', '/offline.html', '/pwa/icon-192.png', '/_next/static/chunks/app.js'])
      expect(decide(OLD, path).action, path).toBe('pass');
  });

  it('leaves the new address, the customer link address and unknown hosts alone', () => {
    expect(decide('console.example.com', '/console').action).toBe('pass');
    expect(decide('CONSOLE.EXAMPLE.COM', '/console').action).toBe('pass');
    expect(decide('pay.example.com', '/e/1042-k7Qp9xRm2a').action).toBe('pass');
    expect(decide('10.0.1.23:3000', '/').action).toBe('pass'); // the load balancer's own checks
    expect(decide('localhost:3000', '/console').action).toBe('pass');
  });

  it('is off unless both settings are there, and never redirects a host to itself', () => {
    const only = (e: Record<string, string>) =>
      consoleAddressDecision({ host: OLD, method: 'GET', pathname: '/console', search: '' }, e as unknown as NodeJS.ProcessEnv).action;
    expect(only({})).toBe('pass');
    expect(only({ APP_URL: 'https://console.example.com' })).toBe('pass');
    expect(only({ CONSOLE_REDIRECT_FROM: OLD })).toBe('pass');
    expect(only({ APP_URL: `https://${OLD}`, CONSOLE_REDIRECT_FROM: OLD })).toBe('pass');
    expect(only({ APP_URL: 'http://console.example.com', CONSOLE_REDIRECT_FROM: OLD })).toBe('pass'); // https only
    expect(only({ APP_URL: 'not a url', CONSOLE_REDIRECT_FROM: OLD })).toBe('pass');
    expect(consoleOrigin({ APP_URL: 'https://console.example.com/' } as unknown as NodeJS.ProcessEnv)).toBe('https://console.example.com');
    expect(oldConsoleHosts(env)).toEqual([OLD, 'old.example.com']);
  });
});

describe('the proxy applies it', () => {
  const saved = { APP_URL: process.env.APP_URL, CONSOLE_REDIRECT_FROM: process.env.CONSOLE_REDIRECT_FROM };
  const run = (url: string, headers: Record<string, string> = {}, method = 'GET') =>
    proxy(new NextRequest(url, { method, headers }));

  it('redirects a page on the old address (temporary, so it can be undone) and passes the rest', () => {
    process.env.APP_URL = 'https://console.example.com';
    process.env.CONSOLE_REDIRECT_FROM = OLD;
    try {
      const moved = run(`https://${OLD}/console/hhmc?x=1`, { host: OLD });
      expect(moved.status).toBe(307);
      expect(moved.headers.get('location')).toBe('https://console.example.com/console/hhmc?x=1');
      // CloudFront in front of the new address reaches the same server with X-Forwarded-Host set.
      expect(run(`https://${OLD}/console/hhmc`, { host: OLD, 'x-forwarded-host': 'console.example.com' }).headers.get('location')).toBeNull();
      expect(run(`https://${OLD}/api/health`, { host: OLD }).headers.get('location')).toBeNull();
      expect(run(`https://${OLD}/console`, { host: OLD }, 'POST').headers.get('location')).toBeNull();
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
