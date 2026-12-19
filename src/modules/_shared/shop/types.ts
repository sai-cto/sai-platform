/** A Shopify store's orders and customers, as the read-only connection or a Shopify CSV gives them. */

export type ShopProperty = { key: string; value: string };

/** One line of an order. `properties` are the answers a product page's own form collected. */
export type ShopLine = {
  /** Shopify's line id; null when it came from a CSV. */
  lineId: string | null;
  title: string;
  variant: string | null;
  quantity: number;
  /** Units still on the order (refunded and removed ones taken off). */
  currentQuantity: number;
  /** What was paid for the whole line, after discounts, before tax. */
  netCents: number;
  properties: ShopProperty[];
};

export type ShopAddress = { name: string | null; company: string | null; address1: string | null; address2: string | null; city: string | null; province: string | null; zip: string | null; phone: string | null };

export type SourceCustomer = { shopifyId: string; firstName: string; lastName: string; email: string | null; phone: string | null; note: string | null };

export type RiskLevel = 'low' | 'medium' | 'high';

export type SourceOrder = {
  /** "1042": the order name without the "#". */
  orderNumber: string;
  shopifyId: string | null;
  placedAt: Date;
  financialStatus: string;
  fulfillmentStatus: string;
  fulfilledAt: Date | null;
  canceledAt: Date | null;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  refundedCents: number;
  customer: SourceCustomer | null;
  buyerName: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  shipTo: ShopAddress | null;
  shippingMethod: string | null;
  note: string | null;
  tags: string[];
  risk: RiskLevel | null;
  lines: ShopLine[];
};

/** 'website': placed on the business's own website (_shared/storefront), never in Shopify. */
export type ReadFrom = 'shopify' | 'file' | 'website';
export type SyncKind = 'shopify' | 'orders_file' | 'customers_file';
export type SyncProblem = { row: number; message: string };
export type Outcome = 'created' | 'updated' | 'unchanged';
export type SyncCounts = { rowsRead: number; created: number; updated: number; unchanged: number; problems: SyncProblem[] };

/** What Shopify itself says it holds, next to what the console holds. */
export type ShopTotals = { orders: number; customers: number; totalCents: number; refundedCents: number };
export type ShopCheck = { at: string; shopify: ShopTotals; console: ShopTotals; /** Order numbers that are missing here or whose money differs. */ differences: string[] };
