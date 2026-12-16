/**
 * HHMC settings: the numbers a manager may need to change without a developer (Settings tab).
 * Sources: ref §4.2 (deposit; no card fee since Dec 2026, DECISIONS FEE-0), §4.1 (15-minute rounding), §4.3 (30-day expiry),
 * §3.12 (capacity), §4.3 (calendar defaults). Percentages are stored as plain numbers (4 = 4%).
 */
import { z } from 'zod';
import { loadModuleSettings } from '@/core/modules/config';
import type { SettingField } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';

/** HHMC's Terms & Conditions page (CTO, Dec 16, 2026) until a manager changes it in Settings. */
export const DEFAULT_TERMS_URL = 'https://hiredhandsmoving.com/pages/t-c';

export const settingsSchema = z.object({
  depositPercent: z.number().min(0).max(100),
  serviceTaxPercent: z.number().min(0).max(100),
  serviceTaxOnByDefault: z.boolean(),
  autoSendDueEmails: z.boolean(),
  automaticCustomerEmails: z.boolean(),
  liveCustomerEmails: z.boolean(),
  roundingMinutes: z.number().int().min(1).max(120),
  estimateExpiryDays: z.number().int().min(1).max(365),
  crewCapacityPerDay: z.number().int().min(0).max(200),
  truckCapacityPerDay: z.number().int().min(0).max(50),
  defaultArrivalWindow: z.string().max(60),
  defaultJobHours: z.number().min(0.5).max(24),
  // Estimate builder (managers' requirements, Nov 2026)
  longDistanceMiles: z.number().min(1).max(5000),
  // Service type from the addresses (managers' feedback round 1)
  localServiceMaxMiles: z.number().min(1).max(5000),
  cornellianDiscountPerHour: z.number().min(0).max(1000),
  // Branding on the customer's estimate and invoice pages and documents
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1d4ed8'),
  brandHeaderText: z.string().max(200),
  brandFooterText: z.string().max(500),
  companyAddress: z.string().max(300),
  companyPhone: z.string().max(40),
  companyEmail: z.string().max(200),
  companyWebsite: z.string().max(200),
  // The Terms & Conditions page linked where customers sign (SIGN-1)
  termsUrl: z.string().max(500).url('Use a full address like https://hiredhandsmoving.com/pages/t-c').refine((v) => v.startsWith('https://'), 'Use an https:// address.'),
  // Live's Today page starts fresh on this date: older leads and to-dos are not listed there (empty = list all)
  todayStartDate: z.string().regex(/^(\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]))?$/, 'Use a date like 2026-12-16, or leave it empty.'),
});

export type HhmcSettings = z.infer<typeof settingsSchema>;

export const settingsDefaults: HhmcSettings = {
  depositPercent: 20,
  serviceTaxPercent: 4,
  // H4 (NEEDS JAI REVIEW): until a manager confirms HHMC charges service tax, new quotes have none.
  // No card fee setting (FEE-0): a card pays exactly what is owed.
  serviceTaxOnByDefault: false,
  // Off until someone decides automatic emails should go out on a schedule (P5-15).
  autoSendDueEmails: false,
  // NO automatic customer emails (managers, Nov 2026): the only email a customer gets is one a
  // manager previews and sends. The automations stay in place, switched off.
  automaticCustomerEmails: false,
  // On (CTO, Dec 2026: MAIL-1): a manager's Send reaches the customer. Off stops every Live send.
  liveCustomerEmails: true,
  roundingMinutes: 15,
  estimateExpiryDays: 30,
  crewCapacityPerDay: 12,
  truckCapacityPerDay: 3,
  defaultArrivalWindow: '8:00–9:00 AM',
  defaultJobHours: 4,
  // Managers: "Over roughly 150 miles we apply a long-distance rate" (NEEDS JAI REVIEW: exact cut-off).
  longDistanceMiles: 150,
  // No Local vs Intrastate rule existed (Movegistics left it to staff). NEEDS MANAGER REVIEW:
  // starts at the long-distance cut-off, since Movegistics' Intrastate terms are "Intrastate Long Distance".
  localServiceMaxMiles: 150,
  // Managers: "unless they are a Cornellian of which they get a $20 an hour discount".
  cornellianDiscountPerHour: 20,
  // NEEDS JAI REVIEW: placeholders until the managers give their brand colour and company details.
  brandColor: '#1d4ed8',
  brandHeaderText: 'Hired Hands Moving Company · a Student Agencies business',
  brandFooterText: 'Questions? Reply to the email this came with. [PLACEHOLDER – manager to replace]',
  companyAddress: '',
  companyPhone: '',
  companyEmail: '',
  companyWebsite: '',
  // /moving-contract is only on the rebuilt website, which is not on the domain yet: it is a 404 there (TC-1).
  termsUrl: DEFAULT_TERMS_URL,
  todayStartDate: '',
};

