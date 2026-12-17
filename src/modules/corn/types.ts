/** Shapes shared by the tables, the importers and the pages (no database code here). */

/** What a Shopify line item is, worked out from its product title (rules.ts). */
export type ProductKind = 'dedication' | 'ad' | 'yearbook' | 'past_yearbook' | 'register' | 'merch' | 'shipping' | 'other';

/**
 * One line of a Shopify order, as kept on corn_orders.lines. The keys are written in the order
 * Postgres keeps them in (shortest first), so saving the same line again is seen as no change.
 */
export type OrderLine = {
  kind: ProductKind;
  title: string;
  variant: string | null;
  /** What the buyer paid for the whole line, after discounts and before tax and refunds. */
  netCents: number;
  quantity: number;
  /** The number in the product's Shopify admin address, when known. */
  productId: string | null;
};

/** One question of the dedication form and the buyer's answer (keys in Postgres's order, as above). */
export type FormAnswer = { answer: string; question: string };

export type ImportKind = 'sheet' | 'form' | 'orders' | 'shopify';

/** A row an import could not use, in words a manager can act on. */
export type ImportProblem = { row: number; message: string };

export type ImportCounts = { rowsRead: number; created: number; updated: number; unchanged: number; problems: ImportProblem[] };
