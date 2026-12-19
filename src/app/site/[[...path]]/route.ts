import { loadCustomerSite } from '@/core/sites/customer-site';

/**
 * Every address of the customer site (src/core/sites). src/proxy.ts brings requests here from the
 * site's own host only. The module that runs the site answers: it writes whole documents, so the
 * console's layout and styles are never on them.
 */
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ path?: string[] }> };

async function handle(request: Request, { params }: Params): Promise<Response> {
  const [site, { path = [] }] = await Promise.all([loadCustomerSite(), params]);
  return site.handle(request, path);
}

export { handle as GET, handle as POST };
