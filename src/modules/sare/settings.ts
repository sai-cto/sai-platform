/**
 * Real Estate settings: the billing rules a manager may change without a developer (Settings →
 * Business settings). Defaults come from AppFolio's charge history (docs/real-estate/DECISIONS.md
 * RE-30) and are to be confirmed with the managers (QUESTIONS_FOR_MANAGERS.md).
 */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';

export const settingsSchema = z.object({
  autoMonthlyBilling: z.boolean(),
  autoLateFees: z.boolean(),
  prorateRent: z.boolean(),
  lateFeeDollars: z.number().min(0).max(1000),
  lateFeeGraceDays: z.number().int().min(0).max(28),
  lateFeesOnCommercial: z.boolean(),
});

export type SareSettings = z.infer<typeof settingsSchema>;

export const settingsDefaults: SareSettings = {
  // Off until the managers switch from AppFolio: AppFolio still bills every month.
  autoMonthlyBilling: false,
  // Off until payments are recorded here: without them every resident would look late.
  autoLateFees: false,
  // AppFolio's "Prorated June rent": by the day.
  prorateRent: true,
  // AppFolio's late fees: $50, posted on the 6th ("first notice").
  lateFeeDollars: 50,
  lateFeeGraceDays: 5,
  // No commercial tenant was ever charged a late fee in AppFolio.
  lateFeesOnCommercial: false,
};

export const settingsFields: SettingField[] = [
  { key: 'autoMonthlyBilling', label: 'Post rent and recurring charges automatically on the 1st', type: 'boolean', help: 'Off: a manager posts them from Billing. Leave off while AppFolio still bills.' },
  { key: 'autoLateFees', label: 'Post late fees automatically after the grace days', type: 'boolean', help: 'Only once payments are recorded in the console; otherwise everyone looks late.' },
  { key: 'prorateRent', label: 'Prorate rent by the day when a lease starts or ends mid-month', type: 'boolean' },
  { key: 'lateFeeDollars', label: 'Late fee ($)', type: 'number' },
  { key: 'lateFeeGraceDays', label: 'Grace days after the 1st before rent is late', type: 'number', help: '5 = late from the 6th.' },
  { key: 'lateFeesOnCommercial', label: 'Charge late fees to commercial tenants', type: 'boolean' },
];

/**
 * The business's settings over the defaults, field by field: a stored value that no longer fits the
 * rules falls back to its default instead of breaking the Billing page and the scheduled run.
 */
export function mergeSettings(stored: Record<string, unknown> | null | undefined): SareSettings {
  const out: Record<string, unknown> = { ...settingsDefaults };
  for (const [key, field] of Object.entries(settingsSchema.shape)) {
    const parsed = field.safeParse(stored?.[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as SareSettings;
}

export async function loadSettings(ctx: BusinessContext): Promise<SareSettings> {
  return mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx));
}
