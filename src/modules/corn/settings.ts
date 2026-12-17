/** The Cornellian's settings: what a manager may change without a developer (Settings › Business settings). */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';
import { isDay } from './rules';

/** An https link on Google's own document sites, or nothing. */
const googleLink = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https:\/\/(docs|drive)\.google\.com\//.test(v), 'must start with https://docs.google.com/ or https://drive.google.com/');

export const settingsSchema = z.object({
  formDeadline: z.string().trim().refine((v) => v === '' || isDay(v), 'must be a date like 2026-12-07, or empty'),
  sheetLink: googleLink,
  formLink: googleLink,
  seasonStart: z.string().trim().refine(isDay, 'must be a date like 2026-07-01'),
  newOrderDays: z.number().int().min(1).max(60),
});

export type CornSettings = z.infer<typeof settingsSchema>;

export const settingsDefaults: CornSettings = {
  // The date in the emails buyers receive.
  formDeadline: '2026-12-07',
  sheetLink: 'https://docs.google.com/spreadsheets/d/1LS7m61Ty9i1_OZkLn6-t5sM_0MX5MDGvdnm3c_7rf-s/edit',
  formLink: 'https://docs.google.com/forms/d/17sgGcdcLZxMrTcfsXyLx5ans41K94712PoxAMnCYZzQ/edit',
  // Shopify orders from before this day are sales history, not work: last year's book is finished.
  seasonStart: '2026-07-01',
  newOrderDays: 7,
};

export const settingsFields: SettingField[] = [
  { key: 'formDeadline', label: 'Last day to send the dedication form', type: 'text', help: 'A date like 2026-12-07. It shows on Today and the Calendar. It does not change the emails buyers get.' },
  { key: 'sheetLink', label: 'Link to the Dedication Orders sheet', type: 'text' },
  { key: 'formLink', label: 'Link to the dedication form', type: 'text' },
  { key: 'seasonStart', label: 'This yearbook’s work starts on', type: 'text', help: 'A date like 2026-07-01. Dedications and ads sold in Shopify before it count in Sales only. Change it once a year.' },
  { key: 'newOrderDays', label: 'Days an order counts as new on Today', type: 'number' },
];

/** The stored settings over the defaults, field by field, so one bad value cannot break a page. */
export function mergeSettings(stored: Record<string, unknown> | null | undefined): CornSettings {
  const out: Record<string, unknown> = { ...settingsDefaults };
  for (const [key, field] of Object.entries(settingsSchema.shape)) {
    const parsed = field.safeParse(stored?.[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as CornSettings;
}

export async function loadSettings(ctx: BusinessContext): Promise<CornSettings> {
  return mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx));
}
