/**
 * Where a business's field (crew) portal lives: /field/<business> for live work and
 * /field/<business>/test for test mode.
 */
export function fieldBasePath(slug: string, environment: 'live' | 'sandbox'): string {
  return `/field/${slug}${environment === 'sandbox' ? '/test' : ''}`;
}
