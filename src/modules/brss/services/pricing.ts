/**
 * Automatic charges: the lines the pricing rules add to an order from its items and its visit
 * (storage, shipping, peak fee, packing). Run on the crew's "charges" step and by a manager's
 * "Recalculate charges". Unpaid automatic lines are brought in step with the items; paid lines
 * are never touched, and nothing is ever charged twice for the same item.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { archiveRecord, updateRecord } from '@/core/records/records';
import { orderItemEntity } from '../entities';
import { inPeakWindow, isPackingPeak, lineTotalCents, packingQuantityHundredths, shipHomeLines, storageLine } from '../rules';
import { brssArticles, brssOrderArticles, type LineKind } from '../schema';
import { loadCatalog, loadRates, loadZipZones } from './catalog';
import { activeLines, addLine, recalcOrder, type NewLine, type Order, type OrderLine } from './orders';
import { loadSettings } from './settings';
import { zoneForZip } from '../rules';

type Visit = { id: string; day: string | null; packingAnswer: 'yes' | 'no' | null; packingHours: number | null } | null;

const ITEM_KINDS: LineKind[] = ['storage', 'ship_home', 'ship_cornell', 'flat_rate_shipping'];

/**
 * Brings the order's unpaid automatic lines in step with its items and (when given) the visit.
 * Returns the shipping problem that must stop the crew before payment, if any.
 */
