/** What every signed-in page has around it. */
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { formatPhone, telHref } from '@/ui/format';
import { payableLeases } from '../access';
import { paymentsOpen, rentProviderName } from '../config';
import { unreadMessages } from '../messages';
import { listNotices } from '../notices';
import { openPortal, requireResident } from '../session';
import { BellLink, TabBar, TopNav } from './nav';

/** Black on transparent, so it keeps its white ground in dark mode, where the theme turns "white" dark. */
export function Logo({ className }: { className?: string }) {
  return <Image src="/resident/logo.png" alt="The Student Agencies Building" width={101} height={36} priority unoptimized className={cn('bg-[#fff]', className)} />;
}

export async function PortalShell({ children }: { children: ReactNode }) {
  const { resident } = await requireResident();
  const [portal, messages, notices] = await Promise.all([openPortal(), unreadMessages(resident), listNotices(resident, 1)]);
  const pay = payableLeases(resident).length > 0;
  const { officeEmail, officePhone, emergencyPhone } = portal!.settings;
  const initials = `${resident.person.firstName?.[0] ?? ''}${resident.person.lastName?.[0] ?? ''}`.toUpperCase() || 'Me';
  return (
    <div className="flex min-h-dvh flex-col bg-r-paper font-r-body text-r-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-r-ink focus:px-4 focus:py-2 focus:text-r-paper">Skip to the page</a>
      {resident.ctx.environment === 'sandbox' && paymentsOpen('sandbox', portal!.settings) ? (
        <p className="bg-r-wash px-4 py-1.5 text-center text-xs text-r-ink-2 print:hidden">Test mode: {rentProviderName('sandbox') === 'stripe' ? 'Stripe test accounts' : 'pretend bank accounts'}, no real money moves</p>
      ) : null}
      <header className="sticky top-0 z-30 border-b border-r-line bg-r-paper print:hidden">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center gap-6 px-5 sm:px-8">
          <Link href="/resident" aria-label="Home" className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-r-ink">
            <Logo />
          </Link>
          <TopNav messages={messages} pay={pay} />
          <div className="ml-auto flex items-center gap-1">
            <BellLink unread={notices.unread} />
            <Link href="/resident/profile" aria-label={`Profile of ${resident.name}`} className="ml-1 flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-r-ink">
              <span className="flex size-9 items-center justify-center rounded-full bg-r-ink text-[13px] font-semibold text-r-paper">{initials}</span>
            </Link>
          </div>
        </div>
      </header>
      <main id="main" className="r-rise mx-auto w-full max-w-[1120px] flex-1 px-5 pt-8 pb-16 sm:px-8 sm:pt-12 sm:pb-24">
        {children}
      </main>
      <footer className="border-t border-r-line pb-[calc(5rem+var(--safe-bottom))] lg:pb-0 print:hidden">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-x-8 gap-y-2 px-5 py-8 text-sm text-r-ink-2 sm:flex-row sm:flex-wrap sm:px-8">
          <span>409 College Avenue, Ithaca</span>
          {officePhone ? <a className="hover:text-r-ink" href={telHref(officePhone)}>Office {formatPhone(officePhone)}</a> : null}
          {emergencyPhone ? <a className="hover:text-r-ink" href={telHref(emergencyPhone)}>Emergency repairs {formatPhone(emergencyPhone)}</a> : null}
          {officeEmail ? <a className="hover:text-r-ink" href={`mailto:${officeEmail}`}>{officeEmail}</a> : null}
        </div>
      </footer>
      <TabBar messages={messages} pay={pay} />
    </div>
  );
}
