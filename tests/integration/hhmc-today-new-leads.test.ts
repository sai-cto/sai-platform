/**
 * The Today page lists website leads nobody has acted on yet (managers, Dec 2026): a New lead from
 * the website with no call or note and no "couldn't reach you" emails. Anything a manager does to
 * the lead takes it off the list.
 */
import { describe, expect, it } from 'vitest';
import { addNote } from '@/modules/hhmc/services/jobs';
import { createLead, disqualifyLead, untouchedWebsiteLeads } from '@/modules/hhmc/services/leads';
import { gm, tag } from './hhmc-helpers';

const lead = async (source: string) => {
  const ctx = await gm('sandbox');
  const t = tag();
  return createLead(ctx, { firstName: 'Today', lastName: `Lead${t}`, email: `today.${t}@example.com`, source });
};
const listedIds = async () => (await untouchedWebsiteLeads(await gm('sandbox'), 1000)).rows.map((r) => r.id);

describe('Today: new website leads nobody has contacted', () => {
  it('lists a fresh website lead, newest first, and not a lead from another source', async () => {
    const older = await lead('Website');
    const newer = await lead('Website');
    const phoned = await lead('Referral');
    const ids = await listedIds();
    expect(ids).toContain(older.id);
    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
    expect(ids).not.toContain(phoned.id);
  });

  it('a call or note logged, or a disqualification, takes the lead off the list', async () => {
    const ctx = await gm('sandbox');
    const called = await lead('Website');
    const noted = await lead('Website');
    const dropped = await lead('Website');
    await addNote(ctx, { leadId: called.id }, { kind: 'call', callOutcome: 'voicemail', body: '' });
    await addNote(ctx, { leadId: noted.id }, { kind: 'note', body: 'Emailed a quote range' });
    await disqualifyLead(ctx, dropped.id, 'Out of our area');
    const ids = await listedIds();
    expect(ids).not.toContain(called.id);
    expect(ids).not.toContain(noted.id);
    expect(ids).not.toContain(dropped.id);
  });

  it('counts every matching lead even when the list is cut short', async () => {
    await lead('Website');
    await lead('Website');
    const { rows, total } = await untouchedWebsiteLeads(await gm('sandbox'), 1);
    expect(rows).toHaveLength(1);
    expect(total).toBeGreaterThanOrEqual(2);
  });
});
