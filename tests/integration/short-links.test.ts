/**
 * Short customer links (src/core/links/short.ts): "/e/1042-k7Qp9xRm2a" stands for a signed link
 * token. The code is the secret; anything wrong with the link reveals nothing; old long links
 * redirect to the short one; the customer link host serves customer pages only.
 */
import { describe, expect, it } from 'vitest';
import { buildLinkContext, shortLinkForToken, signLink } from '@/core/links/links';
import { customerHostDecision } from '@/core/links/customer-host';
import { formatShortRef, newShortCode, numberForLink, parseShortRef, resolveShortLink, SHORT_CODE_ALPHABET, SHORT_CODE_LENGTH } from '@/core/links/short';
import { withScope } from '@/core/db/scope';
import { customerLinkFor, sendEstimate } from '@/modules/hhmc/services/estimates';
import { PURPOSE } from '@/modules/hhmc/services/common';
import { P } from '@/modules/hhmc/permissions';
import { gm, newJob } from './hhmc-helpers';

const DAY = 24 * 3600 * 1000;
const SHORT = /^https?:\/\/[^/]+\/e\/(\d+)-([A-Za-z0-9]{10})$/;

async function estimateWithLink() {
  const ctx = await gm();
  const job = await newJob(ctx);
  const estimate = await sendEstimate(ctx, job.id);
  const link = await customerLinkFor(ctx, estimate.id);
  return { ctx, job, estimate, link };
}

describe('short link format', () => {
  it('codes are 10 characters from an alphabet without look-alikes', () => {
    for (const ch of '01OolI') expect(SHORT_CODE_ALPHABET).not.toContain(ch);
    const codes = new Set(Array.from({ length: 500 }, () => newShortCode()));
    expect(codes.size).toBe(500);
    for (const code of codes) {
      expect(code).toHaveLength(SHORT_CODE_LENGTH);
      expect([...code].every((c) => SHORT_CODE_ALPHABET.includes(c))).toBe(true);
    }
  });

  it('the number in a link is the document number digits only', () => {
    expect(numberForLink('E-001042')).toBe('1042');
    expect(numberForLink('I-002210')).toBe('2210');
    expect(numberForLink('no digits')).toBe('0');
  });

  it('only exactly "<digits>-<10 code characters>" parses', () => {
    const code = newShortCode();
    expect(parseShortRef(formatShortRef('1042', code))).toEqual({ number: '1042', code });
    for (const bad of ['1042', `1042-${code}x`, `1042-${code.slice(1)}`, `abc-${code}`, `1042-${code.slice(1)}0`, `1042-${code.slice(1)}l`, '', '-'.repeat(50)])
      expect(parseShortRef(bad), bad).toBeNull();
  });
});

describe('short links resolve to the signed link', () => {
  it('an estimate link is "/e/<number>-<code>", with nothing personal in it, and opens the estimate', async () => {
    const { estimate, link } = await estimateWithLink();
    const match = SHORT.exec(link);
    expect(match, link).not.toBeNull();
    expect(match![1]).toBe(numberForLink(estimate.estimateNumber));
    expect(link).not.toMatch(/Parity|Tester|example\.com|Test St/i);
    const token = await resolveShortLink('e', `${match![1]}-${match![2]}`);
    const customer = await buildLinkContext(token!);
    expect(customer.link?.purpose).toBe(PURPOSE.estimate);
    expect(customer.link?.subjectId).toBe(estimate.id);
  });

  it('the same document keeps the same short link', async () => {
    const { ctx, estimate, link } = await estimateWithLink();
    expect(await customerLinkFor(ctx, estimate.id)).toBe(link);
  });

  it('a wrong code, kind or number, or an expired link, resolves to nothing', async () => {
    const { link } = await estimateWithLink();
    const [, number, code] = SHORT.exec(link)!;
    const other = code.slice(0, -1) + (code.endsWith('a') ? 'b' : 'a');
    expect(await resolveShortLink('e', `${number}-${other}`)).toBeNull();
    expect(await resolveShortLink('i', `${number}-${code}`)).toBeNull();
    expect(await resolveShortLink('e', `${Number(number) + 1}-${code}`)).toBeNull();
    expect(await resolveShortLink('e', code)).toBeNull();
    expect(await resolveShortLink('e', `${number}-${code}`, new Date(Date.now() + 400 * DAY))).toBeNull();
    expect(await resolveShortLink('e', `${number}-${code}`)).not.toBeNull();
  });

  it('an old long link is redirected to the same short link', async () => {
    const { ctx, estimate, link } = await estimateWithLink();
    const token = await withScope(ctx, P.estimatesWrite, async (s) =>
      signLink(s.ctx, { purpose: PURPOSE.estimate, subjectId: estimate.id, expiresAt: new Date(Date.now() + 10 * DAY) }),
    );
    const short = await shortLinkForToken(token);
    expect(link.endsWith(`/${short}`)).toBe(true);
  });

  it('a long link sent before short links existed gets one on first use', async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    const estimate = await sendEstimate(ctx, job.id);
    const token = await withScope(ctx, P.estimatesWrite, async (s) =>
      signLink(s.ctx, { purpose: PURPOSE.estimate, subjectId: estimate.id, expiresAt: new Date(Date.now() + 10 * DAY) }),
    );
    const short = await shortLinkForToken(token);
    expect(short).toMatch(/^e\/\d+-[A-Za-z0-9]{10}$/);
    expect(await resolveShortLink('e', short!.slice(2))).toBe(token);
  });

  it('a tampered long link is not redirected', async () => {
    await expect(shortLinkForToken('not.a-real-token')).rejects.toThrow();
  });
});

describe('the customer link host serves customer pages only', () => {
  const env = { CUSTOMER_LINK_URL: 'https://pay.example.com', CUSTOMER_LINK_HOME_URL: 'https://www.example.com' } as unknown as NodeJS.ProcessEnv;
  const on = (path: string) => customerHostDecision('pay.example.com', path, env).action;

  it('serves short link pages, their files and assets', () => {
    for (const path of ['/e/1042-k7Qp9xRm2a', '/i/2210-m3Tz8aQw4e', '/e/1042-k7Qp9xRm2a/file/signed-copy', '/_next/static/chunks/x.js', '/icon.svg']) expect(on(path), path).toBe('pass');
  });

  it('every console, sign-in, API or old-link route is "not found"', () => {
    for (const path of ['/console', '/console/hhmc/live/app', '/login', '/access', '/api/health', '/api/auth/microsoft/start', '/l/sometoken', '/portal/hhmc', '/x/1-abc', '/e', '/sw.js'])
      expect(on(path), path).toBe('not-found');
  });

  it('the bare address goes to the website', () => {
    expect(customerHostDecision('pay.example.com', '/', env)).toEqual({ action: 'redirect', location: 'https://www.example.com' });
  });

  it('other hosts, and setups without a customer link address, are not affected', () => {
    expect(customerHostDecision('console.example.com', '/console', env).action).toBe('pass');
    expect(customerHostDecision('pay.example.com', '/console', {} as NodeJS.ProcessEnv).action).toBe('pass');
  });
});
