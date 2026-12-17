/**
 * The daily run that moves leases along (manifest scheduledTasks, before billing): a lease whose last
 * day has passed becomes past, and a signed one whose first day has come becomes current. Leases
 * AppFolio runs get their status from the import, except one that has ended and is in the way of the
 * next lease here.
 */
import { and, ne } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { updateRecord } from '@/core/records/records';
import { leaseEntity } from '../entities';
import { statusPatch } from '../lease-rules';
import { isActive } from '../rules';
import { sareLeases } from '../schema';
import { runHere } from '../switchover';
import { lockUnit } from './lease-store';
import { today } from './portfolio';

type Lease = typeof sareLeases.$inferSelect;

async function openOn(s: Scope): Promise<Lease[]> {
  return s.db.select().from(sareLeases).where(and(s.where(sareLeases), ne(sareLeases.status, 'past')));
}

export async function rollLeasesInScope(s: Scope, now: Date): Promise<string> {
  const day = today(now);
  const changes = (leases: Lease[]) => leases.filter((l) => statusPatch(l, day).status);
  const units = [...new Set(changes(await openOn(s)).map((l) => l.unitId))].sort();
  if (!units.length) return 'no lease to move along';
  for (const unitId of units) await lockUnit(s, unitId);
  const leases = (await openOn(s)).filter((l) => units.includes(l.unitId)); // read again under the locks
  const starting = changes(leases).filter((l) => runHere(l) && statusPatch(l, day).status === 'current');
  const ending = changes(leases).filter((l) => statusPatch(l, day).status === 'past' && (runHere(l) || starting.some((n) => n.unitId === l.unitId)));
  for (const l of ending) await updateRecord(s, leaseEntity, l.id, statusPatch(l, day));
  // One lease at a time lives on a unit: if somebody is still there, the next one waits for a manager.
  const occupied = new Set(leases.filter((l) => isActive(l.status) && !ending.includes(l)).map((l) => l.unitId));
  let started = 0;
  for (const l of starting) {
    if (occupied.has(l.unitId)) continue;
    occupied.add(l.unitId);
    await updateRecord(s, leaseEntity, l.id, statusPatch(l, day));
    started += 1;
  }
  const waiting = starting.length - started;
  return `leases started ${started}, ended ${ending.length}${waiting ? `, waiting for an earlier lease to end ${waiting}` : ''}`;
}
