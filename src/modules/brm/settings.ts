/** What the manager may change without a developer (Settings › Business settings). */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';
import { isTime, type Cutoffs, type Prices } from './rules';

const time = z.string().trim().refine(isTime, 'Type a time like 19:00.');
const dollars = z.number().min(0).max(1000);
const message = z.string().trim().min(1, 'Write the message.').max(400, 'Keep it under 400 characters.');

export const settingsSchema = z.object({
  cutoffWeekday: time,
  cutoffWeekend: time,
  priceSmall: dollars,
  priceMedium: dollars,
  priceLarge: dollars,
  priceOversized: dollars,
  arrivedMessage: message,
  deliveredMessage: message,
});
export type BrmSettings = z.infer<typeof settingsSchema>;

/** As published on bigredmailroom.com. */
export const settingsDefaults: BrmSettings = {
  cutoffWeekday: '19:00',
  cutoffWeekend: '16:00',
  priceSmall: 8,
  priceMedium: 10,
  priceLarge: 14,
  priceOversized: 20,
  arrivedMessage: 'Hi {name}, this is Big Red Mailroom. Your package is here and we will bring it to {place} {day}.',
  deliveredMessage: 'Hi {name}, this is Big Red Mailroom. Your package was just delivered to {place}.',
};

export const settingsFields: SettingField[] = [
  { key: 'cutoffWeekday', label: 'Same-day cutoff, Monday to Friday', type: 'text', help: '24-hour time, like 19:00 for 7 PM. Packages here and ordered by then go out the same day.' },
  { key: 'cutoffWeekend', label: 'Same-day cutoff, Saturday and Sunday', type: 'text', help: '24-hour time, like 16:00 for 4 PM.' },
  { key: 'priceSmall', label: 'Small ($)', type: 'number', help: 'Prices are only used to work out what is owed when a package is bigger than the size paid for. Change the real prices in Shopify.' },
  { key: 'priceMedium', label: 'Medium ($)', type: 'number' },
  { key: 'priceLarge', label: 'Large ($)', type: 'number' },
  { key: 'priceOversized', label: 'Oversized ($)', type: 'number' },
  { key: 'arrivedMessage', label: 'Text when a package arrives', type: 'text', help: 'Opens ready to send on your own phone. {name}, {place} and {day} are filled in. The app never sends it by itself.' },
  { key: 'deliveredMessage', label: 'Text when a package is delivered', type: 'text' },
];

/** The stored settings over the defaults, field by field, so one bad value cannot break a page. */
export function mergeSettings(stored: Record<string, unknown> | null | undefined): BrmSettings {
  const entries = Object.entries(settingsSchema.shape).map(([key, field]) => {
    const parsed = field.safeParse(stored?.[key]);
    return [key, parsed.success ? parsed.data : settingsDefaults[key as keyof BrmSettings]];
  });
  return Object.fromEntries(entries) as BrmSettings;
}

export const loadSettings = async (ctx: BusinessContext): Promise<BrmSettings> => mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx));

export const cutoffsOf = (s: BrmSettings): Cutoffs => ({ weekday: s.cutoffWeekday, weekend: s.cutoffWeekend });
const cents = (dollars: number) => Math.round(dollars * 100);
export const pricesOf = (s: BrmSettings): Prices => ({ small: cents(s.priceSmall), medium: cents(s.priceMedium), large: cents(s.priceLarge), oversized: cents(s.priceOversized) });
