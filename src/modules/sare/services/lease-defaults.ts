/** What the new lease form starts with: the unit's own numbers, and the applicant it is for. */
import { and, eq } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { isUuid } from '@/core/ids';
import { can } from '@/core/rbac/permissions';
import { P } from '../permissions';
import { leaseYearStart } from '../rules';
import { sareApplications, sareUnits } from '../schema';
import { today } from './portfolio';

export type LeaseDefaults = {
  unitId: string;
  applicationId: string | null;
  terms: { startDate: string; endDate: string; rentCents: number; depositCents: number; signing: string; notes: string };
  person: { firstName: string; lastName: string; email: string; phone: string };
};

/** "First Middle Last" as the form's two names: the last word is the last name. */
function splitName(name: string): { firstName: string; lastName: string } {
  const words = name.trim().split(/\s+/);
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1) ?? '' };
}

export async function leaseDefaults(s: Scope, from: { unitId?: string; applicationId?: string }): Promise<LeaseDefaults> {
  const [application] = from.applicationId && isUuid(from.applicationId) && can(s.ctx, P.leasingRead) ? await s.db.select().from(sareApplications).where(and(s.where(sareApplications), eq(sareApplications.id, from.applicationId))) : [];
  const unitId = application?.unitId ?? from.unitId ?? '';
  const [unit] = isUuid(unitId) ? await s.db.select().from(sareUnits).where(and(s.where(sareUnits), eq(sareUnits.id, unitId))) : [];
  const year = leaseYearStart(today()) + 1;
  const startDate = application?.leaseStart ?? application?.desiredMoveIn ?? `${year}-06-01`;
  const ends = leaseYearStart(startDate) + 1;
  return {
    unitId: unit?.id ?? '',
    applicationId: application?.id ?? null,
    terms: { startDate, endDate: `${ends}-05-31`, rentCents: unit?.marketRentCents ?? 0, depositCents: unit?.defaultDepositCents ?? 0, signing: 'none', notes: '' },
    person: { ...(application ? splitName(application.applicant) : { firstName: '', lastName: '' }), email: '', phone: '' },
  };
}
