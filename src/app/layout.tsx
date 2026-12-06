import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { isDemoMode } from '@/core/demo/demo';
import { customerEmailsLive, isPilotMode, pilotBannerText } from '@/core/demo/pilot';
import { liveAccountEnabled } from '@/core/payments/authorizenet-api';
import { THEME_COOKIE, parseThemePreference } from '@/core/theme';
import { PageThemeFooter } from './_components/page-theme-footer';
import { PilotBanner } from './_components/pilot-banner';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'SAI Console', template: '%s · SAI Console' },
  description: 'Student Agencies Inc. — one platform for every business.',
  // The hosted demo is never indexed by search engines.
  robots: isDemoMode() || isPilotMode() ? { index: false, follow: false } : undefined,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = parseThemePreference((await cookies()).get(THEME_COOKIE)?.value);
  return (
    // The light / dark choice comes from its cookie, so the page is drawn in it from the start
    // (src/core/theme.ts, src/app/theme-dark.css).
    <html lang="en" className="h-full" data-theme={theme}>
      <body className="min-h-full font-sans">
        {isPilotMode() ? <PilotBanner text={pilotBannerText({ emailsReachCustomers: customerEmailsLive(), realCardPayments: liveAccountEnabled() })} /> : null}
        {isDemoMode() ? (
          <div
            role="note"
            data-testid="demo-banner"
            className="sticky top-[var(--safe-top)] z-[60] bg-amber-400 px-3 py-1 text-center text-xs font-semibold tracking-wide text-amber-950"
          >
            TEST SITE – not real data. Payments are fake and no email is sent.
          </div>
        ) : null}
        {children}
        <PageThemeFooter />
      </body>
    </html>
  );
}
