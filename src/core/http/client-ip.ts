/**
 * The visitor's own address. Every proxy in front of the console appends the address it saw to
 * X-Forwarded-For, so the trustworthy entries are the last ones:
 *   - straight to AWS's load balancer:   "<anything the browser sent>, <visitor>"
 *   - through CloudFront (the pay. and console. addresses): "<…>, <visitor>, <CloudFront>"
 * CloudFront marks what it forwards (X-Amz-Cf-Id, and itself in Via). Somebody who goes around it,
 * straight to the load balancer, can fake that mark and so choose the address we see: treat it as
 * a record and a brake on busy bots (public-door.ts), never as proof or permission.
 */
export function clientIp(headers: Pick<Headers, 'get'>): string | null {
  const hops = (headers.get('x-forwarded-for') ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const throughCloudFront = Boolean(headers.get('x-amz-cf-id')) || /cloudfront/i.test(headers.get('via') ?? '');
  const visitor = throughCloudFront && hops.length > 1 ? hops.at(-2) : hops.at(-1);
  return visitor ?? headers.get('x-real-ip')?.trim() ?? null;
}
