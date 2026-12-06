/** The price list, storage-term prices, shipping zones and rates. */
import { and, asc, eq } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { productEntity, zipZoneEntity, zoneRateEntity } from '../entities';
import { P } from '../permissions';
import { zoneForZip, type TermProduct, type ZoneRate } from '../rules';
import { brssProducts, brssStorageTermProducts, brssZipZones, brssZoneRates, type ProductFamily, type ProductRole } from '../schema';
import { blankToNull, oneOf, optionalInt, optionalOneOf, requiredCents } from './common';

export type Product = typeof brssProducts.$inferSelect;

export const FAMILIES: ProductFamily[] = ['Storage', 'Flat Rate Box', 'Shipping', 'Supplies', 'Misc', 'Pre-Arrival', 'Other'];
export const ROLE_LABELS: Record<ProductRole, string> = {
  insurance: 'Extra insurance',
  late_reschedule: 'Late reschedule fee',
  late_cancel: 'Late cancellation fee',
  no_show: 'No-show fee',
  peak_fee: 'Peak fee',
  packing: 'Packing (per hour)',
  packing_peak: 'Packing in peak months (per hour)',
  overdue_storage: 'Overdue storage (monthly)',
  prearrival: 'Pre-arrival',
  ship_to_home: 'Ship to Home (line product)',
  ship_to_cornell: 'Ship to Cornell (line product)',
  other_non_boxed: '"Other" non-boxed item',
  flat_rate_cornell: 'Flat rate: Cornell shipping account',
  flat_rate_third_party: 'Flat rate: other carrier',
  supplies_delivery: 'Supplies delivery fee',
  tip: 'Gratuity',
};
export const ROLES = Object.keys(ROLE_LABELS) as ProductRole[];
/** The fees a manager sets on the Settings page (each is the price of the product with that role). */
export const FEE_ROLES: ProductRole[] = ['late_reschedule', 'late_cancel', 'no_show', 'peak_fee', 'packing', 'packing_peak', 'supplies_delivery', 'flat_rate_cornell', 'flat_rate_third_party'];

export type Catalog = {
  products: Product[];
  byId: Map<string, Product>;
  byRole: Partial<Record<ProductRole, Product>>;
  termProducts: (TermProduct & { name: string })[];
};

export async function loadCatalog(s: Scope): Promise<Catalog> {
  const products = await s.db.select().from(brssProducts).where(s.where(brssProducts)).orderBy(asc(brssProducts.family), asc(brssProducts.name));
  const byId = new Map(products.map((p) => [p.id, p]));
  const byRole: Catalog['byRole'] = {};
  for (const product of products) if (product.role && product.isActive && !byRole[product.role]) byRole[product.role] = product;
  const terms = await s.db.select().from(brssStorageTermProducts).where(s.where(brssStorageTermProducts));
  const termProducts = terms.flatMap((row) => {
    const product = byId.get(row.productId);
    return product ? [{ termMonths: row.termMonths, isOverweight: row.isOverweight, productId: row.productId, priceCents: product.priceCents, name: product.name }] : [];
  });
  return { products, byId, byRole, termProducts };
}

export function getCatalog(ctx: BusinessContext): Promise<Catalog> {
  return withScope(ctx, P.crewUse, loadCatalog);
}

/** The fee a role's product carries; 0 (fee off) when there is no such active product. */
export function feeCents(catalog: Catalog, role: ProductRole): number {
  return catalog.byRole[role]?.priceCents ?? 0;
}

export async function loadZipZones(s: Scope) {
  return s.db.select({ id: brssZipZones.id, zipLow: brssZipZones.zipLow, zipHigh: brssZipZones.zipHigh, zone: brssZipZones.zone }).from(brssZipZones).where(s.where(brssZipZones)).orderBy(asc(brssZipZones.zipLow));
}

export async function zoneOf(s: Scope, zip: string | null | undefined): Promise<number | null> {
  if (!zip) return null;
  return zoneForZip(zip, await loadZipZones(s));
}

