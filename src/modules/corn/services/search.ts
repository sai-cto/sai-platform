/**
 * One search across the Cornellian (Ctrl/Cmd-K): dedications and ads by order number, name or
 * email; yearbook pages, sections and deadlines by name. Each kind only for people who may see it,
 * at most 6 hits each.
 */
import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import type { SearchHit } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDay } from '@/ui/format';
import { P } from '../permissions';
import { AD_STEPS, DEDICATION_STEPS, PAGE_STEPS, sizeLabel, stepLabel } from '../rules';
import { cornAds, cornDeadlines, cornDedications, cornPages, cornSections } from '../schema';
import { containsPattern } from './common';

const PER_KIND = 6;

export async function searchCorn(ctx: BusinessContext, raw: string, basePath: string): Promise<SearchHit[]> {
  const term = raw.trim().replace(/^#/, '');
  if (term.length < 2) return [];
  const like = containsPattern(term);
  return withScope(ctx, P.deskRead, async (s) => {
    const d = cornDedications;
    const a = cornAds;
    const dedications = can(ctx, P.dedicationsRead) ? await s.db.select().from(d).where(and(s.where(d), or(ilike(d.orderNumber, like), ilike(d.buyerName, like), ilike(d.buyerEmail, like)))).orderBy(desc(d.paidOn)).limit(PER_KIND) : [];
    const ads = can(ctx, P.adsRead) ? await s.db.select().from(a).where(and(s.where(a), or(ilike(a.orderNumber, like), ilike(a.advertiser, like), ilike(a.buyerName, like), ilike(a.buyerEmail, like)))).orderBy(desc(a.paidOn)).limit(PER_KIND) : [];
    const pages = can(ctx, P.productionRead)
      ? await s.db.select({ page: cornPages, section: cornSections.name }).from(cornPages).innerJoin(cornSections, eq(cornSections.id, cornPages.sectionId)).where(and(s.where(cornPages), or(ilike(cornPages.title, like), ilike(cornSections.name, like), ilike(cornPages.pageNumber, like)))).orderBy(asc(cornPages.position)).limit(PER_KIND)
      : [];
    const deadlines = await s.db.select().from(cornDeadlines).where(and(s.where(cornDeadlines), ilike(cornDeadlines.title, like))).orderBy(desc(cornDeadlines.dueOn)).limit(PER_KIND);
    return [
      ...dedications.map((r) => ({ group: 'Dedications', label: `#${r.orderNumber} · ${r.buyerName ?? 'No name'}`, detail: `${sizeLabel(r.size)} · ${stepLabel(DEDICATION_STEPS, r.stage)}`, href: `${basePath}/dedications/${r.id}` })),
      ...ads.map((r) => ({ group: 'Ads', label: `#${r.orderNumber} · ${r.advertiser ?? r.buyerName ?? 'No name'}`, detail: `${r.packageName ?? 'Ad'} · ${stepLabel(AD_STEPS, r.stage)}`, href: `${basePath}/ads/${r.id}` })),
      ...pages.map(({ page, section }) => ({ group: 'Yearbook pages', label: page.title, detail: `${section} · ${stepLabel(PAGE_STEPS, page.status)}`, href: `${basePath}/production/pages/${page.id}` })),
      ...deadlines.map((r) => ({ group: 'Deadlines', label: r.title, detail: r.doneOn ? 'Done' : `Due ${formatDay(r.dueOn)}`, href: `${basePath}/calendar?month=${r.dueOn.slice(0, 7)}` })),
    ];
  });
}
