/**
 * Confirming a move is a manager's step (DECISIONS BOOK-2): paying the deposit never puts the move
 * on the calendar by itself, and a manager may confirm a move whose deposit is not paid, with a
 * reason kept in the notes.
 */
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '@/modules/hhmc/permissions';
import { hhmcJobs, hhmcNotes } from '@/modules/hhmc/schema';
import { afterDepositPaid, bookJob, unconfirmMovesWithoutDeposit } from '@/modules/hhmc/services/booking';
import { gm, payDeposit, signedJob } from './hhmc-helpers';

const jobNow = (ctx: BusinessContext, id: string) =>
  withScope(ctx, P.jobsRead, async (s) => (await s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, id))))[0]);
const notesOf = (ctx: BusinessContext, id: string) =>
  withScope(ctx, P.jobsRead, async (s) => (await s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, id)))).map((n) => n.body));

describe('confirming a move is manual (BOOK-2)', () => {
  it('a paid deposit leaves the move waiting for a manager: "Paid, needs scheduling", not on the calendar', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDeposit(ctx, estimate.id);
    expect(await afterDepositPaid(ctx, job.id)).toBe(false);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    expect((await notesOf(ctx, job.id)).some((n) => /Deposit paid by card/.test(n))).toBe(true);
    await bookJob(ctx, job.id);
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
    expect(await afterDepositPaid(ctx, job.id)).toBe(true);
  });

  it('without the deposit, confirming needs a reason; with one, the move is confirmed and the reason kept', async () => {
    const ctx = await gm();
    const { job } = await signedJob(ctx);
    await expect(bookJob(ctx, job.id)).rejects.toThrow(/is not paid\. To confirm the move without it, give a reason/);
    await expect(bookJob(ctx, job.id, new Date(), { noDepositReason: 'ok' })).rejects.toThrow(/reason/);
    await bookJob(ctx, job.id, new Date(), { noDepositReason: 'Older customer, pays by check on the day' });
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'booked', bookingStatus: 'confirmed' });
    expect((await notesOf(ctx, job.id)).some((n) => /^Confirmed without the deposit .*Reason: Older customer, pays by check on the day$/.test(n))).toBe(true);
  });

  it('a move confirmed without the deposit on purpose is not taken off the calendar by the clean-up script', async () => {
    const ctx = await gm();
    const { job } = await signedJob(ctx);
    await bookJob(ctx, job.id, new Date(), { noDepositReason: 'Regular customer, invoiced after the move' });
    const listed = await withScope(ctx, P.jobsBook, (s) => unconfirmMovesWithoutDeposit(s, { apply: false }));
    expect(listed.map((j) => j.id)).not.toContain(job.id);
  });

  it('the reason is not needed (and not noted) when the deposit is paid', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDeposit(ctx, estimate.id);
    await bookJob(ctx, job.id, new Date(), { noDepositReason: 'not used' });
    expect((await notesOf(ctx, job.id)).some((n) => n.startsWith('Confirmed without the deposit'))).toBe(false);
  });
});
