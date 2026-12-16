import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

const VISITOR = '203.0.113.9';
const CLOUDFRONT = '198.51.100.7';

describe('clientIp', () => {
  it('straight to the load balancer: the last entry, never what the browser sent', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': `1.2.3.4, ${VISITOR}` }))).toBe(VISITOR);
  });

  it('through CloudFront: the visitor, not CloudFront itself', () => {
    const forwarded = `1.2.3.4, ${VISITOR}, ${CLOUDFRONT}`;
    expect(clientIp(new Headers({ 'x-forwarded-for': forwarded, 'x-amz-cf-id': 'abc' }))).toBe(VISITOR);
    expect(clientIp(new Headers({ 'x-forwarded-for': forwarded, via: '2.0 abc.cloudfront.net (CloudFront)' }))).toBe(VISITOR);
  });

  it('nothing known: null', () => {
    expect(clientIp(new Headers())).toBeNull();
    expect(clientIp(new Headers({ 'x-amz-cf-id': 'abc', 'x-forwarded-for': VISITOR }))).toBe(VISITOR);
  });
});
