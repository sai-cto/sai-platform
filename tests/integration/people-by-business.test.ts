/**
 * Platform → Users and roles → By business (BRSS brief, part 6), against the real database.
 * What is checked:
 *   - each business's people are counted, with crew (staff who can use its crew app) counted
 *     only where the business has a crew app
 *   - only the tech team and super admins can see it; executives and business people cannot
 *   - from there the tech team adds, re-roles and removes people of a business, BRSS and HHMC
 *     alike, through the same services and checks as the business's own People tab
 *   - a business admin still manages only their own business
 * Fake people only (example.com).
 */
import { describe, expect, it } from 'vitest';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { peopleByBusiness } from '@/core/people/by-business';
import {
  addMember,
  changeMemberRole,
  fieldAppPermission,
  listMembers,
  removeMember,
} from '@/core/people/memberships';
import { USERS, ctxFor, platformCtxFor } from './helpers';

let counter = 0;
const email = () => `people.${Date.now().toString(36)}${(counter += 1)}@example.com`;

describe('who is crew', () => {
  it('is whoever holds the permission of the business’s crew app home page', () => {
    expect(fieldAppPermission('brss')).toBe('brss.crew.use');
    expect(fieldAppPermission('hhmc')).toBeNull();
    expect(fieldAppPermission(null)).toBeNull();
  });

  it('marks BRSS staff who can use the crew app, and nobody in a business without one', async () => {
    const brss = await listMembers(await ctxFor(USERS.brssAdmin, 'brss'));
    const byEmail = new Map(brss.map((m) => [m.email, m]));
    expect(byEmail.get(USERS.brssStaff)?.fieldApp).toBe(true);
    expect(byEmail.get(USERS.brssNewHire)?.fieldApp).toBe(false);
    for (const m of brss) expect(m.fieldApp).toBe(m.grants.includes('brss.crew.use') || m.role === 'business_admin');

    const hhmc = await listMembers(await ctxFor(USERS.hhmcAdmin, 'hhmc'));
    expect(hhmc.length).toBeGreaterThan(0);
    expect(hhmc.every((m) => !m.fieldApp)).toBe(true);
    expect(hhmc.every((m) => 'lastLoginAt' in m)).toBe(true);
  });
});

describe('people by business', () => {
  it('counts each business’s people the same way its People tab lists them', async () => {
    const rows = await peopleByBusiness(await platformCtxFor(USERS.tech));
    const brss = rows.find((r) => r.slug === 'brss');
    const hhmc = rows.find((r) => r.slug === 'hhmc');
    expect(brss && hhmc).toBeTruthy();
    for (const [row, admin] of [
      [brss!, USERS.brssAdmin],
      [hhmc!, USERS.hhmcAdmin],
    ] as const) {
      const members = await listMembers(await ctxFor(admin, row.slug));
      const active = members.filter((m) => m.isActive);
      expect(row.admins).toBe(active.filter((m) => m.role === 'business_admin').length);
      expect(row.staff).toBe(active.filter((m) => m.role === 'business_staff').length);
      expect(row.removed).toBe(members.length - active.length);
    }
    expect(brss!.crew).toBeGreaterThanOrEqual(1);
    expect(brss!.crew).toBeLessThanOrEqual(brss!.staff);
    expect(hhmc!.crew).toBeNull();
  });

  it('is for the tech team and super admins only', async () => {
    await expect(peopleByBusiness(await platformCtxFor(USERS.superAdmin))).resolves.toBeTruthy();
    for (const who of [USERS.executive, USERS.brssAdmin, USERS.brssStaff, USERS.hhmcAdmin]) {
      await expect(peopleByBusiness(await platformCtxFor(who))).rejects.toThrow(ForbiddenError);
    }
  });
});

describe('managing a business’s people from the platform', () => {
  for (const slug of ['brss', 'hhmc'] as const) {
    it(`adds, re-roles and removes someone in ${slug}`, async () => {
      const tech = await ctxFor(USERS.tech, slug);
      const address = email();
      await addMember(tech, { name: 'Pat Example', email: address, role: 'business_staff' });
      let me = (await listMembers(tech)).find((m) => m.email === address)!;
      expect(me).toMatchObject({ role: 'business_staff', isActive: true, lastLoginAt: null });
      // A new BRSS staff member starts with the crew app (its permission is on by default).
      expect(me.fieldApp).toBe(slug === 'brss');

      await changeMemberRole(tech, me.membershipId, 'business_admin');
      me = (await listMembers(tech)).find((m) => m.email === address)!;
      expect(me.role).toBe('business_admin');

      await changeMemberRole(tech, me.membershipId, 'business_staff');
      await removeMember(tech, me.membershipId);
      me = (await listMembers(tech)).find((m) => m.email === address)!;
      expect(me.isActive).toBe(false);
    });
  }

  it('leaves a business admin managing only their own business', async () => {
    const tech = await ctxFor(USERS.tech, 'brss');
    const address = email();
    await addMember(tech, { name: 'Sam Example', email: address, role: 'business_staff' });
    const sam = (await listMembers(tech)).find((m) => m.email === address)!;

    const hhmcAdmin = await ctxFor(USERS.hhmcAdmin, 'hhmc');
    await expect(removeMember(hhmcAdmin, sam.membershipId)).rejects.toThrow(NotFoundError);
    await expect(changeMemberRole(hhmcAdmin, sam.membershipId, 'business_admin')).rejects.toThrow(NotFoundError);
    // BRSS staff cannot manage people at all.
    await expect(removeMember(await ctxFor(USERS.brssStaff, 'brss'), sam.membershipId)).rejects.toThrow(ForbiddenError);

    await removeMember(tech, sam.membershipId);
  });
});
