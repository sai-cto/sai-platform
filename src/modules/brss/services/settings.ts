/** Reading and saving the BRSS settings (one row per setting, per business and mode). */
import { asc } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { settingsEntity } from '../entities';
import { P } from '../permissions';
import { brssSettings } from '../schema';
import { mergeSettings, settingsSchema, type BrssSettings } from '../settings';

export async function loadSettings(s: Scope): Promise<BrssSettings> {
  const rows = await s.db.select({ key: brssSettings.key, value: brssSettings.value }).from(brssSettings).where(s.where(brssSettings)).orderBy(asc(brssSettings.createdAt));
  return mergeSettings(Object.fromEntries(rows.map((row) => [row.key, row.value])));
}

export function getSettings(ctx: BusinessContext): Promise<BrssSettings> {
  return withScope(ctx, P.crewUse, loadSettings);
}

/** Saves the settings form. Every value is checked; each changed value is in the activity log. */
export async function saveSettings(ctx: BusinessContext, raw: Record<string, unknown>): Promise<BrssSettings> {
  return withScope(ctx, P.settingsManage, async (s) => {
    const current = await loadSettings(s);
    const parsed = settingsSchema.safeParse({ ...current, ...raw });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new ValidationError(`${String(issue.path[0] ?? 'Setting')}: ${issue.message}`);
    }
    if (parsed.data.insuranceMaxCoverCents < parsed.data.insuranceBaseCoverCents) throw new ValidationError('The most cover per item cannot be below the included cover.');
    await writeSettings(s, parsed.data);
    return parsed.data;
  });
}

/** Stores each value in its own row (created the first time, updated after). */
export async function writeSettings(s: Scope, values: Partial<BrssSettings>): Promise<void> {
  const rows = await s.db.select({ id: brssSettings.id, key: brssSettings.key }).from(brssSettings).where(s.where(brssSettings));
  for (const [key, value] of Object.entries(values)) {
    const row = rows.find((r) => r.key === key);
    if (row) await updateRecord(s, settingsEntity, row.id, { value });
    else await createRecord(s, settingsEntity, { key, value });
  }
}
