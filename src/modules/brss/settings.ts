/**
 * BRSS settings: every number and switch a manager can change on the Settings page.
 * Stored as one row per setting in brss_settings (services/settings.ts reads and
 * saves it). The defaults below are the values production Salesforce held on 2026-12-06;
 * the importer overwrites them with whatever Salesforce holds when it runs.
 *
 * Fee AMOUNTS (late reschedule, late cancel, no-show, peak fee, packing rates, supplies
 * delivery) are prices of products on the price list, as they were in Salesforce; the Settings
 * page shows and edits them next to these values.
 */
import { z } from 'zod';

const mmdd = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Use MM-DD, like 05-08');

export const settingsSchema = z.object({
  taxPercent: z.number().min(0).max(30),
  /** Suggested tip, pre-filled on the crew screen (the customer may change it, even to $0). */
  minTipPercent: z.number().min(0).max(100),
  /** The largest discount a crew member may give; managers may give up to 100%. */
  maxDiscountPercentStaff: z.number().min(0).max(100),
  /** Minimum notice: the earliest bookable day is today + this many days. */
  minNoticeDays: z.number().int().min(0).max(60),
  /** A reschedule or cancellation within this many hours of the visit is "late" (fee). */
  lateChangeHours: z.number().int().min(0).max(240),
  peakFeeStart: mmdd,
  peakFeeEnd: mmdd,
  /** Months (1-12) in which packing is charged at the peak rate. */
  packingPeakMonths: z.array(z.number().int().min(1).max(12)).max(12),
  insuranceBaseCoverCents: z.number().int().min(0),
  insuranceStepCents: z.number().int().min(100),
  insurancePricePerStepCents: z.number().int().min(0),
  insuranceMaxCoverCents: z.number().int().min(0),
  suppliesMinimumCents: z.number().int().min(0),
  overweightThresholdLbs: z.number().int().min(1).max(150),
  maxBoxWeightLbs: z.number().int().min(1).max(500),
  /** Billable weight = max(weight, L×W×H ÷ this). Salesforce charged with 139. */
  dimensionalDivisor: z.number().int().min(100).max(200),
  storageGraceDays: z.number().int().min(0).max(120),
  managerAlertEmail: z.string().max(200),
  /** Where every email goes while customers are not emailed (and always in Test mode). */
  testInboxEmail: z.string().max(200),
  /** Minutes an automatic email waits before it goes, so a manager can edit or skip it. */
  emailDelayMinutes: z.number().int().min(0).max(1440),
  // ---- switches ----
  /** Charge a monthly fee for storage that has run over. Kept OFF (see decision log). */
  chargeOverdueStorage: z.boolean(),
  /** Charge late reschedule, late cancellation and no-show fees to the saved card at once. */
  chargeFeesToSavedCard: z.boolean(),
  /** Live only, and only once the server allows it (BRSS_MAIL_CUSTOMERS=on): email customers. */
  emailCustomers: z.boolean(),
  /** Booking, confirmation, change, cancellation and missed-visit emails. */
  sendAppointmentEmails: z.boolean(),
  /** Take orders from the website's order form into Website orders (also needs the server's switch). */
  acceptWebsiteOrders: z.boolean(),
  sendStorageEndEmails: z.boolean(),
  sendReminderEmails: z.boolean(),
  sendTextReminders: z.boolean(),
  sendCalendarInvites: z.boolean(),
  sendItemisedReceipts: z.boolean(),
  /** Refuse a booking on a blocked date / inside the minimum notice unless a manager overrides. */
  enforceBlockedDates: z.boolean(),
  enforceMinNotice: z.boolean(),
});

