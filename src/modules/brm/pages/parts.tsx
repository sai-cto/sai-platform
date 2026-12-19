/** Pieces every page of the mailroom app shares. */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Badge, type BadgeTone } from '@/ui/badge';
import { cn } from '@/ui/cn';
import { formatDay } from '@/ui/format';
import { DialogButton } from '../../_shared/kit/dialog-button';
import { PhotoField } from '../../_shared/kit/photo-field';
import { dayDistance, localDay } from '../../_shared/shop/days';
import { placeOf, type Package, type Read } from '../board';
import { sizeLabel, statusLabel } from '../rules';

export type Bind = readonly [slug: string, mode: string];

export const nameOfPackage = (p: Package): string => p.recipient ?? (p.orderNumber ? `Order #${p.orderNumber}` : 'No name on the label');
export const sizeOf = (p: Package): string => sizeLabel(p.actualSize ?? p.paidSize);

/** One badge that says where it is; a second one only when something is wrong. */
export function PackageBadges({ p, today }: { p: Read; today: string }) {
  const main: [BadgeTone, string] =
    p.status === 'delivered' ? ['green', 'Delivered']
    : p.status === 'out' ? ['blue', 'Out for delivery']
    : p.held ? ['amber', 'No order found']
    : p.status === 'here' ? [p.deliverNow ? 'blue' : 'neutral', p.dueOn ? `Goes out ${dayDistance(p.dueOn < today ? today : p.dueOn, today)}` : 'In the mailroom']
    : p.closed ? ['neutral', p.status === 'returned' ? 'Sent back' : 'Cancelled']
    : p.stale ? ['amber', 'Nothing recorded']
    : ['neutral', statusLabel('expected')];
  const alert = p.refundedButHere ? 'Refunded' : p.late ? `Was due ${dayDistance(p.dueOn!, today)}` : p.needsPlace ? (p.building ? 'Room missing' : 'Dorm missing') : p.slow ? 'Not here yet' : null;
  return (
    <>
      <Badge tone={main[0]}>{main[1]}</Badge>
      {alert ? <Badge tone="red">{alert}</Badge> : null}
      {p.extraStatus === 'owed' ? <Badge tone="violet">Extra owed</Badge> : null}
    </>
  );
}

/** When the thing that matters happened. */
export function whenLine(p: Read, timeZone: string): string {
  if (p.status === 'delivered') return p.deliveredAt ? `delivered ${formatDay(localDay(p.deliveredAt, timeZone))}` : 'delivered, day not known';
  if (p.receivedAt) return `arrived ${formatDay(localDay(p.receivedAt, timeZone))}`;
  return p.orderedAt ? `ordered ${formatDay(localDay(p.orderedAt, timeZone))}` : '';
}

export function PackageRow({ p, base, today, timeZone, tick }: { p: Read; base: string; today: string; timeZone: string; tick?: ReactNode }) {
  return (
    <li data-testid="package-row" className="flex items-start gap-1 p-2 sm:items-center">
      {tick}
      <Link href={`${base}/packages/${p.id}`} className="group grid min-w-0 flex-1 gap-x-4 gap-y-0.5 rounded-md px-2 py-1.5 hover:bg-zinc-50 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] sm:items-center">
        <span className="min-w-0">
          <span className="block truncate font-semibold text-zinc-900 group-hover:underline">{nameOfPackage(p)}</span>
          <span className="block text-xs text-zinc-600">{p.orderNumber ? `#${p.orderNumber} · ` : ''}{whenLine(p, timeZone)}</span>
        </span>
        <span className="min-w-0 text-sm text-zinc-700">
          <span className="block break-words">{p.held ? (p.tracking ?? 'No number') : placeOf(p)}</span>
          <span className="block truncate text-xs text-zinc-600">{[sizeOf(p), p.carrier, p.shelf && `shelf ${p.shelf}`, p.held || !p.trackingKey ? null : p.tracking].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="flex flex-wrap gap-1 pt-1 sm:justify-end sm:pt-0"><PackageBadges p={p} today={today} /></span>
      </Link>
    </li>
  );
}

export const PackageList = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">{children}</ul>;

export function FormDialog({ label, title, description, testId, variant, submitLabel, action, children }: { label: string; title: string; description?: string; testId: string; variant?: 'primary' | 'secondary' | 'ghost'; submitLabel: string; action: (previous: ActionResult | null, form: FormData) => Promise<ActionResult>; children: ReactNode }) {
  return (
    <DialogButton label={label} title={title} description={description} testId={testId} variant={variant ?? 'secondary'}>
      <ActionForm action={action} submitLabel={submitLabel}>
        <div className="space-y-3">{children}</div>
      </ActionForm>
    </DialogButton>
  );
}

export const BIG = '[&_button[type=submit]]:h-12 [&_button[type=submit]]:w-full [&_button[type=submit]]:text-base';

/** Handing over: in person, or left at the door with a photo as proof. */
export function HandOver({ action, submitLabel, desk = false }: { action: (previous: ActionResult | null, form: FormData) => Promise<ActionResult>; submitLabel: string; desk?: boolean }) {
  const option = (value: string, label: string, help: string, checked = false) => (
    <label className="flex min-h-14 cursor-pointer items-center gap-2 rounded-md border border-zinc-300 p-2 has-checked:border-zinc-900 has-checked:bg-zinc-100">
      <input type="radio" name="handover" value={value} required defaultChecked={checked} className="size-5 shrink-0 accent-zinc-900" />
      <span className="text-sm"><span className="block font-medium text-zinc-900">{label}</span><span className="text-xs text-zinc-600">{help}</span></span>
    </label>
  );
  return (
    <div className={BIG}>
      <ActionForm action={action} submitLabel={submitLabel}>
        {desk ? <input type="hidden" name="handover" value="person" /> : (
          <div className="space-y-4">
            <fieldset><legend className="sr-only">How was it handed over?</legend><div className="grid grid-cols-2 gap-2">{option('person', 'Handed over', 'To the student or roommate')}{option('door', 'Left at the door', 'Needs a photo')}</div></fieldset>
            <PhotoField label="Take a photo" />
          </div>
        )}
      </ActionForm>
    </div>
  );
}

export const Section = ({ title, count, children, className }: { title: string; count?: number; children: ReactNode; className?: string }) => (
  <section aria-label={title} className={cn('min-w-0', className)}>
    <h2 className="mb-2 flex items-center gap-2 text-base font-semibold text-zinc-900">{title}{count != null ? <Badge tone="neutral">{count}</Badge> : null}</h2>
    {children}
  </section>
);
