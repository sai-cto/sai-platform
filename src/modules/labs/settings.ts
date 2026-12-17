/** SAI Labs' settings: thresholds the tech team can change without a developer (Settings › Business settings). */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';

export const settingsSchema = z.object({
  monitorsOn: z.boolean(),
  failuresBeforeDown: z.number().int().min(1).max(10),
  slowMs: z.number().int().min(200).max(30000),
  certWarnDays: z.number().int().min(1).max(90),
  domainWarnDays: z.number().int().min(1).max(180),
  renewalDays: z.number().int().min(1).max(180),
  quietClientDays: z.number().int().min(7).max(365),
  invoiceDueDays: z.number().int().min(0).max(90),
});

export type LabsSettings = z.infer<typeof settingsSchema>;

export const settingsDefaults: LabsSettings = {
  monitorsOn: true,
  failuresBeforeDown: 2,
  slowMs: 3000,
  certWarnDays: 21,
  domainWarnDays: 45,
  renewalDays: 30,
  quietClientDays: 60,
  invoiceDueDays: 15,
};

export const settingsFields: SettingField[] = [
  { key: 'monitorsOn', label: 'Run the monitors', type: 'boolean', help: 'Every 15 minutes, in Live only: read-only checks of sites, certificates, DNS and domains. Nobody is emailed.' },
  { key: 'failuresBeforeDown', label: 'Failed checks in a row before a monitor is down', type: 'number', help: 'Before that it is a warning, so one blip is not an incident.' },
  { key: 'slowMs', label: 'A page is slow after (milliseconds)', type: 'number' },
  { key: 'certWarnDays', label: 'Warn this many days before a certificate expires', type: 'number', help: 'It is down within 7 days.' },
  { key: 'domainWarnDays', label: 'Warn this many days before a domain expires', type: 'number', help: 'It is down within 14 days.' },
  { key: 'renewalDays', label: 'Show renewals this many days ahead on Today', type: 'number' },
  { key: 'quietClientDays', label: 'An active client is quiet after this many days without a call, meeting or email', type: 'number' },
  { key: 'invoiceDueDays', label: 'Invoices are due this many days after they are sent', type: 'number' },
];

/** The stored settings over the defaults, field by field, so one bad value cannot break a page. */
export function mergeSettings(stored: Record<string, unknown> | null | undefined): LabsSettings {
  const out: Record<string, unknown> = { ...settingsDefaults };
  for (const [key, field] of Object.entries(settingsSchema.shape)) {
    const parsed = field.safeParse(stored?.[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as LabsSettings;
}

export async function loadSettings(ctx: BusinessContext): Promise<LabsSettings> {
  return mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx));
}
