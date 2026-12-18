/** The receiving desk: look a label up, and when nobody knows the number, ask Shopify once before giving up. */
import { withScope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { isConnected, syncNow } from '../../_shared/shop/sync';
import { localDay } from '../../_shared/shop/days';
import { doorKey, placeOf, type Read } from '../board';
import { P } from '../permissions';
import { cutoffsOf, loadSettings } from '../settings';
import { dueDay, sizeLabel, statusLabel, type PackageSize } from '../rules';
import { activePackages } from './packages';
import { lookUp, type Lookup } from './receive';
import { shop } from './shopify';

/** What the desk shows for one package, ready for the browser. */
export type DeskPackage = { id: string; who: string; place: string; needsPlace: boolean; order: string; paidSize: PackageSize | null; paidLabel: string; tracking: string | null; carrier: string | null; due: 'today' | 'tomorrow' | 'later'; together: number };
export type DeskResult =
  | { kind: 'expected'; typed: string; number: string | null; packages: DeskPackage[] }
  | { kind: 'known'; typed: string; id: string; who: string; status: string; canHold: boolean }
  | { kind: 'unknown'; typed: string; number: string | null; carrier: string | null; waiting: DeskPackage[] };

const ASK_AGAIN_AFTER_MS = 20_000;
const PAGES_AT_THE_DESK = 2;
let lastAsked = 0;

/**
 * An order placed a minute ago may not be here yet. This runs the same read-only check the
 * scheduler does every 15 minutes, with the scheduler's rights, so a runner without access to
 * imports can still match a package. One answer covers every box scanned in the next few seconds.
 */
async function askShopify(ctx: BusinessContext): Promise<boolean> {
  if (ctx.environment !== 'live' || !isConnected(shop) || Date.now() - lastAsked < ASK_AGAIN_AFTER_MS) return false;
  lastAsked = Date.now();
  const asScheduler = { ...ctx, permissions: new Set([...ctx.permissions, shop.permission]) };
  try {
    await syncNow(asScheduler, shop, fetch, PAGES_AT_THE_DESK);
    return true;
  } catch (error) {
    // Shopify not answering must not stop the desk: the box can still be held. The scheduled read reports it.
    if (error instanceof ValidationError) return false;
    throw error;
  }
}

export async function scanLabel(ctx: BusinessContext, raw: string, now: Date = new Date()): Promise<DeskResult> {
  const find = () => withScope(ctx, P.packagesWrite, async (s) => ({ found: await lookUp(s, raw), active: await activePackages(s) }));
  let { found, active } = await find();
  if (found.kind === 'unknown' && (await askShopify(ctx))) ({ found, active } = await find());
  const cutoffs = cutoffsOf(await loadSettings(ctx));
  const zone = ctx.business.timeZone;
  const today = localDay(now, zone);
  const here = active.filter((p) => p.status === 'here').map(doorKey);
  const show = (p: Read): DeskPackage => ({
    id: p.id,
    who: p.recipient ?? 'No name on the order',
    place: placeOf(p),
    needsPlace: !p.building || !p.room,
    order: p.orderNumber ? `#${p.orderNumber}` : '',
    paidSize: p.paidSize,
    paidLabel: sizeLabel(p.paidSize),
    tracking: p.tracking,
    carrier: p.carrier,
    due: dueDay(p.orderedAt ?? now, now, cutoffs, zone) === today ? 'today' : 'tomorrow',
    together: here.filter((k) => k === doorKey(p)).length,
  });
  return present(found, raw.trim(), active.filter((p) => p.status === 'expected' && !p.closed && !p.stale).map(show), show);
}

function present(found: Lookup, typed: string, waiting: DeskPackage[], show: (p: Read) => DeskPackage): DeskResult {
  if (found.kind === 'expected') return { kind: 'expected', typed, number: found.key, packages: found.packages.map(show) };
  if (found.kind === 'unknown') return { kind: 'unknown', typed, number: found.key, carrier: found.carrier, waiting };
  const p = found.package;
  return { kind: 'known', typed, id: p.id, who: p.recipient ?? 'No name', status: p.closed && p.canceledInShopify ? 'The order was refunded' : statusLabel(p.status), canHold: p.status === 'expected' || p.status === 'canceled' };
}
