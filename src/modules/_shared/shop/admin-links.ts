/** Where things are in a store's own Shopify admin. Links for a signed-in person, nothing more. */
export const shopAdmin = (handle: string) => {
  const home = `https://admin.shopify.com/store/${handle}`;
  return { home, orders: `${home}/orders`, customers: `${home}/customers`, order: (shopifyId: string | null, orderNumber: string) => (shopifyId ? `${home}/orders/${shopifyId}` : `${home}/orders?query=${encodeURIComponent(orderNumber)}`) };
};
export type ShopAdmin = ReturnType<typeof shopAdmin>;
