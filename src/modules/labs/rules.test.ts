/** SAI Labs' pure rules: money, renewals, hostnames, monitor verdicts and states, uptime. */
import { describe, expect, test } from 'vitest';
import { isPublicAddress } from './net';
import { addDays, billingPeriod, cleanHostname, daysBetween, dnsVerdict, emailAuthVerdict, engagementMrr, expiryVerdict, formatUptime, httpVerdict, isOverdue, monthlyCents, nextMonitorState, owedCents, registrableDomain, rotationDue, uptimeShare, worst } from './rules';

describe('money', () => {
  test('a yearly price is a twelfth a month', () => {
    expect(monthlyCents(60000, 'year')).toBe(5000);
    expect(monthlyCents(7500, 'month')).toBe(7500);
    expect(monthlyCents(1000, null)).toBe(0);
  });
  test('only active recurring engagements count towards MRR', () => {
    expect(engagementMrr({ kind: 'care_plan', status: 'active', recurringCents: 7500, interval: 'month' })).toBe(7500);
    expect(engagementMrr({ kind: 'care_plan', status: 'proposed', recurringCents: 7500, interval: 'month' })).toBe(0);
    expect(engagementMrr({ kind: 'build', status: 'active', recurringCents: 7500, interval: 'month' })).toBe(0);
  });
  test('a monthly plan bills every month; a yearly one in its renewal month', () => {
    const base = { kind: 'license' as const, status: 'active' as const, recurringCents: 25000, startedOn: '2026-01-01', endsOn: null };
    expect(billingPeriod({ ...base, interval: 'month', renewsOn: null }, '2026-12-17')).toBe('2026-12');
    expect(billingPeriod({ ...base, interval: 'year', renewsOn: '2027-12-03' }, '2026-12-17')).toBe('2026-12');
    expect(billingPeriod({ ...base, interval: 'year', renewsOn: '2027-03-03' }, '2026-12-17')).toBeNull();
    expect(billingPeriod({ ...base, interval: 'month', renewsOn: null, startedOn: '2027-01-01' }, '2026-12-17')).toBeNull();
    expect(billingPeriod({ ...base, interval: 'month', renewsOn: null, endsOn: '2026-11-30' }, '2026-12-17')).toBeNull();
  });
  test('overdue and owed', () => {
    expect(isOverdue({ status: 'sent', dueOn: '2026-12-16' }, '2026-12-17')).toBe(true);
    expect(isOverdue({ status: 'sent', dueOn: '2026-12-17' }, '2026-12-17')).toBe(false);
    expect(isOverdue({ status: 'paid', dueOn: '2026-01-01' }, '2026-12-17')).toBe(false);
    expect(owedCents({ status: 'sent', amountCents: 40000, paidCents: 10000 })).toBe(30000);
    expect(owedCents({ status: 'draft', amountCents: 40000, paidCents: 0 })).toBe(0);
  });
});

describe('hosts and rotation', () => {
  test('hostnames are cleaned or refused', () => {
    expect(cleanHostname('https://WWW.Example.com:443/path?q=1')).toBe('www.example.com');
    expect(cleanHostname('example.com.')).toBe('example.com');
    expect(cleanHostname('user@example.com')).toBeNull();
    expect(cleanHostname('not a host')).toBeNull();
    expect(cleanHostname('localhost')).toBeNull();
  });
  test('the registrable domain groups related assets', () => {
    expect(registrableDomain('www.shop.example.com')).toBe('example.com');
    expect(registrableDomain('shop.example.co.uk')).toBe('example.co.uk');
    expect(registrableDomain('client.github.io')).toBe('client.github.io');
  });
  test('rotation is due a set number of days after the last one', () => {
    expect(rotationDue({ rotateEveryDays: 90, lastRotatedOn: '2026-10-01', createdAt: new Date('2026-01-01') })).toBe('2026-12-30');
    expect(rotationDue({ rotateEveryDays: null, lastRotatedOn: '2026-10-01', createdAt: new Date() })).toBeNull();
  });
});

