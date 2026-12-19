import { handleShopRequest } from '@/core/sites/shop-site';

/**
 * Every address of a business's shop (src/core/sites/shop-site.ts). src/proxy.ts brings requests
 * here from the shop's own address only. The module answers with whole documents.
 */
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ site: string; path?: string[] }> };

async function handle(request: Request, { params }: Params): Promise<Response> {
  const { site, path = [] } = await params;
  return handleShopRequest(request, site, path);
}

export { handle as GET, handle as POST };