export async function syncAutomaticLines(s: Scope, order: Order, visit: Visit): Promise<{ shippingError: string | null }> {
  const settings = await loadSettings(s);
  const catalog = await loadCatalog(s);
  const serviceDay = visit?.day ?? null;
  // Items added in this app (links imported from Salesforce were priced there already).
  const items = await s.db
    .select({ article: brssArticles, link: brssOrderArticles })
    .from(brssOrderArticles)
    .innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId))
    .where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, order.id), isNull(brssOrderArticles.sfId), isNull(brssArticles.archivedAt)));
  const lines = await activeLines(s, order.id);
  const wanted: (NewLine & { articleId: string | null })[] = [];
  let shippingError: string | null = null;

  if (order.types.includes('storage')) {
    for (const { article } of items) {
      const product = article.productId ? catalog.byId.get(article.productId) : null;
      const line = storageLine({
        type: article.type,
        billableWeight: article.billableWeight,
        product: product ? { id: product.id, name: product.name, priceCents: product.priceCents, isOther: product.role === 'other_non_boxed' } : null,
        otherStoragePriceCents: article.otherStoragePriceCents,
        termMonths: order.storageTermMonths,
        termProducts: catalog.termProducts,
        overweightThresholdLbs: settings.overweightThresholdLbs,
      });
      if (line) wanted.push({ ...line, description: `${article.articleNumber}: ${line.description}`, kind: 'storage', automatic: true, articleId: article.id, serviceDate: serviceDay });
    }
  }

  if (order.types.includes('ship_to_home')) {
    const boxes = items.filter(({ article }) => article.type === 'standard_box').map(({ article }) => ({ articleId: article.id, billableWeight: article.billableWeight ?? 0, number: article.articleNumber }));
    const result = shipHomeLines({ zone: order.shipHomeZone, boxes, rates: await loadRates(s, order.shipHomeZone) });
    shippingError = result.error;
    const product = catalog.byRole.ship_to_home;
    for (const line of result.lines) {
      const box = boxes.find((b) => b.articleId === line.articleId);
      wanted.push({ productId: product?.id ?? null, description: `${box?.number}: Ship to Home, zone ${order.shipHomeZone}, ${box?.billableWeight} lb`, unitPriceCents: line.unitPriceCents, kind: 'ship_home', automatic: true, articleId: line.articleId, serviceDate: serviceDay });
    }
  }

  if (order.types.includes('ship_to_cornell')) {
    const zipZones = await loadZipZones(s);
    for (const { article, link } of items.filter(({ article: a }) => a.type === 'standard_box')) {
      if (link.cornellShippingAccount) {
        const flat = catalog.byRole.flat_rate_cornell;
        if (flat) wanted.push({ productId: flat.id, description: `${article.articleNumber}: ${flat.name}`, unitPriceCents: flat.priceCents, kind: 'flat_rate_shipping', automatic: true, articleId: article.id, serviceDate: serviceDay });
        const zone = zoneForZip(link.receivedFromZip, zipZones);
        const rate = (await loadRates(s, zone)).find((r) => r.weightLbs === (article.billableWeight ?? 0))?.shipCornellCents ?? 0;
        const product = catalog.byRole.ship_to_cornell;
        if (rate > 0) wanted.push({ productId: product?.id ?? null, description: `${article.articleNumber}: Ship to Cornell from ${link.receivedFromZip ?? 'unknown zip'}, ${article.billableWeight} lb`, unitPriceCents: rate, kind: 'ship_cornell', automatic: true, articleId: article.id, serviceDate: serviceDay });
      } else {
        const flat = catalog.byRole.flat_rate_third_party;
        if (flat) wanted.push({ productId: flat.id, description: `${article.articleNumber}: ${flat.name}`, unitPriceCents: flat.priceCents, kind: 'flat_rate_shipping', automatic: true, articleId: article.id, serviceDate: serviceDay });
      }
    }
  }

  // Item lines: keep what is paid, update or add what is unpaid, drop unpaid lines whose item went away.
  const key = (kind: string, articleId: string | null) => `${kind}:${articleId}`;
  const existing = lines.filter((line) => ITEM_KINDS.includes(line.kind) && line.automatic);
  const seen = new Set<string>();
  for (const want of wanted) {
    const k = key(want.kind, want.articleId);
    seen.add(k);
    const current = existing.find((line) => key(line.kind, line.articleId) === k);
    if (!current) await addLine(s, order.id, want);
    else if (current.status !== 'paid' && (current.unitPriceCents !== want.unitPriceCents || current.description !== want.description))
      await updateRecord(s, orderItemEntity, current.id, { unitPriceCents: want.unitPriceCents, totalCents: lineTotalCents(want.unitPriceCents, current.quantityHundredths), description: want.description, productId: want.productId });
  }
  for (const line of existing) if (line.status !== 'paid' && !seen.has(key(line.kind, line.articleId)) && !line.sfId) await archiveRecord(s, orderItemEntity, line.id);

  // Peak fee: once per order, when the visit day is inside the window, unless a manager waived it.
  const peak = catalog.byRole.peak_fee;
  const hasPeak = lines.some((line) => line.kind === 'peak_fee' || (peak && line.productId === peak.id));
  if (visit && peak && peak.priceCents > 0 && !order.peakFeeWaived && !hasPeak && inPeakWindow(serviceDay, settings.peakFeeStart, settings.peakFeeEnd))
    await addLine(s, order.id, { productId: peak.id, description: peak.name, unitPriceCents: peak.priceCents, kind: 'peak_fee', automatic: true, appointmentId: visit.id, serviceDate: serviceDay });

  // Packing: one line per visit, from the crew's answer.
  if (visit) await syncPackingLine(s, order, visit, lines);

  await recalcOrder(s, order.id);
  return { shippingError };
}

async function syncPackingLine(s: Scope, order: Order, visit: NonNullable<Visit>, lines: OrderLine[]): Promise<void> {
  const settings = await loadSettings(s);
  const catalog = await loadCatalog(s);
  const current = lines.find((line) => line.kind === 'packing' && line.appointmentId === visit.id);
  const quantity = visit.packingAnswer === 'yes' ? packingQuantityHundredths(visit.packingHours) : null;
  if (!quantity) {
    if (current && current.status !== 'paid') await archiveRecord(s, orderItemEntity, current.id);
    return;
  }
  const product = (isPackingPeak(visit.day, settings.packingPeakMonths) ? catalog.byRole.packing_peak : null) ?? catalog.byRole.packing;
  if (!product) return;
  const description = `Packing: ${visit.packingHours} h entered, ${quantity / 100} h charged`;
  if (!current) await addLine(s, order.id, { productId: product.id, description, unitPriceCents: product.priceCents, quantityHundredths: quantity, kind: 'packing', automatic: true, appointmentId: visit.id, serviceDate: visit.day });
  else if (current.status !== 'paid') await updateRecord(s, orderItemEntity, current.id, { productId: product.id, description, unitPriceCents: product.priceCents, quantityHundredths: quantity, totalCents: lineTotalCents(product.priceCents, quantity) });
}
