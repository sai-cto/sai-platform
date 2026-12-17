'use client';

import { Bell, CreditCard, FileText, House, MessageSquare, Wrench, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/ui/cn';

const PAGES: { href: string; label: string; short: string; Icon: LucideIcon }[] = [
  { href: '/resident', label: 'Home', short: 'Home', Icon: House },
  { href: '/resident/payments', label: 'Payments', short: 'Pay', Icon: CreditCard },
  { href: '/resident/maintenance', label: 'Maintenance', short: 'Repairs', Icon: Wrench },
  { href: '/resident/documents', label: 'Lease & documents', short: 'Lease', Icon: FileText },
  { href: '/resident/messages', label: 'Messages', short: 'Messages', Icon: MessageSquare },
];

const isOn = (pathname: string, href: string) => (href === '/resident' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

function Count({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return <span className={cn('inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-r-red px-1 text-[11px] leading-none font-semibold text-on-accent tabular-nums', className)}>{n > 9 ? '9+' : n}</span>;
}

export function TopNav({ messages, pay }: { messages: number; pay: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
      {PAGES.filter((p) => pay || p.short !== 'Pay').map((page) => {
        const on = isOn(pathname, page.href);
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={on ? 'page' : undefined}
            className={cn('relative flex h-16 items-center gap-2 px-3 text-[15px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-r-ink', on ? 'text-r-ink after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-r-red' : 'text-r-ink-2 hover:text-r-ink')}
          >
            {page.label}
            {page.short === 'Messages' && messages ? <><Count n={messages} /><span className="sr-only">unread</span></> : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function TabBar({ messages, pay }: { messages: number; pay: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-r-line bg-r-paper pb-[var(--safe-bottom)] lg:hidden print:hidden">
      <ul className="mx-auto flex max-w-xl">
        {PAGES.filter((p) => pay || p.short !== 'Pay').map(({ href, short, label, Icon }) => {
          const on = isOn(pathname, href);
          return (
            <li key={href} className="flex-1">
              <Link href={href} aria-label={label} aria-current={on ? 'page' : undefined} className={cn('relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-r-ink', on ? 'text-r-red-ink' : 'text-r-ink-2')}>
                <span className="relative">
                  <Icon className="size-[22px]" strokeWidth={on ? 2 : 1.6} aria-hidden="true" />
                  {short === 'Messages' ? <Count n={messages} className="absolute -top-1.5 left-3" /> : null}
                </span>
                {short}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function BellLink({ unread }: { unread: number }) {
  const on = usePathname().startsWith('/resident/notices');
  return (
    <Link href="/resident/notices" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-current={on ? 'page' : undefined} className={cn('relative flex size-11 items-center justify-center rounded-full text-r-ink transition-colors duration-150 hover:bg-r-wash focus-visible:outline-2 focus-visible:outline-r-ink', on && 'bg-r-wash')}>
      <Bell className="size-5" strokeWidth={1.75} aria-hidden="true" />
      <Count n={unread} className="absolute top-1 right-0.5" />
    </Link>
  );
}
