/** What the manager may change without a developer (Settings › Business settings). */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';
import type { ChargeKind } from './rules';

const dollars = z.number().min(0).max(5000);

export const settingsSchema = z.object({
  returnDays: z.number().int().min(0).max(120),
  damageFee: dollars,
  missedVisitFee: dollars,
  customPickupFee: dollars,
  seniorExtensionFee: dollars,
  cleaningFee: dollars,
});
export type CbbSettings = z.infer<typeof settingsSchema>;

/** As published in the rental agreement and on the product page. */
export const settingsDefaults: CbbSettings = { returnDays: 30, damageFee: 300, missedVisitFee: 49.99, customPickupFee: 100, seniorExtensionFee: 50, cleaningFee: 25 };

export const settingsFields: SettingField[] = [
  { key: 'returnDays', label: 'Days a student may return the bed for a refund', type: 'number', help: 'Counted from the delivery day. Shown on the rental.' },
  { key: 'damageFee', label: 'Damaged or missing bed ($)', type: 'number', help: 'Suggested when a bed comes back damaged or is missing. Nothing is charged automatically.' },
  { key: 'missedVisitFee', label: 'Missed delivery or pickup ($)', type: 'number' },
  { key: 'customPickupFee', label: 'Custom pickup time ($)', type: 'number' },
  { key: 'seniorExtensionFee', label: 'Senior extension ($)', type: 'number' },
  { key: 'cleaningFee', label: 'Cleaning ($)', type: 'number' },
];

/** The stored settings over the defaults, field by field, so one bad value cannot break a page. */
export function mergeSettings(stored: Record<string, unknown> | null | undefined): CbbSettings {
  const entries = Object.entries(settingsSchema.shape).map(([key, field]) => {
    const parsed = field.safeParse(stored?.[key]);
    return [key, parsed.success ? parsed.data : settingsDefaults[key as keyof CbbSettings]];
  });
  return Object.fromEntries(entries) as CbbSettings;
}

export const loadSettings = async (ctx: BusinessContext): Promise<CbbSettings> => mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx));

/** The usual amount for each kind of charge, in cents. */
export const usualCharges = (s: CbbSettings): Record<ChargeKind, number> => {
  const cents = (d: number) => Math.round(d * 100);
  return { damage: cents(s.damageFee), missed_visit: cents(s.missedVisitFee), custom_pickup: cents(s.customPickupFee), senior_extension: cents(s.seniorExtensionFee), cleaning: cents(s.cleaningFee), other: 0 };
};
