import type { Metadata } from 'next';
import { isDemoMode } from '@/core/demo/demo';
import { customerEmailsLive, isPilotMode, pilotBannerText } from '@/core/demo/pilot';
import { liveAccountEnabled } from '@/core/payments/authorizenet-api';
import { PageThemeFooter } from './_components/page-theme-footer';
import { PilotBanner } from './_components/pilot-banner';
import { ThemeSync } from './_components/theme-sync';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'SAI Console', template: '%s · SAI Console' },
  description: 'Student Agencies Inc. — one platform for every business.',
  // The hosted demo is never indexed by search engines.
  robots: isDemoMode() || isPilotMode() ? { index: false, follow: false } : undefined,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: public/theme-init.js sets data-theme on <html> before React loads.
    <html lang="en" className="h-full" suppressHydrationWarning>
      <head>
        {/* Light / dark choice, applied before the page is drawn (src/core/theme.ts). A file, not
            inline: the security policy allows only the site's own scripts. */}
        {/* Deliberately synchronous: it must run before the first paint, or a dark page flashes
            white first. next/script's beforeInteractive loads it later, through an inline snippet
            the security policy blocks. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/theme-init.js" />
      </head>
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
        <ThemeSync />
      </body>
    </html>
  );
}
