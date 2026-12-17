/** RESIDENT PORTAL, the office's side: its tabs and small shared pieces. */
import Link from 'next/link';
import type { BusinessContext } from '@/core/tenancy/context';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { cn } from '@/ui/cn';
import { formatDateTime } from '@/ui/format';
import { P } from '../permissions';
import { portalEnvironment } from '../portal/config';
import type { Message } from '../portal/messages';
import type { RentPaymentStatus } from '../portal/schema';

export type PortalTab = 'messages' | 'payments' | 'payouts' | 'announcements' | 'documents' | 'access';

export function PortalTabs({ ctx, basePath, current }: { ctx: BusinessContext; basePath: string; current: PortalTab }) {
  const tabs = [
    { key: 'messages', label: 'Messages', href: `${basePath}/portal`, show: can(ctx, P.portalRead) },
    { key: 'payments', label: 'Online payments', href: `${basePath}/portal/payments`, show: can(ctx, P.moneyRead) },
    { key: 'payouts', label: 'Payouts', href: `${basePath}/portal/payouts`, show: can(ctx, P.moneyRead) },
    { key: 'announcements', label: 'Announcements', href: `${basePath}/portal/announcements`, show: can(ctx, P.portalRead) },
    { key: 'documents', label: 'Documents', href: `${basePath}/portal/documents`, show: can(ctx, P.portalRead) },
    { key: 'access', label: 'Who can sign in', href: `${basePath}/portal/access`, show: can(ctx, P.portalRead) },
  ].filter((t) => t.show);
  return (
    <>
      <PortalStatus ctx={ctx} current={current} />
      <nav aria-label="Resident portal" className="mb-4 flex gap-1 overflow-x-auto border-b border-zinc-200">
        {tabs.map((tab) => (
          <Link key={tab.key} href={tab.href} aria-current={tab.key === current ? 'page' : undefined} className={cn('-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap', tab.key === current ? 'border-zinc-900 font-semibold text-zinc-900' : 'border-transparent text-zinc-600 hover:text-zinc-900')}>
            {tab.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

/** Who the portal is open to right now, and how to look at it. */
function PortalStatus({ ctx, current }: { ctx: BusinessContext; current: PortalTab }) {
  const testing = ctx.environment === 'sandbox';
  if (!can(ctx, P.portalRead) || (!testing && portalEnvironment() === 'live')) return null;
  const people = `/console/${ctx.business.slug}/sandbox/app/portal/access`;
  return (
    <p className="rounded-md border mb-3 border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
      {testing ? 'Made-up residents and pretend money. ' : 'Residents can’t sign in yet. '}
      {testing && current === 'access' ? 'Press “Open portal” next to anyone to see what they see.' : <Link href={people} className="font-medium underline underline-offset-4">{testing ? 'Open the portal as a resident' : 'Try the portal in test mode'}</Link>}
    </p>
  );
}

const STATUS: Record<RentPaymentStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  created: { label: 'Processing', tone: 'amber' }, processing: { label: 'Processing', tone: 'amber' }, succeeded: { label: 'Paid', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' }, returned: { label: 'Returned by bank', tone: 'red' }, refunded: { label: 'Refunded', tone: 'neutral' },
};
export const paymentStatusLabel = (status: RentPaymentStatus) => STATUS[status].label;
export const PaymentStatusBadge = ({ status }: { status: RentPaymentStatus }) => <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;

/** A conversation as the office sees it: the resident on the left, the office on the right. */
export function OfficeThread({ messages }: { messages: Message[] }) {
  if (!messages.length) return <p className="text-sm text-zinc-500">No messages yet.</p>;
  return (
    <ol className="space-y-3">
      {messages.map((m) => {
        const office = m.author === 'staff';
        return (
          <li key={m.id} className={cn('flex flex-col', office ? 'items-end' : 'items-start')}>
            <p className={cn('max-w-[85%] rounded-lg px-3 py-2 text-sm break-words whitespace-pre-wrap', office ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-900')}>{m.body}</p>
            <p className="mt-1 text-xs text-zinc-500">{m.authorName} · {formatDateTime(m.createdAt)}</p>
          </li>
        );
      })}
    </ol>
  );
}