describe('monitor verdicts', () => {
  test('site', () => {
    expect(httpVerdict({ status: 200, ms: 300, containsOk: true }, 3000)).toMatchObject({ state: 'up', detail: 'Answered 200' });
    expect(httpVerdict({ status: 200, ms: 5000 }, 3000).state).toBe('warn');
    expect(httpVerdict({ status: 503, ms: 100 }, 3000).state).toBe('down');
    expect(httpVerdict({ status: 200, ms: 100, containsOk: false }, 3000).state).toBe('down');
    expect(httpVerdict({ error: 'Timed out after 8 s' }, 3000)).toMatchObject({ state: 'down', detail: 'Timed out after 8 s' });
  });
  test('the detail of a healthy site does not change from run to run', () => {
    expect(httpVerdict({ status: 200, ms: 120 }, 3000).detail).toBe(httpVerdict({ status: 200, ms: 410 }, 3000).detail);
  });
  test('expiry', () => {
    expect(expiryVerdict('Certificate', '2027-03-01', '2026-12-17', 21, 7).state).toBe('up');
    expect(expiryVerdict('Certificate', '2027-01-01', '2026-12-17', 21, 7).state).toBe('warn');
    expect(expiryVerdict('Domain', '2026-12-20', '2026-12-17', 45, 14).state).toBe('down');
    expect(expiryVerdict('Domain', '2026-12-10', '2026-12-17', 45, 14).detail).toContain('expired 7 days ago');
    expect(expiryVerdict('Domain', null, '2026-12-17', 45, 14).state).toBe('warn');
  });
  test('DNS drift', () => {
    expect(dnsVerdict('A', ['93.184.216.34'], ['93.184.216.34']).state).toBe('up');
    expect(dnsVerdict('CNAME', ['Site.Example.NET.'], ['site.example.net']).state).toBe('up');
    expect(dnsVerdict('A', ['93.184.216.34'], ['93.184.216.35'])).toMatchObject({ state: 'down', detail: expect.stringContaining('missing 93.184.216.34') });
    expect(dnsVerdict('MX', [], []).state).toBe('down');
    expect(dnsVerdict('MX', [], ['10 mx.example.com']).state).toBe('up');
  });
  test('email security', () => {
    const good = { spf: ['v=spf1 include:_spf.example.com -all'], dmarc: ['v=DMARC1; p=quarantine'], mx: ['10 mx.example.com'], dkim: [{ selector: 'google', found: true }] };
    expect(emailAuthVerdict(good).state).toBe('up');
    expect(emailAuthVerdict({ ...good, dmarc: ['v=DMARC1; p=none'] }).state).toBe('warn');
    expect(emailAuthVerdict({ ...good, spf: ['v=spf1 +all'] }).state).toBe('down');
    expect(emailAuthVerdict({ ...good, spf: ['v=spf1 -all', 'v=spf1 ~all'] }).state).toBe('down');
    expect(emailAuthVerdict({ ...good, dkim: [{ selector: 'google', found: false }] }).detail).toContain('selector "google"');
    expect(emailAuthVerdict({ ...good, dmarc: [] }).state).toBe('down');
  });
});

describe('monitor state', () => {
  const down = { state: 'down' as const, detail: 'Answered 503' };
  test('one failure is a warning; the threshold makes it down', () => {
    const first = nextMonitorState({ state: 'up', failures: 0 }, down, 2);
    expect(first).toMatchObject({ state: 'warn', failures: 1 });
    expect(nextMonitorState(first, down, 2)).toMatchObject({ state: 'down', failures: 2 });
  });
  test('a success resets the count', () => {
    expect(nextMonitorState({ state: 'down', failures: 5 }, { state: 'up', detail: 'Answered 200' }, 2)).toMatchObject({ state: 'up', failures: 0 });
  });
  test('worst of several', () => {
    expect(worst(['up', 'warn', 'up'])).toBe('warn');
    expect(worst(['up', 'down', 'warn'])).toBe('down');
  });
  test('uptime from incidents, clipped to the window', () => {
    const from = new Date('2026-12-01T00:00:00Z');
    const to = new Date('2026-12-11T00:00:00Z'); // 10 days
    expect(uptimeShare([], from, to)).toBe(1);
    expect(uptimeShare([{ startedAt: new Date('2026-11-30T00:00:00Z'), endedAt: new Date('2026-12-02T00:00:00Z') }], from, to)).toBeCloseTo(0.9);
    expect(uptimeShare([{ startedAt: new Date('2026-12-10T00:00:00Z'), endedAt: null }], from, to)).toBeCloseTo(0.9);
    expect(formatUptime(0.99999)).toBe('99.99%');
    expect(formatUptime(1)).toBe('100%');
  });
});

describe('dates', () => {
  test('add and count days across months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(daysBetween('2026-12-17', '2027-01-01')).toBe(15);
  });
});

describe('only public addresses are ever reached', () => {
  test.each(['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.5.4', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'fd00:ec2::254', '64:ff9b::a00:1', 'not-an-ip'])('refused: %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  test.each(['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111'])('allowed: %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});
