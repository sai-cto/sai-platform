/**
 * Who can be named as the sender of an estimate or the owner of a converted lead (managers'
 * feedback round 2, #12: "choose who is sending an estimate or converting a lead"). The choice is
 * a label on the record; the activity log still records who actually pressed the button.
 */
import { activeMemberNames } from '@/core/people/member-names';
import { ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';

/** The business's active people, by name, with the signed-in person always included. */
export async function teamNames(ctx: BusinessContext): Promise<string[]> {
  const names = await activeMemberNames(ctx);
  return [...new Set([ctx.actor.name, ...names].filter((n) => n.trim()))].sort((a, b) => a.localeCompare(b));
}

/** The chosen name, checked against the team; empty = the signed-in person. */
export async function teamMemberOrSelf(ctx: BusinessContext, chosen: string | null | undefined): Promise<string> {
  const name = (chosen ?? '').trim();
  if (!name || name === ctx.actor.name) return ctx.actor.name;
  if (!(await teamNames(ctx)).includes(name)) throw new ValidationError('Choose someone from the list.');
  return name;
}