export async function loadRates(s: Scope, zone: number | null): Promise<ZoneRate[]> {
  if (zone == null) return [];
  return s.db
    .select({ zone: brssZoneRates.zone, weightLbs: brssZoneRates.weightLbs, shipHomeCents: brssZoneRates.shipHomeCents, shipCornellCents: brssZoneRates.shipCornellCents })
    .from(brssZoneRates)
    .where(and(s.where(brssZoneRates), eq(brssZoneRates.zone, zone)));
}

// ---- manager edits ---------------------------------------------------------------------------

function productInput(raw: Record<string, string>) {
  const name = blankToNull(raw.name, 120);
  if (!name) throw new ValidationError('Enter the product name.');
  return {
    name,
    family: oneOf(raw.family, FAMILIES, 'a family'),
    priceCents: requiredCents(raw.price, 'The price'),
    description: blankToNull(raw.description, 500),
    isActive: raw.isActive !== 'no',
    nonBoxed: raw.nonBoxed === 'yes',
    role: optionalOneOf(raw.role, ROLES, 'a use'),
  };
}

export function createProduct(ctx: BusinessContext, raw: Record<string, string>) {
  return withScope(ctx, P.catalogManage, (s) => createRecord(s, productEntity, productInput(raw)));
}

export function updateProduct(ctx: BusinessContext, id: string, raw: Record<string, string>) {
  return withScope(ctx, P.catalogManage, (s) => updateRecord(s, productEntity, id, productInput(raw)));
}

export function setProductPrice(ctx: BusinessContext, id: string, price: string) {
  return withScope(ctx, P.catalogManage, (s) => updateRecord(s, productEntity, id, { priceCents: requiredCents(price, 'The price') }));
}

export function saveZipZone(ctx: BusinessContext, id: string | null, raw: Record<string, string>) {
  return withScope(ctx, P.catalogManage, async (s) => {
    const zipLow = (raw.zipLow ?? '').trim();
    const zipHigh = (raw.zipHigh ?? '').trim() || zipLow;
    if (!/^\d{3}$|^\d{5}$/.test(zipLow) || !/^\d{3}$|^\d{5}$/.test(zipHigh) || zipLow.length !== zipHigh.length) throw new ValidationError('Enter 3-digit prefixes (like 100 to 149) or 5-digit zips (like 14850 to 14853).');
    if (zipHigh < zipLow) throw new ValidationError('"To" cannot be below "From".');
    const zone = optionalInt(raw.zone, 'The zone');
    if (zone == null || zone < 1 || zone > 99) throw new ValidationError('Enter the zone number.');
    const values = { zipLow, zipHigh, zone };
    return id ? updateRecord(s, zipZoneEntity, id, values) : createRecord(s, zipZoneEntity, values);
  });
}

export function removeZipZone(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.catalogManage, (s) => archiveRecord(s, zipZoneEntity, id));
}

export function saveZoneRate(ctx: BusinessContext, raw: Record<string, string>) {
  return withScope(ctx, P.catalogManage, async (s) => {
    const zone = optionalInt(raw.zone, 'The zone');
    const weightLbs = optionalInt(raw.weightLbs, 'The weight');
    if (zone == null || weightLbs == null || weightLbs < 1 || weightLbs > 150) throw new ValidationError('Enter the zone and a weight from 1 to 150 lb.');
    const shipHomeCents = requiredCents(raw.shipHome, 'The Ship to Home price');
    if (shipHomeCents <= 0) throw new ValidationError('A box is never shipped for $0: enter a price above zero.');
    const [existing] = await s.db.select({ id: brssZoneRates.id }).from(brssZoneRates).where(and(s.where(brssZoneRates), eq(brssZoneRates.zone, zone), eq(brssZoneRates.weightLbs, weightLbs))).limit(1);
    return existing ? updateRecord(s, zoneRateEntity, existing.id, { shipHomeCents }) : createRecord(s, zoneRateEntity, { zone, weightLbs, shipHomeCents });
  });
}

/** For the price list screen. */
export function listZipZones(ctx: BusinessContext) {
  return withScope(ctx, P.catalogManage, loadZipZones);
}

export function listZoneRates(ctx: BusinessContext, zone: number) {
  return withScope(ctx, P.catalogManage, async (s) => (await loadRates(s, zone)).sort((a, b) => a.weightLbs - b.weightLbs));
}
