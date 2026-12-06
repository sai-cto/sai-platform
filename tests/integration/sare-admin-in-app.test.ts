/**
 * Real Estate is run from inside its app, as HHMC and BRSS are (ModuleManifest.adminInApp,
 * Dec 2026): one row of sections for everyone, the CTO included; Data and Activity log before
 * Settings; Business settings and People and access as areas of Settings. Staff get none of it.
 */
import { describe, expect, it } from 'vitest';
import { adminSectionLinks, adminSettingsLinks } from '@/core/modules/portal';
import { businessTabs } from '@/app/console/_lib/nav';
import { staffSectionLinks } from '@/server/app-sections';
import { USERS, ctxFor } from './helpers';

describe('Real Estate runs its admin inside the app', () => {
  it('the CTO sees one row of sections, inside the app', async () => {
    const ctx = await ctxFor(USERS.superAdmin, 'sare');
    expect(businessTabs(ctx).map((t) => t.key)).toEqual(['app']);
    const sections = staffSectionLinks(ctx, {}).map((l) => l.label);
    expect(sections).toEqual(expect.arrayContaining(['Properties', 'Rent roll', 'Turnover', 'Data', 'Activity log', 'Settings']));
    expect(sections.indexOf('Activity log')).toBeLessThan(sections.indexOf('Settings'));
  });

  it('a Real Estate admin has the same row, with Business settings and People and access under Settings', async () => {
    const ctx = await ctxFor(USERS.sareAdmin, 'sare');
    expect(businessTabs(ctx).map((t) => t.key)).toEqual(['app']);
    expect(adminSectionLinks(ctx).map((l) => l.href)).toEqual(['/console/sare/live/data', '/console/sare/live/activity']);
    expect(adminSettingsLinks(ctx).map((l) => l.label)).toEqual(['Business settings', 'People and access']);
    expect(staffSectionLinks(ctx, {}).map((l) => l.label)).toContain('Settings');
  });

  it('staff get none of the admin sections', async () => {
    const ctx = await ctxFor(USERS.sareStaff, 'sare');
    expect(businessTabs(ctx).map((t) => t.key)).toEqual(['app']);
    expect(adminSectionLinks(ctx)).toEqual([]);
    expect(adminSettingsLinks(ctx)).toEqual([]);
    expect(staffSectionLinks(ctx, {}).map((l) => l.label)).not.toContain('Settings');
  });
});