// prettier-ignore
export const settingsFields: SettingField[] = [
  { key: 'depositPercent', label: 'Deposit (%)', type: 'number', help: 'Of subtotal + service tax. A card is charged exactly this amount (no card fee).' },
  { key: 'serviceTaxPercent', label: 'Service tax (%)', type: 'number', help: 'Applied when "Service tax" is ticked on a quote or invoice.' },
  { key: 'serviceTaxOnByDefault', label: 'New quotes include service tax', type: 'boolean', help: 'Off until a manager confirms HHMC charges service tax (DECISIONS H4).' },
  { key: 'autoSendDueEmails', label: 'Send due automatic emails on a schedule', type: 'boolean', help: 'The hosting scheduler runs every 15 minutes. Off: due emails go out only when the tech team presses "Run due emails".' },
  { key: 'liveCustomerEmails', label: 'Email customers from Live', type: 'boolean', help: 'On: managers can send estimate, invoice and booking emails to customers from hiredhands@studentagencies.com (after a preview and a confirm). Off: Send is refused in Live. Test mode sends to the typed address too, marked [TEST]. Nothing is ever sent without a manager pressing Send.' },
  { key: 'automaticCustomerEmails', label: 'Automatic customer emails (drip, reminders, receipts)', type: 'boolean', help: 'Off (recommended): no email ever goes to a customer by itself; only a manager pressing Send emails them. On: the automation rules queue emails again (estimate drip, booking, receipts, past due …).' },
  { key: 'roundingMinutes', label: 'Bill time in steps of (minutes)', type: 'number' },
  { key: 'estimateExpiryDays', label: 'Estimates expire after (days)', type: 'number' },
  { key: 'crewCapacityPerDay', label: 'Movers available per day', type: 'number' },
  { key: 'truckCapacityPerDay', label: 'Trucks available per day', type: 'number', help: 'Used when no trucks are set up under Schedule.' },
  { key: 'defaultArrivalWindow', label: 'Default arrival window', type: 'text' },
  { key: 'defaultJobHours', label: 'Default length of a job day (hours)', type: 'number' },
  { key: 'longDistanceMiles', label: 'Long distance starts at (miles)', type: 'number', help: 'Over this distance the estimate builder uses the long-distance truck day fee plus the per-mile rate (set the rates in Settings › Line items; managers price per-mile about $0.10 below U-Haul). Below it, the local truck day fee.' },
  { key: 'localServiceMaxMiles', label: 'Local moves go up to (miles)', type: 'number', help: 'A move inside one state is Local up to this road distance and Intrastate beyond it. A move that touches another state (either address, a stop, or the driving route) is always Interstate.' },
  { key: 'cornellianDiscountPerHour', label: 'Cornellian discount ($ per labor hour)', type: 'number', help: 'When "Cornellian" is ticked in the estimate builder, the movers\' hourly rate is this much lower (packing labor is not discounted).' },
  { key: 'brandColor', label: 'Brand colour (customer pages)', type: 'text', help: 'A hex colour such as #1d4ed8, used for the header band and buttons on estimates and invoices.' },
  { key: 'brandHeaderText', label: 'Header line on estimates and invoices', type: 'text' },
  { key: 'brandFooterText', label: 'Footer text on estimates and invoices', type: 'text' },
  { key: 'companyAddress', label: 'Company address', type: 'text' },
  { key: 'companyPhone', label: 'Company phone', type: 'text' },
  { key: 'companyEmail', label: 'Company email', type: 'text' },
  { key: 'companyWebsite', label: 'Company website', type: 'text' },
  { key: 'termsUrl', label: 'Terms & Conditions link', type: 'text', help: 'The web address of the Terms & Conditions. Customers open it from the signing page, the estimate email and the estimate PDF, and it is recorded with each signature.' },
  { key: 'todayStartDate', label: 'Today page starts from (date)', type: 'text', help: 'Like 2026-12-16. In Live, the Today page leaves out new leads and to-dos from before this date. Nothing is deleted: they stay under Leads and Work Requests. A paid move still to come, and a refund still being checked, always show. Empty: show everything.' },
];

/** The Terms & Conditions link in effect: the setting when it is a valid https address, otherwise the default. */
export function termsUrlOf(settings: Pick<HhmcSettings, 'termsUrl'>): string {
  const url = settings.termsUrl?.trim() ?? '';
  return /^https:\/\/[^\s"'<>]+$/.test(url) ? url : DEFAULT_TERMS_URL;
}

/** The date Live's Today page starts fresh on, or null to list everything (always null in test mode). */
export function todayStartOf(ctx: Pick<BusinessContext, 'environment'>, settings: Pick<HhmcSettings, 'todayStartDate'>): string | null {
  return ctx.environment === 'live' && settings.todayStartDate ? settings.todayStartDate : null;
}

export function loadSettings(ctx: BusinessContext): Promise<HhmcSettings> {
  return loadModuleSettings<HhmcSettings>(ctx);
}

/** A percentage setting as basis points (4 → 400). */
export function bp(percent: number): number {
  return Math.round(percent * 100);
}

/** What customers see on estimates and invoices (managers: more than "a simple logo and gradient"). */
export type Brand = { color: string; header: string; footer: string; contact: string };

export function brandOf(settings: HhmcSettings, businessName: string): Brand {
  // The colour goes into a style attribute: only a plain #rrggbb is ever used.
  const color = /^#[0-9a-fA-F]{6}$/.test(settings.brandColor ?? '') ? settings.brandColor : settingsDefaults.brandColor;
  return {
    color,
    header: settings.brandHeaderText?.trim() || businessName,
    // The shipped footer carries a "[PLACEHOLDER – manager to replace]" note for managers: never shown to a customer.
    footer: (settings.brandFooterText ?? '').replace(/\s*\[?\(?PLACEHOLDER[^\])]*[\])]?/gi, '').trim(),
    contact: [settings.companyAddress, settings.companyPhone, settings.companyEmail, settings.companyWebsite].map((v) => v?.trim()).filter(Boolean).join(' · '),
  };
}