export type BrssSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: BrssSettings = {
  taxPercent: 8,
  minTipPercent: 12,
  maxDiscountPercentStaff: 40,
  minNoticeDays: 2,
  lateChangeHours: 48,
  peakFeeStart: '05-08',
  peakFeeEnd: '05-22',
  packingPeakMonths: [5],
  insuranceBaseCoverCents: 10000,
  insuranceStepCents: 10000,
  insurancePricePerStepCents: 1000,
  insuranceMaxCoverCents: 200000,
  suppliesMinimumCents: 2000,
  overweightThresholdLbs: 70,
  maxBoxWeightLbs: 150,
  dimensionalDivisor: 139,
  storageGraceDays: 14,
  managerAlertEmail: '', // a manager enters it on the Settings page
  testInboxEmail: '',
  emailDelayMinutes: 10,
  chargeOverdueStorage: false,
  // Salesforce charged these fees to the saved card at once; off until the managers decide.
  chargeFeesToSavedCard: false,
  // Off until Jai turns it on: every email goes to the test inbox instead.
  emailCustomers: false,
  sendAppointmentEmails: true,
  // Off until the managers have tested the website's order form and approved it.
  acceptWebsiteOrders: false,
  sendStorageEndEmails: true,
  sendReminderEmails: true,
  sendTextReminders: false,
  sendCalendarInvites: true,
  sendItemisedReceipts: true,
  enforceBlockedDates: true,
  enforceMinNotice: true,
};

/** Stored values over the defaults; anything missing or invalid falls back to its default. */
export function mergeSettings(stored: Record<string, unknown> | null | undefined): BrssSettings {
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, value] of Object.entries(stored ?? {})) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    const field = settingsSchema.shape[key as keyof BrssSettings];
    const parsed = field.safeParse(value);
    if (parsed.success) merged[key] = parsed.data;
  }
  return merged as BrssSettings;
}

export const SWITCHES: { key: keyof BrssSettings; label: string; help: string }[] = [
  { key: 'enforceBlockedDates', label: 'Refuse bookings on blocked dates', help: 'A manager can still override on one booking.' },
  { key: 'enforceMinNotice', label: 'Refuse bookings inside the minimum notice', help: 'A manager can still override on one booking.' },
  { key: 'chargeOverdueStorage', label: 'Charge for overdue storage', help: 'When on, once the grace period is over the monthly overdue fee (a quarter of what was paid, plus tax) is added to the order and charged to the saved card, every month until the items are delivered or discarded. Without a card it stays unpaid and an issue is raised. Cards are charged in Test mode only, for now.' },
  { key: 'chargeFeesToSavedCard', label: 'Charge late fees to the saved card', help: 'Late reschedule, late cancellation and no-show fees are charged to the customer’s saved card at once, as Salesforce did. Without a card, or if it is refused, the fee stays unpaid on the order. Test mode only, for now.' },
  { key: 'emailCustomers', label: 'Email customers (Live)', help: 'Off: every email goes to the test inbox below, marked [TEST], and no customer gets anything. On: Live emails go to customers, but only once the server is also set to allow it (the CTO’s switch, BRSS_MAIL_CUSTOMERS). Test mode always uses the test inbox.' },
  { key: 'acceptWebsiteOrders', label: 'Take orders from the website', help: 'Off: the website’s order form is not accepted (the website works as today). On: orders sent from the form wait in Website orders for a manager to make the order or turn it down. Nothing is booked or charged by the website. Also needs the server’s switch (BRSS_WEBSITE_ORDERS).' },
  { key: 'sendAppointmentEmails', label: 'Appointment emails', help: 'When a visit is booked, confirmed, moved, cancelled or missed. Each waits in Emails for the delay below, where a manager can edit or skip it.' },
  { key: 'sendStorageEndEmails', label: 'Storage-end notices', help: 'Notice 14 days before storage ends and a final warning 2 days before, unless a delivery is booked.' },
  { key: 'sendReminderEmails', label: 'Appointment reminder emails', help: 'A week before and the day before each visit.' },
  { key: 'sendTextReminders', label: 'Appointment reminder texts', help: 'Day-before text for customers who asked for texts. Texts are not sent yet: they are saved in Emails.' },
  { key: 'sendCalendarInvites', label: 'Calendar invites', help: 'Not sent yet.' },
  { key: 'sendItemisedReceipts', label: 'Itemised receipts', help: 'A receipt for each payment.' },
];
