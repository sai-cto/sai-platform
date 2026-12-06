/**
 * BRSS is run from inside its app, as HHMC is (ModuleManifest.adminInApp, Dec 2026): one row of
 * sections for everyone, the CTO included; Data and Activity log next to Settings; Business
 * settings and People and access as areas of Settings. The crew get none of it.
 */
import { describe, expect, it } from 'vitest';
import { adminSectionLinks, adminSettingsLinks } from '@/core/modules/portal';
import { businessTabs } from '@/app/console/_lib/nav';
import { staffSectionLinks } from '@/server/app-sections';
import { USERS, ctxFor } from './helpers';

describe('BRSS runs its admin inside the app', () => {
  it('the CTO sees one row of sections, inside the app', async () => {
    const ctx = await ctxFor(USERS.superAdmin, 'brss');
    expect(businessTabs(ctx).map((t) => t.key)).toEqual(['app']);
    const sections = staffSectionLinks(ctx, {}).map((l) => l.label);
    expect(sections).toEqual(expect.arrayContaining(['Orders', 'Data', 'Activity log', 'Settings']));
    expect(sections.indexOf('Activity log')).toBeLessThan(sections.indexOf('Settings'));
  });

  it('a BRSS manager has the same row, with Business settings and People and access under Settings', async () => {
    const ctx = await ctxFor(USERS.brssAdmin, 'brss');
    expect(businessTabs(ctx).map((t) => t.key)).toEqual(['app']);
    expect(adminSectionLinks(ctx).map((l) => l.href)).toEqual(['/console/brss/live/data', '/console/brss/live/activity']);
    expect(adminSettingsLinks(ctx).map((l) => l.label)).toEqual(['Business settings', 'People and access']);
    expect(ctx.permissions.has('business.settings.write')).toBe(true);
    for (const key of ['business.data.purge', 'business.portals.write']) expect(ctx.permissions.has(key), key).toBe(false);
  });

  it('the crew get none of the admin sections', async () => {
    const ctx = await ctxFor(USERS.brssStaff, 'brss');
    expect(businessTabs(ctx).map((t) => t.key)).toEqual(['app']);
    expect(adminSectionLinks(ctx)).toEqual([]);
    expect(adminSettingsLinks(ctx)).toEqual([]);
    expect(ctx.permissions.has('business.settings.write')).toBe(false);
  });
});
