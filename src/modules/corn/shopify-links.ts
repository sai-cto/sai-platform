/** Links that open the Shopify admin. The store's handle is fixed here: it is not a setting. */
export const STORE_HANDLE = 'qeapm5-gs';
const ADMIN = `https://admin.shopify.com/store/${STORE_HANDLE}`;

export const shopifyHome = `${ADMIN}/orders`;
export const shopifyProducts = `${ADMIN}/products`;
export const shopifyAnalytics = `${ADMIN}/analytics`;
export const shopifyProduct = (productId: string) => `${ADMIN}/products/${encodeURIComponent(productId)}`;

/** An order's own page when its id is known, otherwise the order list searched for its number. */
export function shopifyOrder(order: { orderNumber: string; shopifyId?: string | null }): string {
  return order.shopifyId ? `${ADMIN}/orders/${encodeURIComponent(order.shopifyId)}` : `${ADMIN}/orders?query=${encodeURIComponent(order.orderNumber)}`;
}
