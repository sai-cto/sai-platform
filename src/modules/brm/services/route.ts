/** THE ROUTE: packages leave with a runner, and each one ends at a door or comes back. */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { createRecord, getRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { savePhoto, type Photo } from '../../_shared/kit/photos';
import { check, checkPerson, requireId, requireIds } from '../../_shared/kit/services';
import { addDays } from '../../_shared/shop/days';
import { plural } from '../../_shared/shop/text';
import type { Package } from '../board';
import { attemptEntity, packageEntity, runEntity } from '../entities';
import { P } from '../permissions';
import { brmPackages, brmRuns } from '../schema';
import { lockPackages, packagesByIds, readIn, todayIn } from './packages';

const t = brmPackages;
export const PACKAGE_PHOTO = 'brm.package';
/** The photo is kept with every package it shows, so one door's worth stays small. */
const MAX_AT_ONE_DOOR = 25;
export type Run = typeof brmRuns.$inferSelect;
export type OpenRun = { run: Run; packages: Package[]; delivered: number };

export async function openRuns(s: Scope): Promise<OpenRun[]> {
  const runs = await s.db.select().from(brmRuns).where(and(s.where(brmRuns), isNull(brmRuns.finishedAt))).orderBy(brmRuns.startedAt);
  return Promise.all(runs.map(async (run) => ({ run, ...(await packagesOn(s, run.id)) })));
}

async function packagesOn(s: Scope, runId: string): Promise<{ packages: Package[]; delivered: number }> {
  const rows = await s.db.select().from(t).where(and(s.where(t), eq(t.runId, runId)));
  return { packages: rows.filter((p) => p.status === 'out'), delivered: rows.filter((p) => p.status === 'delivered').length };
}

export async function getRun(s: Scope, id: string): Promise<OpenRun> {
  requireId(id, 'route');
  const run = await getRecord(s, runEntity, id);
  return { run, ...(await packagesOn(s, id)) };
}

/** Takes the chosen packages out of the mailroom. A runner who is already out gets them added to the same route. */
export async function startRun(ctx: BusinessContext, rawIds: string[], rawRunner: string): Promise<Run> {
  const ids = requireIds(rawIds, 'package');
  const runner = (await checkPerson(ctx, rawRunner.trim() || ctx.actor.name))!;
  return withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    const rows = readIn(s, await packagesByIds(s, ids));
    const gone = rows.filter((p) => p.status !== 'here');
    if (gone.length) throw new ValidationError(`${plural(gone.length, 'package is', 'packages are')} not in the mailroom any more. Refresh the page.`);
    const blocked = rows.filter((p) => p.held || p.canceledInShopify || !p.building);
    if (blocked.length) throw new ValidationError(`${blocked.map((p) => p.recipient ?? p.tracking ?? 'One package').join(', ')} cannot go out yet: ${blocked[0].held ? 'find the order first' : blocked[0].canceledInShopify ? 'the order was refunded' : 'the dorm is missing'}.`);
    const [current] = await s.db.select().from(brmRuns).where(and(s.where(brmRuns), eq(brmRuns.runner, runner), eq(brmRuns.day, todayIn(s)), isNull(brmRuns.finishedAt))).limit(1);
    const run = current ?? (await createRecord(s, runEntity, { day: todayIn(s), runner, startedAt: new Date() }));
    for (const p of rows) await updateRecord(s, packageEntity, p.id, { status: 'out', runId: run.id });
    return run;
  });
}

/** Records every chosen package as handed over: at the door of a route, or at the desk. */
export async function deliver(ctx: BusinessContext, rawIds: string[], how: string, photo: Photo | null): Promise<void> {
  const ids = requireIds(rawIds, 'package', MAX_AT_ONE_DOOR);
  const handover = check(z.enum(['person', 'door'], 'Say how it was handed over.'), how);
  await withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    const rows = await packagesByIds(s, ids);
    if (rows.some((p) => p.status !== 'out' && p.status !== 'here')) throw new ValidationError('This was already recorded. Refresh the page.');
    if (rows.some((p) => !p.orderId)) throw new ValidationError('Nobody has ordered this delivery yet. Find its order first, then hand it over.');
    if (rows.some((p) => p.canceledInShopify && p.status === 'here')) throw new ValidationError('The order was refunded. Ask the customer first, then use “Correct a mistake”.');
    if (handover === 'door' && !photo) throw new ValidationError('Take a photo when you leave a package at the door. It is the proof that it arrived.');
    for (const p of rows) {
      if (photo) await savePhoto(s, photo, PACKAGE_PHOTO, p.id);
      await updateRecord(s, packageEntity, p.id, { status: 'delivered', deliveredAt: new Date(), deliveredBy: ctx.actor.name, handover, recordedLater: false });
    }
  });
}

/** Nobody could take it: it comes back to the mailroom for the next day. */
export async function couldNotDeliver(ctx: BusinessContext, rawIds: string[], rawReason: string): Promise<void> {
  const ids = requireIds(rawIds, 'package');
  const reason = check(z.string().trim().min(1, 'Say what happened.').max(300, 'That is too long (at most 300 characters).'), rawReason);
  await withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    const rows = await packagesByIds(s, ids);
    if (rows.some((p) => p.status !== 'out')) throw new ValidationError('This was already recorded. Refresh the page.');
    for (const p of rows) {
      await createRecord(s, attemptEntity, { packageId: p.id, runId: p.runId, at: new Date(), byName: ctx.actor.name, reason });
      await updateRecord(s, packageEntity, p.id, { status: 'here', runId: null, dueOn: addDays(todayIn(s), 1) });
    }
  });
}

/** The runner is back. Anything still marked as out is in the mailroom again, promised for the same day as before. */
export async function finishRun(ctx: BusinessContext, id: string): Promise<string> {
  return withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    const { run, packages } = await getRun(s, id);
    if (run.finishedAt) throw new ValidationError('This route is already finished.');
    for (const p of packages) await updateRecord(s, packageEntity, p.id, { status: 'here', runId: null });
    await updateRecord(s, runEntity, id, { finishedAt: new Date() });
    return packages.length ? `Route finished. ${plural(packages.length, 'package')} back in the mailroom.` : 'Route finished.';
  });
}

export const recentRuns = (s: Scope, limit = 10) =>
  s.db
    .select({ run: brmRuns, delivered: sql<number>`(select count(*)::int from ${brmPackages} p where p.run_id = ${brmRuns}.id and p.status = 'delivered' and p.archived_at is null)` })
    .from(brmRuns)
    .where(and(s.where(brmRuns), sql`${brmRuns.finishedAt} is not null`))
    .orderBy(desc(brmRuns.startedAt))
    .limit(limit);
