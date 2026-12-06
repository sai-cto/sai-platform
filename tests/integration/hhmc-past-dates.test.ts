/**
 * No bookings in the past (DECISIONS BOOK-1): a move date before today (the business's time zone)
 * cannot be confirmed, rescheduled to, or paid for online. A manager may record a move that
 * already happened, with a required reason that is kept in the notes and the activity log.
 */
import { and, eq } from 'drizzle-orm';
import { linkTokenOf } from './link-token';
import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '@/core/errors';
import { buildLinkContext } from '@/core/links/links';
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '@/modules/hhmc/permissions';
import { localDate } from '@/modules/hhmc/rules';
import { hhmcAutomationQueue, hhmcAutomationRules, hhmcNotes } from '@/modules/hhmc/schema';
import { bookJob, jobDaysOf, rescheduleJob } from '@/modules/hhmc/services/booking';
import { customerLinkFor, payDepositByLink } from '@/modules/hhmc/services/estimates';
import { bookedJob, dayFromNow, gm, payDeposit, signedJob, tag } from './hhmc-helpers';

let spread = 0;
/** A different past day for each move, so trucks never clash. */
const pastDay = () => dayFromNow(-(40 + (spread += 3) + Math.floor(Math.random() * 200)));

const without = (ctx: BusinessContext, key: string): BusinessContext => ({ ...ctx, permissions: new Set([...ctx.permissions].filter((k) => k !== key)) });

async function notesOf(ctx: BusinessContext, jobId: string) {
  return withScope(ctx, P.jobsRead, (s) => s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, jobId))));
}

async function triggersOf(ctx: BusinessContext, jobId: string) {
  return withScope(ctx, P.jobsRead, async (s) =>
    (
      await s.db
        .select({ trigger: hhmcAutomationRules.trigger })
        .from(hhmcAutomationQueue)
        .innerJoin(hhmcAutomationRules, eq(hhmcAutomationRules.id, hhmcAutomationQueue.ruleId))
        .where(and(s.where(hhmcAutomationQueue), eq(hhmcAutomationQueue.jobId, jobId)))
    ).map((r) => r.trigger),
  );
}

describe('no bookings in the past', () => {
  it('a move dated before today cannot be confirmed', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx, pastDay());
    await payDeposit(ctx, estimate.id);
    await expect(bookJob(ctx, job.id)).rejects.toThrow(/in the past/);
    await expect(bookJob(ctx, job.id, new Date(), { allowNoTruck: true })).rejects.toThrow(/in the past/);
  });

  it('today is not the past: a move today is confirmed', async () => {
    const ctx = await gm();
    const today = localDate(new Date(), ctx.business.timeZone);
    const { job } = await bookedJob(ctx, today);
    expect(job.id).toBeTruthy();
  });

  it('a manager records a past move with a reason: booked, the reason kept, no email or reminder queued', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx, pastDay());
    await payDeposit(ctx, estimate.id);
    await bookJob(ctx, job.id, new Date(), { allowNoTruck: true, pastMoveReason: 'Moved last month; entered after the import' });
    const notes = await notesOf(ctx, job.id);
    expect(notes.some((n) => /Recorded as a past move/.test(n.body) && /entered after the import/.test(n.body))).toBe(true);
    const triggers = await triggersOf(ctx, job.id);
    expect(triggers).not.toContain('job_booked');
    expect(triggers).not.toContain('move_reminder');
  });

  it('the override needs the manager permission and a real reason', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx, pastDay());
    await payDeposit(ctx, estimate.id);
    await expect(bookJob(without(ctx, P.jobsBookPast), job.id, new Date(), { pastMoveReason: 'Moved last month' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(bookJob(ctx, job.id, new Date(), { pastMoveReason: 'ok' })).rejects.toThrow(/reason/);
    await expect(bookJob(ctx, job.id, new Date(), { pastMoveReason: '   ' })).rejects.toThrow(/in the past/);
  });

  it('a booked move cannot be rescheduled into the past without the override; with it, it can', async () => {
    const ctx = await gm();
    const { job } = await bookedJob(ctx);
    const past = pastDay();
    await expect(rescheduleJob(ctx, job.id, { date: past })).rejects.toThrow(/in the past/);
    await expect(rescheduleJob(without(ctx, P.jobsBookPast), job.id, { date: past, pastMoveReason: 'It happened earlier' })).rejects.toBeInstanceOf(ForbiddenError);
    await rescheduleJob(ctx, job.id, { date: past, allowNoTruck: true, pastMoveReason: 'It happened earlier than planned' });
    const [first] = await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id));
    expect(first.dayDate).toBe(past);
    expect((await notesOf(ctx, job.id)).some((n) => /Recorded as a past move/.test(n.body))).toBe(true);
  });

  it("a customer cannot pay a deposit online for a move date that has passed (nothing is charged)", async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx, pastDay());
    const customer = await buildLinkContext(await linkTokenOf(await customerLinkFor(ctx, estimate.id)));
    await expect(payDepositByLink(customer, { attemptKey: `t${tag()}` })).rejects.toThrow(/move date on this estimate has passed/);
  });
});
