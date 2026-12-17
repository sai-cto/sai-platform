/**
 * Real Estate settings: the billing rules a manager may change without a developer (Settings →
 * Business settings). Defaults come from AppFolio's charge history (docs/real-estate/DECISIONS.md
 * RE-30) and are to be confirmed with the managers (QUESTIONS_FOR_MANAGERS.md).
 */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext, Environment } from '@/core/tenancy/context';
import { MIN_GRACE_DAYS } from './billing-rules';
import { portalEnvironment } from './portal/config';

export const settingsSchema = z.object({
  autoMonthlyBilling: z.boolean(),
  autoLateFees: z.boolean(),
  prorateRent: z.boolean(),
  lateFeeDollars: z.number().min(0).max(1000),
  lateFeeGraceDays: z.number().int().min(MIN_GRACE_DAYS, `New York requires at least ${MIN_GRACE_DAYS} grace days`).max(28),
  lateFeesOnCommercial: z.boolean(),
  residentPortal: z.boolean(),
  onlinePayments: z.boolean(),
  acceptCards: z.boolean(),
  cardFeePercent: z.number().min(0).max(5),
  cardFeeFixedDollars: z.number().min(0).max(5),
  bankFeeDollars: z.number().min(0).max(25),
  rentReminderDays: z.number().int().min(0).max(14),
  officeEmail: z.union([z.literal(''), z.email('The office email is not a valid address').max(200)]),
  officePhone: z.string().trim().max(40),
  emergencyPhone: z.string().trim().max(40),
});

export type SareSettings = z.infer<typeof settingsSchema>;

export const settingsDefaults: SareSettings = {
  // Off until the managers switch from AppFolio: AppFolio still bills every month.
  autoMonthlyBilling: false,
  // Off until payments are recorded here: without them every resident would look late.
  autoLateFees: false,
  // AppFolio's "Prorated June rent": by the day.
  prorateRent: true,
  // One fee per lease, capped by New York law (billing-rules lateFeeCents), from the 7th.
  lateFeeDollars: 50,
  lateFeeGraceDays: 5,
  // No commercial tenant was ever charged a late fee in AppFolio.
  lateFeesOnCommercial: false,
  // Off until the managers open the portal to residents: merging the code changes nothing for them.
  residentPortal: false,
  // Separate from the portal: residents can use it for maintenance and messages before payments start.
  onlinePayments: false,
  acceptCards: true,
  // What a card costs us (Stripe, December 2026: 2.9% + 30¢). Never more than 3% reaches a resident.
  cardFeePercent: 2.9,
  cardFeeFixedDollars: 0.3,
  // Free for residents, as in AppFolio.
  bankFeeDollars: 0,
  rentReminderDays: 3,
  officeEmail: '',
  officePhone: '',
  emergencyPhone: '',
};

export const settingsFields: SettingField[] = [
  { key: 'autoMonthlyBilling', label: 'Post rent and recurring charges automatically on the 1st', type: 'boolean', help: 'Off: a manager posts them from Billing. Leave off while AppFolio still bills.' },
  { key: 'autoLateFees', label: 'Post late fees automatically after the grace days', type: 'boolean', help: 'Only once payments are recorded in the console; otherwise everyone looks late.' },
  { key: 'prorateRent', label: 'Prorate rent by the day when a lease starts or ends mid-month', type: 'boolean' },
  { key: 'lateFeeDollars', label: 'Late fee per lease ($)', type: 'number', help: 'On an apartment never more than $50 or 5% of the monthly rent, whichever is less (New York law).' },
  { key: 'lateFeeGraceDays', label: 'Grace days after the 1st before rent is late', type: 'number', help: '5 = rent can be paid through the 6th, and the fee comes on the 7th. At least 5 in New York.' },
  { key: 'lateFeesOnCommercial', label: 'Charge late fees to commercial tenants', type: 'boolean' },
  { key: 'residentPortal', label: 'Open the resident portal', type: 'boolean', help: 'For real residents. Until the portal goes live on the server this does nothing: it is being tried in Test mode, where it is always open.' },
  { key: 'onlinePayments', label: 'Let residents pay online', type: 'boolean', help: 'For real residents, once a live payment account is approved and connected. Test mode always takes pretend payments.' },
  { key: 'acceptCards', label: 'Accept credit and debit cards (bank accounts are always accepted)', type: 'boolean' },
  { key: 'cardFeePercent', label: 'What a credit card costs us (%)', type: 'number', help: 'Passed on to residents who pay by credit card, capped at 3%. Debit cards are never charged a fee.' },
  { key: 'cardFeeFixedDollars', label: 'What a credit card costs us per payment ($)', type: 'number' },
  { key: 'bankFeeDollars', label: 'Fee for paying from a bank account ($)', type: 'number', help: '0 = free, as in AppFolio.' },
  { key: 'rentReminderDays', label: 'Days before the 1st to remind residents about rent (0 = no reminder)', type: 'number' },
  { key: 'officeEmail', label: 'Office email', type: 'text', help: 'Shown to residents. New repair requests and messages are also emailed here.' },
  { key: 'officePhone', label: 'Office phone shown to residents', type: 'text' },
  { key: 'emergencyPhone', label: 'After-hours emergency phone shown to residents', type: 'text' },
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

/**
 * Live and test mode share one set of settings, so the portal's two switches are for real residents
 * only. In test mode the portal is always open, with pretend payments. On live data the switch counts
 * only once the server runs the portal live; until then nobody real is let in, notified or emailed.
 */
export function settingsIn(environment: Environment, stored: SareSettings, env: NodeJS.ProcessEnv = process.env): SareSettings {
  if (environment === 'sandbox') return { ...stored, residentPortal: true, onlinePayments: true };
  return { ...stored, residentPortal: stored.residentPortal && portalEnvironment(env) === 'live' };
}

export async function loadSettings(ctx: BusinessContext): Promise<SareSettings> {
  return settingsIn(ctx.environment, mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx)));
}
