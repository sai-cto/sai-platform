/** Lists start with the most recent: the work requests list, and the invoices on a work request. */
import { describe, expect, it } from 'vitest';
import { createInvoice, voidInvoice } from '@/modules/hhmc/services/invoices';
import { listJobs } from '@/modules/hhmc/services/jobs';
import { jobPage } from '@/modules/hhmc/services/views';
import { bookedJob, dayFromNow, gm, newJob } from './hhmc-helpers';

describe('newest first', () => {
  it('lists work requests by move date, most recent first', async () => {
    const ctx = await gm();
    const earlier = await newJob(ctx, dayFromNow(9998));
    const latest = await newJob(ctx, dayFromNow(10000));
    const middle = await newJob(ctx, dayFromNow(9999));

    const { rows } = await listJobs(ctx, { stage: 'all' });

    expect(rows.slice(0, 3).map((r) => r.job.id)).toEqual([latest.id, middle.id, earlier.id]);
    const dates = rows.map((r) => r.job.moveDate ?? r.job.createdAt.toISOString().slice(0, 10));
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('shows the newest invoice of a work request first', async () => {
    const ctx = await gm();
    const { job } = await bookedJob(ctx);
    const first = await createInvoice(ctx, job.id);
    await voidInvoice(ctx, first.id);
    const second = await createInvoice(ctx, job.id);

    const page = await jobPage(ctx, job.id);

    expect(page.invoices?.map((i) => i.id)).toEqual([second.id, first.id]);
  });
});
